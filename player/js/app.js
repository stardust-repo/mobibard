// 병렬 악보(확장 채널): 켜면 악보 A(채널 1~6)와 악보 B(채널 7~12)를 한 화면에서 함께 다룬다.
// 화면(작업대)과 재생기 두 부분이 같은 값을 보도록 전역에 둔다. 기본은 끔(6채널).
window.MobibardPartSlots = window.MobibardPartSlots || (() => {
  let parallel = false;
  return {
    get parallel() { return parallel; },
    count() { return parallel ? 12 : 6; },
    set(value, detail = {}) {
      const next = Boolean(value);
      if (next === parallel) return false;
      parallel = next;
      try { window.dispatchEvent(new CustomEvent("mobibard:part-slots-changed", { detail: Object.assign({ parallel }, detail) })); } catch (_) {}
      return true;
    }
  };
})();

(() => {
  "use strict";

  // Classic (space-taking) scrollbar width for popup padding compensation; 0 with overlay scrollbars.
  try {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;top:-9999px;left:-9999px;width:100px;height:100px;overflow:scroll;visibility:hidden";
    (document.body || document.documentElement).append(probe);
    document.documentElement.style.setProperty("--mb-scrollbar-width", `${Math.max(0, probe.offsetWidth - probe.clientWidth)}px`);
    probe.remove();
  } catch (_) {}

  const $ = id => document.getElementById(id);
  const el = (tag, className = "", attrs = {}) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null) continue;
      if (key === "text") node.textContent = String(value);
      else if (key === "hidden") node.hidden = Boolean(value);
      else if (key === "checked") node.checked = Boolean(value);
      else node.setAttribute(key, String(value));
    }
    return node;
  };

  

  function lang() {
    const raw = String(window.MobibardI18n?.language || window.__MOBIBARD_INITIAL_LANGUAGE__ || document.documentElement.lang || "en").replace(/_/g, "-").toLowerCase();
    if (raw.startsWith("ko")) return "ko";
    if (raw.startsWith("ja")) return "ja";
    if (raw === "zh-tw" || raw === "zh-hk" || raw === "zh-mo" || raw.includes("hant")) return "zh-TW";
    if (raw.startsWith("zh") || raw.includes("hans")) return "zh-CN";
    return "en";
  }

  function localeText(key, values = [], fallback = "") {
    const normalizedValues = Array.isArray(values) ? values : [];
    const apiValue = window.MobibardI18n?.t?.(key, normalizedValues);
    if (typeof apiValue === "string" && apiValue !== key) return apiValue;
    const catalogs = window.__MOBIBARD_LOCALES__ || {};
    const catalog = catalogs[lang()]?.strings || catalogs.en?.strings || {};
    let value = catalog[key];
    if (typeof value !== "string") value = fallback || key;
    normalizedValues.forEach((item, index) => { value = value.replaceAll(`{${index}}`, String(item)); });
    return value;
  }

  const t = (key, values = []) => localeText(`layout.${key}`, values, key);
  const appText = (key, fallback = "") => localeText(key, [], fallback || key);
  const channelKey = index => index % 6 === 0 ? "part.melody" : `part.harmony${index % 6}`;
  const channelFallback = index => ["Melody", "Harmony 1", "Harmony 2", "Harmony 3", "Harmony 4", "Harmony 5"][index % 6] || `Channel ${index + 1}`;
  // 병렬 악보(확장 채널): 채널 7~12는 악보 B. 같은 이름 앞에 B를 붙인다.
  const PART_SLOT_MAX = 12;
  const partSlots = () => window.MobibardPartSlots?.count?.() || 6;
  const channelLabel = index => {
    const base = appText(channelKey(index), channelFallback(index));
    return index >= 6 ? localeText("part.score_b", [base], `B ${base}`) : base;
  };
  const channelShortLabels = () => {
    const base = [t("melShort"), "1", "2", "3", "4", "5"];
    return [...base, ...base.map(label => `B${label}`)];
  };

  const makeChannelOptions = index => ({
    restMode: "64",
    volumeDelta: 0,
    volumeFixed: null,
    octaveDelta: 0,
    dynamicsStrength: "normal",
    slurWindow: 0.5
  });

  // 슬러 탐색 시간(초): 슬러 묶음이 첫 음부터 이어질 수 있는 최대 길이. 0.1~2초, 0.1초 단위. 기본 0.5초.
  const SLUR_WINDOW_MIN = 0.1;
  const SLUR_WINDOW_MAX = 2;
  const SLUR_WINDOW_DEFAULT = 0.5;
  function normalizeSlurWindow(value) {
    const raw = Number(value);
    if (value == null || value === "" || !Number.isFinite(raw)) return SLUR_WINDOW_DEFAULT;
    return Math.max(SLUR_WINDOW_MIN, Math.min(SLUR_WINDOW_MAX, Math.round(raw * 10) / 10));
  }

  const DYNAMICS_STRENGTHS = Object.freeze(["off", "light", "normal", "strong"]);
  function normalizeDynamicsStrength(value) {
    const text = String(value || "normal");
    return DYNAMICS_STRENGTHS.includes(text) ? text : "normal";
  }

  // 소리 > 주법의 방법과 고를 수 있는 세기(state보다 먼저 있어야 한다)
  const TECHNIQUES = Object.freeze([["restrike", ["over3", "bar", "half"]], ["echo", ["short", "long"]], ["strum", ["fast", "slow"]]]);
  const state = {
    lastLang: lang(),
    sourceMml: "",
    sourceMeta: {},
    applying: false,
    manualEdited: false,
    codeViewApplied: true, // true = 자유 편집(설정 반영 결과를 바로 고침), false = 원본 편집
    originalMml: "",
    midiAutoTimer: 0,
    applyFrame: 0,
    applyTimer: 0,
    sourceVersion: 0,
    lastApplySignature: "",
    lastResultMml: "",
    metricsFrame: 0,
    metricsIdleHandle: 0,
    metricsCache: { sourceVersion: -1, restInput: "", rest: new Map(), volumeSource: "", volume: [], noteStatsSource: "", noteStats: [], tempoInput: "", tempoResult: null },
    pipelineCache: { sourceVersion: -1, stages: [] },
    tempoCleanCount: 0,
    volumeSimplifyCount: 0,
    drumSimplifyCount: 0,
    tempoOverrides: [],
    copySplitCache: { mml: "", maxChars: 0, searchPercent: 0, pages: null },
    copySplitPlan: { sourceVersion: -1, maxChars: 0, searchPercent: 0, geometrySignature: "", pages: null },
    scoreSplitMarkerCache: { mml: "", maxChars: 0, searchPercent: 0, markers: [] },
    scoreSplitMarkerRevision: 0,
    channelDraft: null,
    channelOptionsDirty: false,
    instrumentDirty: false,
    playbackChannelMedia: null,
    toastTimer: 0,
    sessionSaveTimer: 0,
    sessionLoadedSnapshot: null,
    restoringSession: false,
    sessionHasUserEdit: false,
    activeOptionFeature: "rest",
    // 상위 탭마다 마지막으로 고른 하위 탭(노트·소리·볼륨)
    activeFeatureByTab: {},
    panelState: new WeakMap(),
    openPanels: [],
    activeChannel: 0,
    activeChannelView: 0,
    originalPreviewAvailable: false,
    midiQuantizeAvailable: false,
    midiQuantizeDivision: 64,
    midiChannelQuantize: Array(12).fill(64),
    midiChannelSlur: Array.from({ length: 12 }, () => []),
    midiSlurLinked: [],
    trackInfo: null,
    volumeSimplifyByPart: [],
    ui: {},
    options: {
      channels: Array.from({ length: PART_SLOT_MAX }, (_, index) => makeChannelOptions(index)),
      leading: { beats: 4 },
      fade: { inSeconds: 0, outSeconds: 0 },
      trim: { startSeconds: 0, endSeconds: null },
      tempo: { scale: 100, simplify: true },
      drumSimplify: true,
      drumReinterpret: true,
      midiPerformance: true,
      effectEcho: false,
      effectChorus: false,
      parallelScore: false,
      volumeSimplify: true,
      volumeSimplifyChannels: Array(12).fill(true),
      scale: defaultScaleOption(),
      technique: defaultTechniqueOption(),
      dynamics: { genre: "" },
      split: { maxChars: 2400, searchPercent: 50 }
    }
  };

  // 음계 바꾸기: id "" = 바꾸지 않음, key "auto" 또는 "0:major"(으뜸음:장 · 단조), channels = 채널별 적용
  // 화면을 만드는 시점에는 mml-scale.js가 아직 없으므로 목록을 따로 둔다(MabiScale.SCALE_IDS와 같은 순서).
  const SCALE_IDS = Object.freeze(["major", "minor", "rock", "blues", "soul", "jazz", "metal", "trot", "medieval", "renaissance", "baroque", "romantic", "impression", "modern", "fantasy", "noir", "horror", "pyeongjo", "gong", "miyako", "ryukyu", "gamelan", "raga", "persian", "arab", "klezmer", "gypsy", "flamenco", "celtic"]);
  function defaultScaleOption() { return { id: "", key: "auto", channels: Array(12).fill(true) }; }
  function normalizeScaleOption(raw) {
    const base = defaultScaleOption();
    const key = String(raw?.key || "auto");
    return {
      id: SCALE_IDS.includes(raw?.id) ? raw.id : "",
      key: /^(?:\d|1[01]):(?:major|minor)$/.test(key) ? key : "auto",
      channels: base.channels.map((on, index) => raw?.channels?.[index] !== false)
    };
  }

  // 소리 > 주법: 방법마다 세기(mode, 빈 값이면 끔)와 넣을 채널을 정한다(공용 applyTechniquesMml).
  // 메아리는 멜로디(채널 1 · 7)만, 화음 굴려 치기는 멜로디를 뺀 채널을 처음에 켜 둔다.
  function defaultTechniqueOption() {
    const channels = { restrike: () => true, echo: index => index % 6 === 0, strum: index => index % 6 !== 0 };
    return Object.fromEntries(TECHNIQUES.map(([name]) => [name, { mode: "", channels: Array.from({ length: 12 }, (_, index) => channels[name](index)) }]));
  }
  function normalizeTechniqueOption(raw) {
    const base = defaultTechniqueOption();
    TECHNIQUES.forEach(([name, modes]) => {
      const saved = raw?.[name];
      if (modes.includes(saved?.mode)) base[name].mode = saved.mode;
      if (Array.isArray(saved?.channels)) base[name].channels = base[name].channels.map((on, index) => (saved.channels[index] == null ? on : Boolean(saved.channels[index])));
    });
    return base;
  }

  const FADE_SECOND_OPTIONS = Object.freeze([0, 1, 2, 4]);

  function normalizeFadeSeconds(value) {
    const raw = Math.max(0, Number(value) || 0);
    if (raw <= 0) return 0;
    let best = FADE_SECOND_OPTIONS[1];
    let bestDistance = Math.abs(raw - best);
    for (let index = 2; index < FADE_SECOND_OPTIONS.length; index += 1) {
      const candidate = FADE_SECOND_OPTIONS[index];
      const distance = Math.abs(raw - candidate);
      if (distance < bestDistance - 1e-9 || (Math.abs(distance - bestDistance) <= 1e-9 && candidate > best)) {
        best = candidate;
        bestDistance = distance;
      }
    }
    return best;
  }

  function cloneChannelOptions(channels = state.options.channels) {
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => {
      const source = channels?.[index] || makeChannelOptions(index);
      return {
        restMode: String(source.restMode || "keep"),
        volumeDelta: Math.max(-15, Math.min(15, Math.round(Number(source.volumeDelta) || 0))),
        volumeFixed: source.volumeFixed === null || source.volumeFixed === undefined || source.volumeFixed === "" || String(source.volumeFixed).toLowerCase() === "keep"
          ? null
          : Math.max(1, Math.min(15, Math.round(Number(source.volumeFixed) || 1))),
        octaveDelta: Math.max(-7, Math.min(7, Math.round(Number(source.octaveDelta) || 0))),
        dynamicsStrength: normalizeDynamicsStrength(source.dynamicsStrength),
        slurWindow: normalizeSlurWindow(source.slurWindow)
      };
    });
  }

  function cloneDynamicsOption(value = state.options.dynamics) {
    return { genre: String(value?.genre || "") };
  }

  function ensureChannelDraft() {
    if (!state.channelDraft) {
      state.channelDraft = {
        channels: cloneChannelOptions(),
        dynamics: cloneDynamicsOption()
      };
    }
    return state.channelDraft;
  }

  function workspaceTab(name) {
    return state.ui.workspaceTabs?.find?.(button => button.dataset.workspaceTab === name) || null;
  }

  // 작업 탭: 노트 / 소리 / 볼륨 / MML. 각 탭은 공용 하위 탭 막대로 기능을 나눠 보여 준다.
  // 하위 탭 "instrument"는 악기 패널을, 나머지는 채널 옵션 패널 안의 기능 패널을 보여 준다.
  const WORKSPACE_TAB_NAMES = ["note", "sound", "volume", "code"];
  const OPTION_FEATURE_GROUPS = {
    note: ["track", "quantize", "rest"],
    sound: ["instrument", "slur", "technique", "octave", "scale"],
    volume: ["simplify", "volume", "dynamics"]
  };
  function normalizeWorkspaceTabName(name) {
    if (name === "instrument") return "sound";
    return WORKSPACE_TAB_NAMES.includes(name) ? name : "note";
  }
  function isChannelWorkspaceTab(name = state.activeWorkspaceTab) {
    return Boolean(OPTION_FEATURE_GROUPS[name]);
  }

  // 적용 안 한 변경 표시: 하위 탭마다 초안과 적용값을 비교해 점을 찍고, 상위 탭은 그 하위 탭 중 하나라도 있으면 점을 찍는다.
  function pendingFeatureMap() {
    const pending = {};
    if (state.channelOptionsDirty && state.channelDraft) {
      const draft = normalizedChannelOptionSnapshot(state.channelDraft.channels, state.channelDraft.dynamics);
      const applied = normalizedChannelOptionSnapshot(state.options.channels, state.options.dynamics);
      const differs = fields => draft.channels.some((channel, index) => fields.some(field => channel[field] !== applied.channels[index]?.[field]));
      pending.rest = differs(["restMode"]);
      pending.octave = differs(["octaveDelta"]);
      pending.volume = differs(["volumeDelta", "volumeFixed"]);
      pending.dynamics = differs(["dynamicsStrength"]) || JSON.stringify(draft.dynamics) !== JSON.stringify(applied.dynamics);
      pending.slur = JSON.stringify(getSlurDraft()) !== JSON.stringify(normalizeSlurList(state.midiChannelSlur)) || differs(["slurWindow"]);
      pending.quantize = getQuantizeDraft().join() !== state.midiChannelQuantize.map(normalizeQuantizeChoice).join();
      pending.simplify = getSimplifyDraft().join() !== state.options.volumeSimplifyChannels.map(Boolean).join();
    }
    pending.instrument = Boolean(state.instrumentDirty);
    return pending;
  }

  function setWorkspacePending() {
    const pending = pendingFeatureMap();
    const mark = (node, on) => {
      if (!node) return;
      node.classList.toggle("has-pending", Boolean(on));
      node.setAttribute("data-pending", on ? "true" : "false");
    };
    state.ui.featureTabs?.forEach(button => mark(button, pending[button.dataset.optionFeature]));
    Object.entries(OPTION_FEATURE_GROUPS).forEach(([tabName, features]) => mark(workspaceTab(tabName), features.some(feature => pending[feature])));
  }

  function setInstrumentDirty(dirty = true) {
    state.instrumentDirty = Boolean(dirty);
    const bar = state.ui.instrumentApplyBar;
    if (bar) {
      bar.classList.toggle("is-dirty", state.instrumentDirty);
      bar.classList.toggle("is-idle", !state.instrumentDirty);
      bar.querySelectorAll("button").forEach(btn => { btn.tabIndex = state.instrumentDirty ? 0 : -1; });
      if (state.ui.instrumentApplyText) {
        const key = state.instrumentDirty ? "instrumentPending" : "idleInstrument";
        state.ui.instrumentApplyText.dataset.wb4Text = key;
        state.ui.instrumentApplyText.textContent = t(key);
      }
    }
    setWorkspacePending("instrument", state.instrumentDirty);
  }

  function refreshInstrumentDirtyState({ markEdit = true } = {}) {
    const api = window.MobibardMidiEditor;
    const dirty = Boolean(api?.hasSource?.() && api?.isDirty?.());
    setInstrumentDirty(dirty);
    if (dirty && markEdit) {
      markPlayerEdited();
    } else if (!dirty) {
      clearPendingPlaybackPreview();
      scheduleSessionPersist();
    }
    return dirty;
  }

  function setChannelOptionsDirty(dirty = true) {
    state.channelOptionsDirty = Boolean(dirty);
    if (state.ui.channelApplyBar) {
      state.ui.channelApplyBar.classList.toggle("is-dirty", state.channelOptionsDirty);
      state.ui.channelApplyBar.classList.toggle("is-idle", !state.channelOptionsDirty);
      state.ui.channelApplyBar.querySelectorAll("button").forEach(btn => { btn.tabIndex = state.channelOptionsDirty ? 0 : -1; });
      if (state.ui.channelApplyText) {
        const idleKey = { rest: "idleRest", volume: "idleVolume", dynamics: "idleDynamics", octave: "idleOctave", slur: "idleSlur", quantize: "idleQuantize", simplify: "idleSimplify" }[state.activeOptionFeature] || "idleRest";
        const key = state.channelOptionsDirty ? "channelPending" : idleKey;
        state.ui.channelApplyText.dataset.wb4Text = key;
        state.ui.channelApplyText.textContent = t(key);
      }
    }
    setWorkspacePending("channel", state.channelOptionsDirty);
  }

  function normalizedChannelOptionSnapshot(channels, dynamics) {
    return {
      channels: cloneChannelOptions(channels).map(channel => ({
        restMode: String(channel.restMode || "keep"),
        volumeDelta: Number(channel.volumeDelta) || 0,
        volumeFixed: channel.volumeFixed == null ? null : Math.max(1, Math.min(15, Math.round(Number(channel.volumeFixed) || 1))),
        octaveDelta: Number(channel.octaveDelta) || 0,
        dynamicsStrength: normalizeDynamicsStrength(channel.dynamicsStrength),
        slurWindow: normalizeSlurWindow(channel.slurWindow)
      })),
      dynamics: cloneDynamicsOption(dynamics)
    };
  }

  function channelDraftMatchesApplied() {
    const draft = ensureChannelDraft();
    const pending = normalizedChannelOptionSnapshot(draft.channels, draft.dynamics);
    const applied = normalizedChannelOptionSnapshot(state.options.channels, state.options.dynamics);
    pending.slur = getSlurDraft();
    applied.slur = normalizeSlurList(state.midiChannelSlur);
    pending.quantize = getQuantizeDraft();
    applied.quantize = state.midiChannelQuantize.map(normalizeQuantizeChoice);
    pending.simplify = getSimplifyDraft();
    applied.simplify = state.options.volumeSimplifyChannels.map(Boolean);
    return JSON.stringify(pending) === JSON.stringify(applied);
  }

  function markChannelOptionsDirty() {
    setChannelOptionsDirty(!channelDraftMatchesApplied());
    markPlayerEdited();
    if (state.activeOptionFeature === "volume" || state.activeOptionFeature === "octave") scheduleOptionMetricsUpdate();
  }

  function syncChannelDraftControls() {
    const draft = ensureChannelDraft();
    ["rest", "octave"].forEach(feature => {
      const refs = state.ui.featureControls?.[feature];
      if (!refs) return;
      refs.channels?.forEach((control, index) => {
        const channel = draft.channels[index];
        const value = feature === "rest" ? channel?.restMode : channel?.octaveDelta;
        control?.setValue?.(value);
      });
      syncFeatureBatchState(feature);
    });
    syncVolumeModeControls();
    syncDynamicsFeatureControls();
    syncSlurControls();
    syncMidiQuantizeControl();
    syncVolumeSimplifyControls();
    scheduleOptionMetricsUpdate();
  }

  function cancelChannelOptionsDraft() {
    syncChannelDraftFromApplied({ force: true });
    syncChannelDraftControls();
    setChannelOptionsDirty(false);
    clearPendingPlaybackPreview();
    scheduleSessionPersist();
    showToast(t("channelCancelled"), "info");
  }

  function applyChannelOptionsDraft() {
    const draft = ensureChannelDraft();
    if (channelDraftMatchesApplied()) {
      setChannelOptionsDirty(false);
      return;
    }
    const slurWindowBefore = getAppliedSlurWindows().join();
    state.options.channels = cloneChannelOptions(draft.channels);
    state.options.dynamics = cloneDynamicsOption(draft.dynamics);
    // 슬러 초안은 MIDI 재변환으로 적용한다(변경이 있을 때만). 슬러 탐색 시간도 자동 슬러 판단에 쓰이므로 함께 보낸다.
    const slurDraft = getSlurDraft();
    const slurChanged = JSON.stringify(slurDraft) !== JSON.stringify(normalizeSlurList(state.midiChannelSlur))
      || slurWindowBefore !== getAppliedSlurWindows().join();
    if (slurChanged) {
      state.midiChannelSlur = normalizeSlurList(slurDraft);
      dispatchChannelSlur();
    }
    const quantizeDraft = getQuantizeDraft();
    if (quantizeDraft.join() !== state.midiChannelQuantize.map(normalizeQuantizeChoice).join()) {
      state.midiChannelQuantize = quantizeDraft;
      dispatchChannelQuantize();
    }
    state.options.volumeSimplifyChannels = getSimplifyDraft();
    state.options.volumeSimplify = state.options.volumeSimplifyChannels.some(Boolean);
    setChannelOptionsDirty(false);

    // Draft controls are intentionally separate from the applied options.  When the
    // user presses Apply, invalidate every transformation cache before rebuilding
    // from the immutable source MML so volume/rest/octave changes can never reuse a
    // stale stage result.
    state.lastApplySignature = "";
    resetPipelineCache();
    applyFromSource({ force: true });

    // Keep the controls anchored to the values that were actually applied.
    syncChannelDraftFromApplied({ force: true });
    syncChannelDraftControls();
    clearPendingPlaybackPreview();
    scheduleOptionMetricsUpdate();
    scheduleSessionPersist();
    showToast(t("channelApplied"), "success");
  }

  function syncChannelDraftFromApplied({ force = false } = {}) {
    if (state.channelOptionsDirty && !force) return;
    const channels = cloneChannelOptions(state.options.channels);
    const dynamics = cloneDynamicsOption(state.options.dynamics);
    state.slurDraft = normalizeSlurList(state.midiChannelSlur);
    state.quantizeDraft = state.midiChannelQuantize.map(normalizeQuantizeChoice);
    state.simplifyDraft = state.options.volumeSimplifyChannels.map(Boolean);
    if (!state.channelDraft) {
      state.channelDraft = { channels, dynamics };
      return;
    }
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const source = channels[index];
      const target = state.channelDraft.channels[index] || makeChannelOptions(index);
      target.restMode = source.restMode;
      target.volumeDelta = source.volumeDelta;
      target.volumeFixed = source.volumeFixed;
      target.octaveDelta = source.octaveDelta;
      target.dynamicsStrength = source.dynamicsStrength;
      target.slurWindow = source.slurWindow;
      state.channelDraft.channels[index] = target;
    }
    state.channelDraft.dynamics.genre = dynamics.genre;
  }

  function resetSubmenuStateForNewSource() {
    // A file/paste/Drive load is a new editing job. Keep the global "전체 설정"
    // controls, but reset every lower workspace to its clean defaults.
    state.options.channels = Array.from({ length: PART_SLOT_MAX }, (_, index) => makeChannelOptions(index));
    state.options.dynamics = { genre: "" };
    state.options.scale = defaultScaleOption();
    state.options.technique = defaultTechniqueOption();
    state.options.split = { maxChars: 2400, searchPercent: 50 };
    state.options.trim = { startSeconds: 0, endSeconds: null };
    state.tempoOverrides = [];
    state.manualEdited = false;
    state.activeWorkspaceTab = "note";
    state.activeOptionFeature = "track";
    state.activeFeatureByTab = { ...state.activeFeatureByTab, note: "track" };
    state.activeChannel = 0;
    state.activeChannelView = 0;
    state.copyDirty = true;
    syncChannelDraftFromApplied({ force: true });
    setChannelOptionsDirty(false);
    setInstrumentDirty(false);
    clearPendingPlaybackPreview();
    if (state.ui.manualBadge) state.ui.manualBadge.hidden = true;
    if (state.ui.featureControls) syncChannelDraftControls();
  }

  document.documentElement.dataset.playerLayout = "player-ui";
  document.body.classList.add("player-ui");

  const main = document.querySelector("main");
  const menuCard = main?.querySelector(".menu-card");
  const editorCard = main?.querySelector(".card:not(.menu-card)");
  const fileToolbar = menuCard?.querySelector(".player-file-toolbar");
  const playLayout = menuCard?.querySelector(".play-layout");
  const retained = {
    copy: $("copyBtn"),
    rhythm: $("rhythmGameBtn"),
    theater: $("theaterBtn"),
    audio: $("audioSaveBtn"),
    midi: $("midiSaveBtn"),
    save: $("saveBtn"),
    driveSave: $("googleDriveSaveBtn")
  };
  if (!main || !menuCard || !editorCard || !fileToolbar || !playLayout) return;

  function keyedText(key, className = "", tag = "span") {
    return el(tag, className, { "data-wb4-text": key, text: t(key) });
  }

  function buildHeaderActions() {
    // Header shortcuts are intentionally limited to Recommended, Site map, Discord and Account.
  }

  function buildTitle(canvas) {
    const row = el("div", "wb4-title-row");
    const title = el("h1", "wb4-title");
    state.ui.titleName = el("span", "wb4-title-name", { text: appText("mml.generator_title", "MML 생성기") });
    title.append(state.ui.titleName);

    const actions = el("div", "wb4-title-actions");
    const simple = $("simpleVersionBtn");
    if (simple) {
      simple.className = "player-mode-action-button";
      actions.append(simple);
    }
    row.append(title, actions);
    canvas.append(row);
  }

  function buildWorkflowHead(canvas, step, titleKey, descriptionKey, first = false) {
    const head = el("div", `wb15-workflow-head${first ? " wb15-workflow-head-first" : ""}`);
    const titleWrap = el("div", "wb15-workflow-title-wrap");
    titleWrap.append(
      el("span", "wb15-step-number", { text: String(step), "aria-hidden": "true" }),
      el("h2", "", { "data-player-workflow-title": titleKey, text: appText(titleKey, titleKey) })
    );
    const description = el("p", "", {
      "data-player-workflow-description": descriptionKey,
      text: appText(descriptionKey, descriptionKey)
    });
    head.append(titleWrap, description);
    canvas.append(head);
  }

  function ensurePasteDialog() {
    let dialog = $("pasteMmlDialog");
    if (dialog) return dialog;
    dialog = el("dialog", "mml-dialog wb4-native-popup wb4-paste-dialog", { id: "pasteMmlDialog" });
    const form = el("form", "dialog-card wb4-paste-card", { id: "pasteMmlForm", method: "dialog" });
    form.append(keyedText("pasteMml", "", "h3"), keyedText("pasteHint", "wb4-paste-hint", "p"));
    const textarea = el("textarea", "wb4-paste-textarea", { id: "pasteMmlText", spellcheck: "false", rows: "10" });
    const status = el("div", "dialog-small wb4-paste-status", { id: "pasteMmlStatus", role: "status", "aria-live": "polite" });
    const actions = el("div", "dialog-actions");
    actions.append(
      el("button", "", { id: "pasteMmlCancel", type: "button", "data-wb4-text": "cancel", text: t("cancel") }),
      el("button", "primary", { id: "pasteMmlApply", type: "submit", "data-wb4-text": "pasteApply", text: t("pasteApply") })
    );
    form.append(textarea, status, actions);
    dialog.append(form);
    document.body.append(dialog);
    return dialog;
  }

  function buildSourceBlock(canvas) {
    ensurePasteDialog();
    const block = el("section", "wb4-block wb4-source-block");
    const drop = el("div", "wb4-drop-zone", { id: "playerDropZone", role: "button", tabindex: "0", "aria-controls": "midiFile" });
    const supported = fileToolbar.querySelector("[data-supported-files-button]");
    const load = $("midiLoadBtn");
    const drive = $("googleDriveLoadBtn");
    const paste = $("pasteBtn");
    const input = $("midiFile");

    if (supported) {
      supported.className = "mabi-supported-files-button wb12-supported-button";
      supported.textContent = t("supported");
    }
    if (load) {
      load.removeAttribute("data-i18n");
      load.removeAttribute("data-i18n-title");
      load.textContent = t("loadFile");
      load.className = "wb4-load-primary";
    }
    if (drive) {
      drive.removeAttribute("data-i18n");
      drive.removeAttribute("data-i18n-title");
      drive.textContent = t("driveLoad");
      drive.className = "wb4-load-secondary";
    }
    if (paste) {
      paste.removeAttribute("data-i18n");
      paste.textContent = t("pasteMml");
      paste.className = "wb4-load-secondary wb4-paste-source-button";
    }

    const sourceTools = el("div", "wb15-source-tools");
    if (supported) sourceTools.append(supported);
    state.ui.tutorialButton = el("button", "wb15-tutorial-source-button", {
      id: "tutorialBtn",
      type: "button",
      text: appText("tutorial.open", "가이드")
    });
    sourceTools.append(state.ui.tutorialButton);

    const actions = el("div", "wb4-load-actions");
    if (load) actions.append(load);
    if (drive) actions.append(drive);
    if (paste) actions.append(paste);
    state.ui.fileName = el("strong", "wb4-file-name", { "data-wb4-text": "noFile" });
    state.ui.fileState = el("span", "wb4-file-state", { hidden: true });
    state.ui.restoreButton = el("button", "wb13-restore-button", { type: "button", hidden: true });
    state.ui.restoreButton.addEventListener("click", () => void restoreLastPlayerUiSession());
    const meta = el("div", "wb4-file-meta");
    meta.append(state.ui.fileName, state.ui.restoreButton);

    drop.append(sourceTools, actions, keyedText("dropHint", "wb4-drop-hint"), meta);
    if (input) drop.append(input);
    block.append(drop);
    state.ui.sourceInlineHost = el("div", "wb4-inline-host");
    block.append(state.ui.sourceInlineHost);
    canvas.append(block);

    const openPicker = () => load?.click();
    drop.addEventListener("click", event => {
      if (!event.target.closest("button,a,input,select,label")) openPicker();
    });
    drop.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openPicker();
      }
    });
    ["dragenter", "dragover"].forEach(type => drop.addEventListener(type, event => {
      event.preventDefault();
      drop.classList.add("dragover");
    }));
    ["dragleave", "drop"].forEach(type => drop.addEventListener(type, event => {
      event.preventDefault();
      drop.classList.remove("dragover");
    }));
    drop.addEventListener("drop", event => {
      const file = (window.MabiUtils?.getDroppedFiles ? window.MabiUtils.getDroppedFiles(event.dataTransfer) : Array.from(event.dataTransfer?.files || []))[0];
      if (!file || !input) return;
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } catch (_) {}
    });
    input?.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) {
        state.sessionHasUserEdit = false;
        clearTimeout(state.sessionSaveTimer);
        state.sessionSaveTimer = 0;
        setSourceName(file.name);
      }
    });
  }

  function formatClock(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const mins = Math.floor(total / 60);
    const secs = Math.floor(total % 60);
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function renderTimelineScoreSplitMarkers(duration) {
    const layer = state.ui.timelineSplitMarkers;
    if (!layer) return;
    const max = Math.max(0, Number(duration) || 0);

    // 슬라이스 위치는 MML의 문자 구성에 따라 달라질 수 있다. 볼륨/옥타브 같은
    // 편집은 재생시간을 바꾸지 않더라도 2400자 분할 경계를 바꿀 수 있으므로,
    // 전체 길이만으로 렌더 캐시를 판단하면 타임라인에 이전 S 위치가 남는다.
    let markers = [];
    try { markers = getScoreSplitMarkers(); } catch (_) { markers = []; }
    if (!Array.isArray(markers)) markers = [];
    const markerSignature = markers.map(marker => [
      Math.max(1, Math.round(Number(marker?.id) || 1)),
      Math.round(Math.max(0, Number(marker?.time) || 0) * 10000),
      Math.round(Math.max(0, Number(marker?.units) || 0))
    ].join(":")).join("|");
    const signature = `${Number(state.scoreSplitMarkerRevision) || 0}|${max.toFixed(4)}|${markerSignature}`;
    if (layer.dataset.renderSignature === signature) return;
    layer.dataset.renderSignature = signature;
    layer.replaceChildren();
    if (!(max > 0) || !markers.length) return;

    const fragment = document.createDocumentFragment();
    for (const marker of markers) {
      const time = Math.max(0, Number(marker?.time) || 0);
      if (time > max + 1e-7) continue;
      const percent = Math.max(0, Math.min(100, time / max * 100));
      const line = el("span", "wb4-timeline-split-marker", {
        style: `left:${percent}%`,
        title: String(marker?.label || `S${marker?.id || 1}`)
      });
      line.dataset.scoreSplitId = String(marker?.id || "");
      line.dataset.scoreSplitTime = String(time);
      fragment.append(line);
    }
    layer.append(fragment);
  }

  function prepareTimeline(seekRow) {
    const progressWrap = seekRow?.querySelector(".progress-wrap");
    const progressSlider = $("progressSlider");
    const tempoLayer = $("tempoMarkerLayer");
    if (!progressWrap || !progressSlider || !tempoLayer) return;

    progressWrap.classList.add("wb4-tempo-timeline");
    seekRow.classList.add("wb4-seek-row");
    progressSlider.setAttribute("aria-label", t("playbackPosition"));

    const grid = el("div", "wb4-timeline-grid", { "aria-hidden": "true" });
    for (let index = 0; index <= 16; index += 1) {
      grid.append(el("i", index % 4 === 0 ? "major" : "minor", { style: `left:${index / 16 * 100}%` }));
    }
    const tickLabels = el("div", "wb4-timeline-tick-labels", { "aria-hidden": "true" });
    state.ui.timelineTicks = [0, .25, .5, .75, 1].map((ratio, index) => {
      const tick = el("span", "", { style: `left:${ratio * 100}%`, text: index === 0 ? "00:00" : "" });
      tickLabels.append(tick);
      return tick;
    });
    state.ui.playhead = el("div", "wb4-timeline-playhead", { "aria-hidden": "true" });
    state.ui.playheadLabel = el("span", "wb4-playhead-label", { text: "00:00" });
    state.ui.playhead.append(state.ui.playheadLabel);
    state.ui.playheadTrack = el("div", "wb4-timeline-playhead-track", { "aria-hidden": "true" });
    state.ui.playheadTrack.append(state.ui.playhead);
    state.ui.timelineActivityCanvas = el("canvas", "wb4-timeline-activity", { id: "timelineActivityCanvas", "aria-hidden": "true" });
    state.ui.timelineSplitMarkers = el("div", "wb4-timeline-split-markers", { "aria-hidden": "true" });
    progressWrap.prepend(grid, state.ui.timelineActivityCanvas, state.ui.timelineSplitMarkers, tickLabels);
    progressWrap.append(state.ui.playheadTrack);
    state.ui.progressSlider = progressSlider;

    let wheelCommitTimer = 0;
    progressWrap.addEventListener("wheel", event => {
      const max = Math.max(0, Number(progressSlider.max) || 0);
      if (progressSlider.disabled || max <= 0) return;
      const horizontalDelta = Math.abs(event.deltaX) >= Math.abs(event.deltaY)
        ? event.deltaX
        : (event.shiftKey ? event.deltaY : 0);
      if (!horizontalDelta) return;
      event.preventDefault();
      const width = Math.max(240, progressWrap.clientWidth || 0);
      const next = Math.max(0, Math.min(max, Number(progressSlider.value || 0) + max * horizontalDelta / width));
      progressSlider.value = String(next);
      progressSlider.dispatchEvent(new Event("input", { bubbles: true }));
      clearTimeout(wheelCommitTimer);
      wheelCommitTimer = window.setTimeout(() => {
        progressSlider.dispatchEvent(new Event("change", { bubbles: true }));
      }, 120);
    }, { passive: false });

    // Change-driven sync. The old loop rewrote the progress style, five tick labels and the split
    // markers (which re-read and compare the whole MML text) on every animation frame, even while
    // idle. Now DOM writes happen only when the slider state changes; when nothing changes for
    // ~0.5s the loop drops from rAF to a 250ms poll and returns to rAF on the first change.
    let lastValueSignature = "";
    let lastTickSignature = "";
    let lastTickNode = null;
    let lastMarkerCheck = 0;
    let lastMarkerRevision = -1;
    let stableFrames = 0;
    let frameId = 0;
    let timerId = 0;
    const sync = () => {
      const max = Math.max(0, Number(progressSlider.max) || 0);
      const value = Math.max(0, Math.min(max || 0, Number(progressSlider.value) || 0));
      const disabled = progressSlider.disabled || max <= 0;
      const valueSignature = `${max}|${value}|${disabled ? 1 : 0}`;
      const changed = valueSignature !== lastValueSignature;
      if (changed) {
        lastValueSignature = valueSignature;
        const percent = max > 0 ? value / max * 100 : 0;
        progressWrap.style.setProperty("--wb4-playback-progress", `${percent}%`);
        progressWrap.classList.toggle("disabled", disabled);
        if (state.ui.playheadLabel) state.ui.playheadLabel.textContent = formatClock(value);
      }
      const tickSignature = `${max}|${state.ui.timelineTicks?.length || 0}`;
      const firstTick = state.ui.timelineTicks?.[0] || null;
      if (tickSignature !== lastTickSignature || firstTick !== lastTickNode) {
        lastTickSignature = tickSignature;
        lastTickNode = firstTick;
        state.ui.timelineTicks?.forEach((node, index) => { node.textContent = formatClock(max * (index / 4)); });
      }
      const now = performance.now();
      const revision = Number(state.scoreSplitMarkerRevision) || 0;
      if (changed || revision !== lastMarkerRevision || now - lastMarkerCheck > 1000) {
        lastMarkerRevision = revision;
        lastMarkerCheck = now;
        renderTimelineScoreSplitMarkers(max);
      }
      return changed;
    };
    const scheduleSync = (fast) => {
      if (frameId || timerId) return;
      if (fast) frameId = window.requestAnimationFrame(runSync);
      else timerId = window.setTimeout(runSync, 250);
    };
    const runSync = () => {
      frameId = 0;
      timerId = 0;
      stableFrames = sync() ? 0 : stableFrames + 1;
      scheduleSync(stableFrames < 30);
    };
    const wakeSync = () => {
      stableFrames = 0;
      if (timerId) { window.clearTimeout(timerId); timerId = 0; }
      scheduleSync(true);
    };
    progressSlider.addEventListener("input", wakeSync);
    progressSlider.addEventListener("change", wakeSync);
    progressWrap.addEventListener("pointerdown", wakeSync);
    scheduleSync(true);
  }

  function segmented(defs, current, onChange, className = "") {
    const wrap = el("div", `wb4-segmented ${className}`.trim());
    const buttons = new Map();
    const setValue = (next, { silent = true, mixed = false } = {}) => {
      wrap.dataset.mixed = mixed ? "true" : "false";
      for (const [value, button] of buttons.entries()) {
        const active = !mixed && String(value) === String(next);
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      }
      if (!silent && !mixed) onChange(next);
    };
    defs.forEach(([value, label]) => {
      const button = el("button", "wb4-segment", { type: "button", text: label, "aria-pressed": value === current ? "true" : "false" });
      button.dataset.value = String(value);
      button.classList.toggle("active", value === current);
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") === "true") return;
        setValue(value, { silent: false });
      });
      buttons.set(String(value), button);
      wrap.append(button);
    });
    wrap.setValue = setValue;
    return wrap;
  }

  function notchSlider(defs, current, onChange, className = "") {
    const wrap = el("div", `wb17-notch ${className}`.trim());
    const last = Math.max(1, defs.length - 1);
    const track = el("div", "wb17-notch-track");
    const input = el("input", "wb17-notch-input", { type: "range", min: "0", max: String(defs.length - 1), step: "1", value: "0" });
    const ticks = el("div", "wb17-notch-ticks", { "aria-hidden": "true" });
    defs.forEach((_, i) => {
      const tick = el("span", "wb17-notch-tick");
      tick.style.setProperty("--p", String(i / last));
      ticks.append(tick);
    });
    const readout = el("span", "wb17-notch-readout");
    const indexOf = value => Math.max(0, defs.findIndex(([v]) => String(v) === String(value)));
    let lastValue = current;
    let lastMixed = false;
    const setValue = (next, { silent = true, mixed = false } = {}) => {
      wrap.dataset.mixed = mixed ? "true" : "false";
      lastValue = next;
      lastMixed = mixed;
      const idx = indexOf(next);
      input.value = String(idx);
      input.style.setProperty("--p", String(idx / last));
      readout.textContent = mixed ? "-" : defs[idx][1];
      input.setAttribute("aria-valuetext", readout.textContent);
      if (!silent && !mixed) onChange(defs[idx][0]);
    };
    input.addEventListener("input", () => setValue(defs[Number(input.value)][0], { silent: false }));
    track.append(ticks, input);
    wrap.append(track, readout);
    wrap.setValue = setValue;
    wrap.relabel = nextDefs => {
      nextDefs.forEach(([, label], i) => { if (defs[i]) defs[i][1] = label; });
      setValue(lastValue, { mixed: lastMixed });
    };
    setValue(current);
    return wrap;
  }

  function selectControl(values, current, onChange, className = "") {
    const select = el("select", `wb4-select ${className}`.trim());
    values.forEach(([value, label]) => {
      const option = el("option", "", { value, text: label });
      if (String(value) === String(current)) option.selected = true;
      select.append(option);
    });
    select.addEventListener("change", () => onChange(select.value));
    return select;
  }

  function sliderNumber({ min, max, step, value, suffix = "", onChange }) {
    const wrap = el("div", "wb4-slider-number");
    let currentMin = Number(min);
    let currentMax = Number(max);
    let currentStep = Number(step) || 1;
    let currentValue = Number(value) || 0;
    const range = el("input", "wb4-range", { type: "range", min: currentMin, max: currentMax, step: currentStep, value: currentValue });
    const number = el("input", "wb4-number", { type: "number", min: currentMin, max: currentMax, step: currentStep, value: currentValue });
    const suffixNode = suffix ? el("span", "wb4-number-suffix", { text: suffix }) : null;
    const normalize = raw => {
      let next = Number(raw);
      if (!Number.isFinite(next)) next = currentValue;
      next = Math.max(currentMin, Math.min(currentMax, next));
      if (currentStep >= 1) next = Math.round(next / currentStep) * currentStep;
      return next;
    };
    const setValue = (raw, { silent = true, mixed = false } = {}) => {
      const next = normalize(raw);
      currentValue = next;
      // 채널 값이 서로 다른 상태에서는 일괄 슬라이더의 thumb를 특정 채널 값으로 끌고 가지 않는다.
      // 숫자 칸만 mixed 상태로 비우고, 사용자가 일괄 슬라이더를 직접 움직였을 때만 새 값이 된다.
      if (!mixed) {
        range.value = String(next);
        number.value = String(next);
      } else {
        number.value = "";
      }
      wrap.dataset.mixed = mixed ? "true" : "false";
      number.placeholder = mixed ? t("mixedValues") : "";
      if (!silent) onChange(next);
    };
    const setBounds = ({ min: nextMin, max: nextMax, step: nextStep = currentStep } = {}) => {
      currentMin = Number(nextMin);
      currentMax = Number(nextMax);
      currentStep = Number(nextStep) || 1;
      range.min = number.min = String(currentMin);
      range.max = number.max = String(currentMax);
      range.step = number.step = String(currentStep);
    };
    range.addEventListener("input", () => setValue(range.value, { silent: false }));
    number.addEventListener("change", () => setValue(number.value, { silent: false }));
    wrap.setValue = setValue;
    wrap.setBounds = setBounds;
    wrap.setDisabled = disabled => {
      const next = Boolean(disabled);
      range.disabled = next;
      number.disabled = next;
      wrap.classList.toggle("is-disabled", next);
      wrap.setAttribute("aria-disabled", next ? "true" : "false");
    };
    wrap._range = range;
    wrap._number = number;
    wrap.append(range, number);
    if (suffixNode) wrap.append(suffixNode);
    return wrap;
  }

  function toggleControl(labelText, checked, onChange, className = "") {
    const label = el("label", `wb4-toggle-row ${className}`.trim());
    const input = el("input", "", { type: "checkbox", checked });
    label.append(input, el("span", "", { text: labelText }));
    input.addEventListener("change", () => onChange(input.checked));
    label._input = input;
    return label;
  }

  function optionRow(labelKey, control, hintKey = "", className = "") {
    const row = el("div", `wb4-option-row ${className}`.trim());
    const label = el("div", "wb4-option-name");
    label.append(keyedText(labelKey, "", "strong"));
    if (hintKey) label.append(keyedText(hintKey, "", "small"));
    const body = el("div", "wb4-option-control");
    if (control) body.append(control);
    row.append(label, body);
    return row;
  }

  function getApplySignature() {
    const transformOptions = {
      channels: state.options.channels,
      leading: state.options.leading,
      fade: state.options.fade,
      trim: state.options.trim,
      tempo: state.options.tempo,
      drumSimplify: state.options.drumSimplify,
      drumParts: state.options.drumSimplify ? getDrumSimplifyMask() : null,
      volumeSimplify: state.options.volumeSimplify,
      volumeSimplifyChannels: state.options.volumeSimplifyChannels,
      tempoOverrides: state.tempoOverrides,
      scale: getScalePlan(),
      technique: getTechniquePlan(),
      dynamics: state.options.dynamics
    };
    return `${state.sourceVersion}|${JSON.stringify(transformOptions)}`;
  }

  function queueApply({ immediate = false, userEdit = true } = {}) {
    if (userEdit) markPlayerEdited();
    if (state.applyFrame) cancelAnimationFrame(state.applyFrame);
    if (state.applyTimer) clearTimeout(state.applyTimer);
    const run = () => {
      state.applyTimer = 0;
      state.applyFrame = requestAnimationFrame(() => {
        state.applyFrame = 0;
        applyFromSource();
      });
    };
    if (immediate) run();
    else state.applyTimer = window.setTimeout(run, 72);
  }

  function genreValues() {
    return [["pop", t("pop")], ["jazz", t("jazz")], ["ballad", t("ballad")], ["bossa", t("bossa")], ["rock", t("rock")], ["funk", t("funk")], ["classical", t("classical")]];
  }

  function genreValuesWithPlaceholder() {
    return [["", t("genreSelect")], ...genreValues()];
  }

  function updateMidiChannelFilter() {
    const dialog = $("midiConvertDialog");
    if (!dialog) return;
    dialog.removeAttribute("data-active-channel");
    dialog.querySelectorAll(".midi-role-row,[data-midi-group-channel]").forEach(node => { node.hidden = false; });
    dialog.querySelectorAll("details.midi-instrument-section").forEach(section => { section.open = true; });
  }

  function setSourceName(name) {
    if (!state.ui.fileName || !name) return;
    state.ui.fileName.hidden = false;
    state.ui.fileName.textContent = String(name);
    state.ui.fileName.dataset.hasFile = "true";
    if (state.ui.fileState) state.ui.fileState.hidden = true;
    if (state.ui.restoreButton) state.ui.restoreButton.hidden = true;
  }


  const PLAYER_SESSION_DB = "mobibard-player-session-v1";
  const PLAYER_SESSION_STORE = "sessions";
  const PLAYER_SESSION_KEY = "last";

  function openPlayerSessionDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error("IndexedDB unavailable")); return; }
      const request = indexedDB.open(PLAYER_SESSION_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PLAYER_SESSION_STORE)) db.createObjectStore(PLAYER_SESSION_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
    });
  }

  async function readPlayerSession() {
    let db;
    try {
      db = await openPlayerSessionDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(PLAYER_SESSION_STORE, "readonly");
        const request = tx.objectStore(PLAYER_SESSION_STORE).get(PLAYER_SESSION_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error("Session read failed"));
      });
    } catch (_) {
      return null;
    } finally {
      try { db?.close(); } catch (_) {}
    }
  }

  async function writePlayerSession(snapshot) {
    let db;
    try {
      db = await openPlayerSessionDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(PLAYER_SESSION_STORE, "readwrite");
        tx.objectStore(PLAYER_SESSION_STORE).put(snapshot, PLAYER_SESSION_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("Session write failed"));
        tx.onabort = () => reject(tx.error || new Error("Session write aborted"));
      });
      return true;
    } catch (_) {
      return false;
    } finally {
      try { db?.close(); } catch (_) {}
    }
  }

  function normalizeSessionOptions(saved = {}) {
    const channels = cloneChannelOptions(saved.channels || state.options.channels);
    return {
      channels,
      leading: { beats: Math.max(0, Math.min(600, Math.round((Number(saved.leading?.beats) || 0) * 2) / 2)) },
      fade: {
        inSeconds: normalizeFadeSeconds(saved.fade?.inSeconds),
        outSeconds: normalizeFadeSeconds(saved.fade?.outSeconds)
      },
      trim: normalizeTrimOption(saved.trim),
      tempo: {
        scale: Math.max(50, Math.min(200, Math.round(Number(saved.tempo?.scale) || 100))),
        simplify: saved.tempo?.simplify !== false
      },
      drumSimplify: saved.drumSimplify !== false,
      drumReinterpret: saved.drumReinterpret !== false,
      midiPerformance: saved.midiPerformance !== false,
      effectEcho: saved.effectEcho === true,
      effectChorus: saved.effectChorus === true,
      parallelScore: saved.parallelScore === true,
      volumeSimplify: Array.isArray(saved.volumeSimplifyChannels) ? saved.volumeSimplifyChannels.slice(0, PART_SLOT_MAX).some(Boolean) : saved.volumeSimplify === true,
      volumeSimplifyChannels: Array.from({ length: PART_SLOT_MAX }, (_, index) => Array.isArray(saved.volumeSimplifyChannels) ? saved.volumeSimplifyChannels[index] === true : saved.volumeSimplify === true),
      scale: normalizeScaleOption(saved.scale),
      technique: normalizeTechniqueOption(saved.technique),
      dynamics: cloneDynamicsOption(saved.dynamics),
      split: {
        maxChars: Math.max(200, Math.min(5000, Math.round(Number(saved.split?.maxChars) || 2400))),
        searchPercent: [50, 60, 70, 80, 90].includes(Number(saved.split?.searchPercent)) ? Number(saved.split.searchPercent) : 50
      }
    };
  }

  function syncCommonOptionControls() {
    state.ui.tempoScaleControl?.setValue?.(state.options.tempo.scale);
    state.ui.leadingControl?.setValue?.(state.options.leading.beats * 0.5);
    state.ui.fadeInControl?.setValue?.(String(normalizeFadeSeconds(state.options.fade?.inSeconds)));
    state.ui.fadeOutControl?.setValue?.(String(normalizeFadeSeconds(state.options.fade?.outSeconds)));
    updateTempoCleanButton();
    syncParallelScoreUi();
    state.ui.leadingControl?.setSuffix?.(t("seconds"));
    syncMidiQuantizeControl();
    syncVolumeSimplifyControls();
    syncScaleControls();
    syncTechniqueControls();
  }

  function markPlayerEdited() {
    if (state.restoringSession || !state.sourceMml) return;
    state.sessionHasUserEdit = true;
    scheduleSessionPersist();
  }

  async function persistLastPlayerSession() {
    if (state.restoringSession || !state.sessionHasUserEdit || !state.sourceMml) return;
    const name = String(state.sourceMeta?.name || state.ui.fileName?.textContent || "").trim();
    if (!name || name === t("noFile")) return;
    if (name === "Sample MML" && state.sourceMeta?.sourceType === "mml") return;
    let midiState = null;
    try {
      const exported = window.MobibardMidiEditor?.exportSessionState?.() || null;
      if (exported?.pendingMidiImport?.name === name) midiState = exported;
    } catch (_) {}
    const snapshot = {
      version: 3,
      userEdited: true,
      savedAt: Date.now(),
      name,
      sourceMml: String(state.sourceMml || ""),
      originalMml: String(state.originalMml || state.sourceMml || ""),
      sourceMeta: { ...state.sourceMeta, name },
      resultMml: String($("mainMml")?.value || ""),
      options: JSON.parse(JSON.stringify(state.options)),
      channelDraft: state.channelDraft ? normalizedChannelOptionSnapshot(state.channelDraft.channels, state.channelDraft.dynamics) : null,
      // 채널 옵션 밖에 따로 두는 초안(간소화 · 양자화 · 슬러 유형)도 함께 저장한다.
      simplifyDraft: getSimplifyDraft(),
      quantizeDraft: getQuantizeDraft(),
      slurDraft: getSlurDraft(),
      channelOptionsDirty: Boolean(state.channelOptionsDirty),
      instrumentDirty: Boolean(state.instrumentDirty),
      manualEdited: Boolean(state.manualEdited),
      tempoOverrides: normalizeTempoOverrides(state.tempoOverrides),
      activeWorkspaceTab: state.activeWorkspaceTab || "note",
      activeOptionFeature: state.activeOptionFeature || "rest",
      activeFeatureByTab: { ...state.activeFeatureByTab },
      activeChannelView: Number(state.activeChannelView),
      midiQuantizeDivision: Number(state.midiQuantizeDivision) === 32 ? 32 : 64,
      midiChannelQuantize: state.midiChannelQuantize.slice(0, PART_SLOT_MAX),
      midiChannelSlur: normalizeSlurList(state.midiChannelSlur),
      trackInfo: state.trackInfo,
      midiState
    };
    await writePlayerSession(snapshot);
  }

  function scheduleSessionPersist(delay = 160) {
    if (state.restoringSession || !state.sessionHasUserEdit || !state.sourceMml) return;
    clearTimeout(state.sessionSaveTimer);
    state.sessionSaveTimer = window.setTimeout(() => {
      state.sessionSaveTimer = 0;
      void persistLastPlayerSession();
    }, Math.max(60, Number(delay) || 160));
  }

  function isDefaultSampleSourceActive() {
    return String(state.sourceMeta?.name || "") === "Sample MML"
      && String(state.sourceMeta?.sourceType || "") === "mml";
  }

  async function loadSessionRestorePrompt() {
    const snapshot = await readPlayerSession();
    // The built-in Sample MML is a live demo source, not a user-loaded document.
    // Keep it fully editable while still offering restoration of a saved real session.
    if (!snapshot?.sourceMml || !snapshot?.name || snapshot.version < 3 || snapshot.userEdited !== true
      || (state.sourceMml && !isDefaultSampleSourceActive())) return;
    state.sessionLoadedSnapshot = snapshot;
    if (state.ui.restoreButton && state.ui.fileName) {
      state.ui.fileName.hidden = true;
      state.ui.restoreButton.textContent = `${snapshot.name} ${t("restoreSuffix")}`;
      state.ui.restoreButton.title = snapshot.name;
      state.ui.restoreButton.hidden = false;
    }
  }

  function restoreChannelDraftInPlace(savedDraft = null) {
    const target = ensureChannelDraft();
    const sourceChannels = cloneChannelOptions(savedDraft?.channels || state.options.channels);
    const sourceDynamics = cloneDynamicsOption(savedDraft?.dynamics || state.options.dynamics);
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const source = sourceChannels[index];
      const channel = target.channels[index] || makeChannelOptions(index);
      channel.restMode = source.restMode;
      channel.volumeDelta = source.volumeDelta;
      channel.volumeFixed = source.volumeFixed;
      channel.octaveDelta = source.octaveDelta;
      channel.dynamicsStrength = source.dynamicsStrength;
      channel.slurWindow = source.slurWindow;
      target.channels[index] = channel;
    }
    target.dynamics.genre = sourceDynamics.genre;
    // 간소화 · 양자화 · 슬러 유형 초안: 저장된 초안이 있으면 그것을, 없으면 복원한 적용값을 쓴다.
    // (예전에는 여기서 되살리지 않아 화면을 처음 만들 때의 기본값(간소화 전부 켬)이 초안으로 남았다.)
    state.simplifyDraft = Array.isArray(savedDraft?.simplifyDraft)
      ? Array.from({ length: PART_SLOT_MAX }, (_, index) => savedDraft.simplifyDraft[index] === true)
      : state.options.volumeSimplifyChannels.map(Boolean);
    state.quantizeDraft = Array.isArray(savedDraft?.quantizeDraft)
      ? Array.from({ length: PART_SLOT_MAX }, (_, index) => normalizeQuantizeChoice(savedDraft.quantizeDraft[index]))
      : state.midiChannelQuantize.map(normalizeQuantizeChoice);
    state.slurDraft = Array.isArray(savedDraft?.slurDraft) ? normalizeSlurList(savedDraft.slurDraft) : normalizeSlurList(state.midiChannelSlur);
    return target;
  }

  async function restoreLastPlayerUiSession() {
    const snapshot = state.sessionLoadedSnapshot || await readPlayerSession();
    if (!snapshot?.sourceMml || snapshot.version < 3 || snapshot.userEdited !== true) return;
    state.restoringSession = true;
    clearTimeout(state.sessionSaveTimer);
    // Restore replaces the current editing state just like loading a file, Drive
    // source, or pasted MML. Preserve the saved editor/options state, but start
    // the restored playback context from 0 seconds instead of carrying the
    // timeline position of the page that happened to be open before restore.
    try {
      window.dispatchEvent(new CustomEvent("mobibard:playback-context-reset", {
        detail: { reason: "restore" }
      }));
    } catch (_) {}
    try {
      state.options = normalizeSessionOptions(snapshot.options || {});
      window.MobibardPartSlots?.set?.(state.options.parallelScore, { reason: "restore" });
      syncParallelScoreUi();
      state.sourceMml = String(snapshot.sourceMml || "");
      state.originalMml = String(snapshot.originalMml || snapshot.sourceMml || "");
      state.sourceMeta = { ...(snapshot.sourceMeta || {}), name: String(snapshot.name || snapshot.sourceMeta?.name || "") };
      state.sourceVersion += 1;
      state.lastApplySignature = "";
      state.lastResultMml = String(snapshot.resultMml || "");
      state.manualEdited = Boolean(snapshot.manualEdited);
      state.tempoOverrides = normalizeTempoOverrides(snapshot.tempoOverrides);
      state.midiQuantizeDivision = Number(snapshot.midiQuantizeDivision) === 32 ? 32 : 64;
      if (Array.isArray(snapshot.midiChannelQuantize)) state.midiChannelQuantize = snapshot.midiChannelQuantize.slice(0, PART_SLOT_MAX).map(normalizeQuantizeChoice);
      if (Array.isArray(snapshot.midiChannelSlur)) state.midiChannelSlur = normalizeSlurList(snapshot.midiChannelSlur);
      resetPipelineCache();
      state.metricsCache = { sourceVersion: -1, restInput: "", rest: new Map(), volumeSource: "", volume: [], noteStatsSource: "", noteStats: [], tempoInput: "", tempoResult: null };

      const savedDrafts = { simplifyDraft: snapshot.simplifyDraft, quantizeDraft: snapshot.quantizeDraft, slurDraft: snapshot.slurDraft };
      restoreChannelDraftInPlace(snapshot.channelDraft ? { ...snapshot.channelDraft, ...savedDrafts } : savedDrafts);

      const mainMml = $("mainMml");
      if (mainMml) {
        state.applying = true;
        mainMml.dataset.playerUiApply = "1";
        mainMml.value = String(snapshot.resultMml || state.sourceMml);
        mainMml.dispatchEvent(new Event("input", { bubbles: true }));
        delete mainMml.dataset.playerUiApply;
        state.applying = false;
      }

      if (snapshot.midiState) {
        try { window.MobibardMidiEditor?.restoreSessionState?.(snapshot.midiState); } catch (_) {}
      }
      // 정보: 저장된 원본 MIDI 분석에서 다시 구하고, 없으면 저장해 둔 값을 쓴다.
      state.trackInfo = trackInfoFromGroups(snapshot.midiState?.pendingMidiImport?.overview?.instrumentGroups) || snapshot.trackInfo || null;
      updateTrackInfo();
      setSourceName(state.sourceMeta.name || snapshot.name);
      syncCommonOptionControls();
      syncChannelDraftControls();
      setChannelOptionsDirty(Boolean(snapshot.channelOptionsDirty));
      setInstrumentDirty(Boolean(snapshot.instrumentDirty));
      state.activeOptionFeature = Object.values(OPTION_FEATURE_GROUPS).flat().includes(snapshot.activeOptionFeature) ? snapshot.activeOptionFeature : "rest";
      activateChannelView(Number.isFinite(Number(snapshot.activeChannelView)) ? Number(snapshot.activeChannelView) : 0);
      if (snapshot.activeFeatureByTab && typeof snapshot.activeFeatureByTab === "object") {
        state.activeFeatureByTab = Object.fromEntries(Object.entries(OPTION_FEATURE_GROUPS)
          .filter(([tabName, features]) => features.includes(snapshot.activeFeatureByTab[tabName]))
          .map(([tabName]) => [tabName, snapshot.activeFeatureByTab[tabName]]));
      }
      activateWorkspaceTab(normalizeWorkspaceTabName(snapshot.activeWorkspaceTab));
      if (isChannelWorkspaceTab()) activateOptionFeature(state.activeOptionFeature);
      if (state.ui.manualBadge) state.ui.manualBadge.hidden = !state.manualEdited;

      // A saved result string can be slightly older than the saved option state
      // (for example when the page closes immediately after toggling tempo cleanup).
      // Rebuild non-manual sessions from the original source + restored options so
      // tempo cleanup, tempo scaling and the other deterministic stages are restored
      // exactly as if the source had just been loaded. Manual code edits are the one
      // exception: their saved result is intentional and must remain byte-for-byte.
      if (!state.manualEdited) {
        state.lastApplySignature = "";
        applyFromSource({ force: true });
      } else {
        const restoredAnalysis = getTempoCleanupAnalysis(String(mainMml?.value || state.sourceMml));
        state.tempoCleanCount = Math.max(0, Number(restoredAnalysis?.removedCount) || 0);
        const restoredVol = getVolumeSimplifyAnalysis(String(mainMml?.value || state.sourceMml));
        state.volumeSimplifyCount = Math.max(0, Number(restoredVol?.removedChanges) || 0);
        updateTempoCleanButton();
      }

      clearPendingPlaybackPreview();
      scheduleChannelCountsUpdate();
      scheduleCopyRowsRender();
      scheduleOptionMetricsUpdate();
      state.sessionLoadedSnapshot = null;
      state.sessionHasUserEdit = true;
    } finally {
      state.restoringSession = false;
    }
    scheduleSessionPersist(120);
  }

  const TEMPO_OVERRIDE_BEAT_EPSILON = 1e-6;

  function normalizeOverrideBpm(value) {
    const bpm = Math.round(Number(value));
    return Math.max(32, Math.min(255, Number.isFinite(bpm) ? bpm : 120));
  }

  function normalizeOverrideBeat(value) {
    const beat = Number(value);
    if (!Number.isFinite(beat)) return 0;
    return Math.round(Math.max(0, beat) * 1e6) / 1e6;
  }

  function normalizeTempoOverride(value = {}) {
    // 템포 추가(insert)·삭제(delete): 박 위치로만 찾는다(재생롤 우클릭 메뉴).
    if (value.kind === "insert" || value.kind === "delete") {
      const beat = normalizeOverrideBeat(value.beat);
      return {
        key: `${value.kind}:beat${beat.toFixed(6)}`,
        kind: value.kind,
        bpm: value.kind === "insert" ? normalizeOverrideBpm(value.bpm) : 0,
        part: 0,
        beat,
        partOrdinal: -1,
        globalOrdinal: -1
      };
    }
    const kind = value.kind === "start" ? "start" : "explicit";
    const bpm = normalizeOverrideBpm(value.bpm);
    // Recalculating edits (노트 재계산) also rewrite note lengths, so each one is kept as its own
    // step (unique key) and replayed in order with the BPM it changed from.
    const recalc = Boolean(value.recalc) && Number.isFinite(Number(value.fromBpm));
    const recalcFields = recalc
      ? { recalc: true, fromBpm: normalizeOverrideBpm(value.fromBpm), recalcId: String(value.recalcId || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`) }
      : {};
    if (kind === "start") {
      return {
        key: recalc ? `start:r${recalcFields.recalcId}` : "start",
        kind,
        bpm,
        part: -1,
        beat: 0,
        partOrdinal: -1,
        globalOrdinal: -1,
        ...recalcFields
      };
    }
    const part = Number.isInteger(Number(value.part)) ? Math.max(0, Math.min(PART_SLOT_MAX - 1, Number(value.part))) : 0;
    const beat = normalizeOverrideBeat(value.beat);
    const partOrdinal = Number.isInteger(Number(value.partOrdinal)) ? Math.max(-1, Number(value.partOrdinal)) : -1;
    const globalOrdinal = Number.isInteger(Number(value.globalOrdinal)) ? Math.max(-1, Number(value.globalOrdinal)) : -1;
    const ordinalKey = partOrdinal >= 0 ? `p${partOrdinal}` : `g${globalOrdinal}`;
    return {
      key: `part${part}:beat${beat.toFixed(6)}:${ordinalKey}${recalc ? `:r${recalcFields.recalcId}` : ""}`,
      kind,
      bpm,
      part,
      beat,
      partOrdinal,
      globalOrdinal,
      ...recalcFields
    };
  }

  function normalizeTempoOverrides(values = []) {
    const list = (Array.isArray(values) ? values : []).map(raw => normalizeTempoOverride(raw));
    // Once a recalculating edit exists the edits depend on each other (later positions moved), so
    // keep them in the order they were made; a plain edit only replaces an identical one before it
    // when no recalculating edit lies in between.
    if (list.some(item => item.recalc)) {
      const ordered = [];
      for (const item of list) {
        const last = ordered[ordered.length - 1];
        if (last && !last.recalc && !item.recalc && last.key === item.key) ordered[ordered.length - 1] = item;
        else ordered.push(item);
      }
      return ordered;
    }
    const unique = new Map();
    for (const normalized of list) unique.set(normalized.key, normalized);
    return Array.from(unique.values());
  }

  function parseTempoCommandData(mml) {
    const sharedParser = window.MabiMml?.parseMabinogiMml;
    if (typeof sharedParser !== "function") return { parsed: null, events: [] };
    try {
      const parsed = sharedParser(String(mml || ""), { maxParts: PART_SLOT_MAX, padToParts: partSlots() });
      const events = [];
      (parsed?.parts || []).forEach((partInfo, partIndex) => {
        (partInfo?.tempos || []).forEach((tempo, partOrdinal) => {
          const start = Number(tempo?.globalSourceStart);
          const end = Number(tempo?.globalSourceEnd);
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return;
          events.push({
            ...tempo,
            part: Number.isInteger(tempo?.part) ? tempo.part : partIndex,
            beat: normalizeOverrideBeat(tempo?.beat),
            partOrdinal,
            globalOrdinal: -1,
            globalSourceStart: start,
            globalSourceEnd: end
          });
        });
      });
      events.sort((a, b) => a.globalSourceStart - b.globalSourceStart || a.globalSourceEnd - b.globalSourceEnd);
      events.forEach((tempo, index) => { tempo.globalOrdinal = index; });
      return { parsed, events };
    } catch (_) {
      return { parsed: null, events: [] };
    }
  }

  function deriveTempoOverride(detail = {}) {
    const marker = detail.marker || {};
    const bpm = normalizeOverrideBpm(detail.bpm);
    const beat = normalizeOverrideBeat(marker.beat);
    if (!marker.explicit && beat <= TEMPO_OVERRIDE_BEAT_EPSILON) {
      return normalizeTempoOverride({ kind: "start", bpm, recalc: Boolean(detail.recalc), fromBpm: detail.beforeBpm });
    }

    const part = Number.isInteger(Number(marker.part)) ? Math.max(0, Math.min(PART_SLOT_MAX - 1, Number(marker.part))) : 0;
    const start = Number(marker.globalSourceStart);
    const { events } = parseTempoCommandData(detail.sourceBefore);
    let target = events.find(tempo => Number.isInteger(start) && tempo.globalSourceStart === start) || null;
    if (!target) {
      const candidates = events.filter(tempo => tempo.part === part && Math.abs(tempo.beat - beat) <= TEMPO_OVERRIDE_BEAT_EPSILON);
      target = candidates[0] || null;
    }
    return normalizeTempoOverride({
      kind: "explicit",
      bpm,
      part,
      beat,
      partOrdinal: target?.partOrdinal ?? -1,
      globalOrdinal: target?.globalOrdinal ?? -1,
      recalc: Boolean(detail.recalc),
      fromBpm: detail.beforeBpm
    });
  }

  function findTempoOverrideTarget(override, events, usedStarts) {
    const available = candidate => candidate && !usedStarts.has(candidate.globalSourceStart);
    const samePartBeat = events.filter(tempo =>
      tempo.part === override.part &&
      Math.abs(tempo.beat - override.beat) <= TEMPO_OVERRIDE_BEAT_EPSILON &&
      available(tempo)
    );
    if (override.partOrdinal >= 0) {
      const exactAtBeat = samePartBeat.find(tempo => tempo.partOrdinal === override.partOrdinal);
      if (exactAtBeat) return exactAtBeat;
    }
    if (samePartBeat.length) return samePartBeat[0];

    if (override.partOrdinal >= 0) {
      const byPartOrdinal = events.find(tempo => tempo.part === override.part && tempo.partOrdinal === override.partOrdinal && available(tempo));
      if (byPartOrdinal) return byPartOrdinal;
    }
    if (override.globalOrdinal >= 0) {
      const byGlobalOrdinal = events.find(tempo => tempo.globalOrdinal === override.globalOrdinal && available(tempo));
      if (byGlobalOrdinal) return byGlobalOrdinal;
    }
    return null;
  }

  // Replays edits one by one when a recalculating edit is involved: every step sees the text the
  // user saw when making that edit, and recalculating steps rewrite their span again.
  function applyTempoOverridesSequentially(mml, overrides) {
    let output = String(mml || "");
    const rescale = window.MabiMml?.rescaleMmlTempoSegment;
    for (const override of overrides) {
      let startBeat = 0;
      if (override.kind === "start") {
        const { parsed, events } = parseTempoCommandData(output);
        const effectiveStart = (parsed?.tempos || []).find(tempo =>
          Boolean(tempo?.explicit) && Math.abs(Number(tempo?.beat) || 0) <= TEMPO_OVERRIDE_BEAT_EPSILON
        );
        const candidate = effectiveStart
          ? events.find(tempo => tempo.globalSourceStart === Number(effectiveStart.globalSourceStart))
          : null;
        if (candidate) {
          output = `${output.slice(0, candidate.globalSourceStart)}T${override.bpm}${output.slice(candidate.globalSourceEnd)}`;
        } else {
          const header = output.match(/^\s*MML\s*@/i);
          if (header) output = `${output.slice(0, header[0].length)}T${override.bpm}${output.slice(header[0].length)}`;
          else output = `MML@T${override.bpm}${output.replace(/^\s*MML\s*@/i, "").replace(/;\s*$/, "")};`;
        }
      } else {
        const { events } = parseTempoCommandData(output);
        const candidate = findTempoOverrideTarget(override, events, new Set());
        if (!candidate) continue;
        output = `${output.slice(0, candidate.globalSourceStart)}T${override.bpm}${output.slice(candidate.globalSourceEnd)}`;
        startBeat = Number(candidate.beat) || 0;
      }
      if (override.recalc && typeof rescale === "function") {
        try {
          output = rescale(output, { startBeat, fromBpm: override.fromBpm, toBpm: override.bpm }).mml;
        } catch (_) {}
      }
    }
    return output;
  }

  // ---- 템포 추가·삭제 ----
  // 첫 채널에서 박 위치(beat)에 가장 가까운 음·쉼표 앞 자리를 찾는다(붙임줄 & 바로 뒤는 피한다).
  function findTempoInsertIndex(mml, beat) {
    const parts = window.MabiMml?.splitMmlPartsDetailed?.(mml) || [];
    const part = parts[0];
    if (!part) return -1;
    const s = part.text;
    const NOTE = "cdefgab";
    let i = 0, pos = 0, defaultBeats = 1;
    let best = { index: part.sourceEnd, dist: Infinity };
    const readNumber = () => { const from = i; while (i < s.length && /\d/.test(s[i])) i++; return i > from ? Number(s.slice(from, i)) : null; };
    const readDots = base => { let dur = base, add = base / 2; while (s[i] === ".") { dur += add; add /= 2; i++; } return dur; };
    const consider = (index, at) => {
      let k = index - 1;
      while (k >= 0 && /\s/.test(s[k])) k--;
      if (k >= 0 && s[k] === "&") return;
      const dist = Math.abs(at - beat);
      if (dist < best.dist - 1e-9) best = { index: part.sourceStart + index, dist };
    };
    while (i < s.length) {
      const start = i;
      const ch = s[i].toLowerCase();
      if (NOTE.includes(ch) || ch === "r") {
        consider(start, pos);
        i++;
        if (ch !== "r" && (s[i] === "+" || s[i] === "#" || s[i] === "-")) i++;
        const n = readNumber();
        pos += n == null ? readDots(defaultBeats) : (n > 0 ? readDots(4 / n) : 0);
      } else if (ch === "n") {
        consider(start, pos);
        i++;
        readNumber();
        pos += readDots(defaultBeats);
      } else if (ch === "l") {
        i++;
        const n = readNumber();
        if (n != null && n > 0) defaultBeats = readDots(4 / n);
      } else {
        i++;
        if (ch === "t" || ch === "o" || ch === "v") readNumber();
      }
    }
    consider(s.length, pos);
    return best.index;
  }

  function applyTempoStructureOverride(mml, override) {
    let output = String(mml || "");
    const beat = normalizeOverrideBeat(override?.beat);
    const near = tempo => Math.abs((Number(tempo.beat) || 0) - beat) <= 1e-4;
    if (override?.kind === "delete") {
      if (beat <= TEMPO_OVERRIDE_BEAT_EPSILON) return output;
      const { events } = parseTempoCommandData(output);
      for (const tempo of events.filter(near).sort((a, b) => b.globalSourceStart - a.globalSourceStart)) {
        output = `${output.slice(0, tempo.globalSourceStart)}${output.slice(tempo.globalSourceEnd)}`;
      }
      return output;
    }
    if (override?.kind === "insert") {
      const bpm = normalizeOverrideBpm(override.bpm);
      const { events } = parseTempoCommandData(output);
      const existing = events.filter(near);
      if (existing.length) {
        for (const tempo of existing.sort((a, b) => b.globalSourceStart - a.globalSourceStart)) {
          output = `${output.slice(0, tempo.globalSourceStart)}T${bpm}${output.slice(tempo.globalSourceEnd)}`;
        }
        return output;
      }
      const index = findTempoInsertIndex(output, beat);
      if (index < 0) return output;
      return `${output.slice(0, index)}T${bpm}${output.slice(index)}`;
    }
    return output;
  }
  window.MobibardTempoStructure = Object.freeze({ apply: (mml, override) => applyTempoStructureOverride(mml, override) });

  function recordTempoStructureOverride(detail = {}) {
    const override = normalizeTempoOverride({ kind: detail.kind, beat: detail.beat, bpm: detail.bpm });
    const near = item => Math.abs((Number(item.beat) || 0) - override.beat) <= 1e-4;
    let list = normalizeTempoOverrides(state.tempoOverrides);
    if (override.kind === "delete" && list.some(item => item.kind === "insert" && near(item))) {
      // 내가 추가한 템포를 지우는 것이면 추가 기록만 없앤다.
      list = list.filter(item => !(item.kind === "insert" && near(item)));
    } else {
      // 같은 박의 예전 추가·삭제·수정 기록은 새 기록이 대신한다.
      list = list.filter(item => !(near(item) && (item.kind === "insert" || item.kind === "delete" || item.kind === "explicit")));
      list.push(override);
    }
    state.tempoOverrides = list;
    state.lastApplySignature = "";
    state.manualEdited = true;
    invalidateCopySplitPlan();
    if (state.ui.manualBadge) state.ui.manualBadge.hidden = false;
    markPlayerEdited();
    scheduleChannelCountsUpdate();
    scheduleCopyRowsRender();
    scheduleOptionMetricsUpdate();
    scheduleSessionPersist();
  }

  function applyTempoOverridesToMml(mml, values = state.tempoOverrides) {
    let output = String(mml || "");
    let overrides = normalizeTempoOverrides(values);
    if (!output || !overrides.length) return output;
    const isStructural = item => item.kind === "insert" || item.kind === "delete";
    for (const item of overrides.filter(isStructural)) output = applyTempoStructureOverride(output, item);
    overrides = overrides.filter(item => !isStructural(item));
    if (!overrides.length) return output;
    if (overrides.some(override => override.recalc)) return applyTempoOverridesSequentially(output, overrides);

    const { parsed, events } = parseTempoCommandData(output);
    const replacements = new Map();
    const usedStarts = new Set();
    let startBpm = null;

    for (const override of overrides) {
      if (override.kind === "start") {
        const effectiveStart = (parsed?.tempos || []).find(tempo =>
          Boolean(tempo?.explicit) && Math.abs(Number(tempo?.beat) || 0) <= TEMPO_OVERRIDE_BEAT_EPSILON
        );
        const candidate = effectiveStart
          ? events.find(tempo => tempo.globalSourceStart === Number(effectiveStart.globalSourceStart))
          : null;
        if (candidate && !usedStarts.has(candidate.globalSourceStart)) {
          replacements.set(candidate.globalSourceStart, { ...candidate, bpm: override.bpm });
          usedStarts.add(candidate.globalSourceStart);
        } else {
          startBpm = override.bpm;
        }
        continue;
      }

      const candidate = findTempoOverrideTarget(override, events, usedStarts);
      if (!candidate) continue;
      replacements.set(candidate.globalSourceStart, { ...candidate, bpm: override.bpm });
      usedStarts.add(candidate.globalSourceStart);
    }

    const ordered = Array.from(replacements.values()).sort((a, b) => b.globalSourceStart - a.globalSourceStart);
    for (const replacement of ordered) {
      output = `${output.slice(0, replacement.globalSourceStart)}T${replacement.bpm}${output.slice(replacement.globalSourceEnd)}`;
    }

    if (startBpm != null) {
      const header = output.match(/^\s*MML\s*@/i);
      if (header) output = `${output.slice(0, header[0].length)}T${startBpm}${output.slice(header[0].length)}`;
      else output = `MML@T${startBpm}${output.replace(/^\s*MML\s*@/i, "").replace(/;\s*$/, "")};`;
    }
    return output;
  }

  function recordTempoOverride(detail = {}) {
    const override = deriveTempoOverride(detail);
    state.tempoOverrides = normalizeTempoOverrides([...state.tempoOverrides, override]);
    state.lastApplySignature = "";
    state.manualEdited = true;
    invalidateCopySplitPlan();
    if (state.ui.manualBadge) state.ui.manualBadge.hidden = false;
    markPlayerEdited();
    scheduleChannelCountsUpdate();
    scheduleCopyRowsRender();
    scheduleOptionMetricsUpdate();
    scheduleSessionPersist();
  }

  function scaleTempoCommands(mml, percent) {
    const factor = Number(percent) / 100;
    if (!Number.isFinite(factor) || Math.abs(factor - 1) < .0001) return String(mml || "");
    return String(mml || "").replace(/([tT])(\d{1,3})/g, (_, command, raw) => `${command}${Math.max(32, Math.min(255, Math.round(Number(raw) * factor)))}`);
  }

  function resultMml(result, fallback) {
    if (typeof result === "string") return result;
    return typeof result?.mml === "string" ? result.mml : fallback;
  }

  function resetPipelineCache() {
    state.pipelineCache = { sourceVersion: state.sourceVersion, stages: [] };
  }

  function pipelineStage(index, previousKey, name, optionKey, input, runner, diagnostics) {
    if (state.pipelineCache.sourceVersion !== state.sourceVersion) resetPipelineCache();
    const key = `${previousKey}|${name}:${JSON.stringify(optionKey)}`;
    const cached = state.pipelineCache.stages[index];
    if (cached?.key === key) {
      diagnostics.cacheHits += 1;
      return { output: cached.output, key };
    }
    const started = performance.now();
    const output = String(runner(input) ?? input);
    diagnostics.stageDurations[name] = Math.round((performance.now() - started) * 10) / 10;
    state.pipelineCache.stages[index] = { key, output };
    state.pipelineCache.stages.length = index + 1;
    return { output, key };
  }

  // mask: 채널별 간소화 여부(6칸). null이면 모든 채널을 계산한다(채널별 삭제 개수 표시용).
  function getVolumeSimplifyAnalysis(input, mask = state.options.volumeSimplifyChannels) {
    const source = String(input || "");
    const key = mask ? mask.map(v => (v ? 1 : 0)).join("") : "all";
    const cache = state.metricsCache.volSimp instanceof Map ? state.metricsCache.volSimp : (state.metricsCache.volSimp = new Map());
    const hit = cache.get(key);
    if (hit && hit.source === source) return hit.result;
    let result = { mml: source, removedChanges: 0 };
    try {
      result = window.MabiOptimizer?.simplifyVolumesMml?.(source, { partCount: partSlots(), maxDelta: 1, parts: mask || undefined }) || result;
    } catch (_) {}
    cache.set(key, { source, result });
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    return result;
  }

  function getTempoCleanupAnalysis(input) {
    const source = String(input || "");
    if (state.metricsCache.tempoInput === source && state.metricsCache.tempoResult) return state.metricsCache.tempoResult;
    let result = { mml: source, removedCount: 0 };
    try {
      result = window.MabiOptimizer?.simplifyTemposMml?.(source, {
        partCount: partSlots(),
        maxBpmDeltaExclusive: 5,
        preserveExtrema: true
      }) || result;
    } catch (_) {}
    state.metricsCache.tempoInput = source;
    state.metricsCache.tempoResult = result;
    return result;
  }


  function dynamicsStrengthGroups(channels) {
    const groups = [];
    for (const strength of ["light", "normal", "strong"]) {
      const targets = [];
      channels.forEach((channel, index) => { if (normalizeDynamicsStrength(channel.dynamicsStrength) === strength) targets.push(index); });
      if (targets.length) groups.push([strength, targets]);
    }
    return groups;
  }

  function applyTrimStage(input, optimizer) {
    const trim = normalizeTrimOption(state.options.trim);
    if ((trim.startSeconds <= 0 && trim.endSeconds == null) || !optimizer?.trimTimeRangeMml) return input;
    return resultMml(optimizer.trimTimeRangeMml(input, { partCount: partSlots(), startSeconds: trim.startSeconds, endSeconds: trim.endSeconds }), input);
  }

  // 지금 쓸 음계 바꾸기 계획: 어떤 음계로, 원곡 조는 무엇이고, 어느 채널에. 안 쓰면 null.
  //   드럼이 들어 있는 채널은 사용자가 켜 두었어도 언제나 뺀다.
  //   pending: 아직 적용하지 않은 악기 설정으로 만든 미리듣기(그 설정의 드럼 채널을 본다).
  function getScaleSkipMask(pending = false) {
    let mask = [];
    try { mask = window.MobibardPlayerScaleSkipParts?.(pending) || []; } catch (_) {}
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => Boolean(mask[index]));
  }
  function getDetectedKey() {
    const source = String(state.originalMml || state.sourceMml || "");
    const skip = getScaleSkipMask();
    const cacheKey = skip.map(Number).join("");
    const cache = state.scaleKeyCache;
    if (cache && cache.source === source && cache.key === cacheKey) return cache.value;
    let value = null;
    try {
      const notes = (window.MabiOptimizer?.getMmlTimeline?.(source, { partCount: PART_SLOT_MAX })?.notes || []).filter(note => !skip[note.part]);
      value = window.MabiScale?.detectKey?.(notes) || null;
    } catch (_) {}
    if (window.MabiScale) state.scaleKeyCache = { source, key: cacheKey, value };
    return value;
  }
  function getSourceKey() {
    const [tonic, mode] = String(state.options.scale.key).split(":");
    return mode ? { tonic: Number(tonic), mode } : (getDetectedKey() || { tonic: 0, mode: "major" });
  }
  function getScalePlan(pending = false) {
    const option = state.options.scale;
    if (!option?.id || !window.MabiScale) return null;
    const skip = getScaleSkipMask(pending);
    return { id: option.id, ...getSourceKey(), parts: option.channels.map((on, index) => on && !skip[index]) };
  }
  function applyScalePlan(input, plan, extra = {}) {
    const mapPitch = plan && window.MabiScale?.createMap(plan);
    if (!mapPitch || !window.MabiOptimizer?.mapPitchesMml || !plan.parts.some(Boolean)) return { mml: input, collapsedMml: input, changedNotes: 0 };
    return window.MabiOptimizer.mapPitchesMml(input, { partCount: partSlots(), parts: plan.parts, mapPitch, ...extra });
  }
  // 롤의 "빠진 노트"가 원본 노트를 같은 규칙으로 옮겨 보고 짝을 찾을 때 쓴다.
  window.MobibardPlayerScale = () => {
    const plan = getScalePlan();
    return plan ? { map: window.MabiScale.createMap(plan), parts: plan.parts, key: JSON.stringify(plan) } : null;
  };

  // 켜 둔 주법만 공용 applyTechniquesMml의 techniques 모양으로 바꾼다. 드럼이 든 채널은 늘 뺀다. 켠 것이 없으면 null.
  function getTechniquePlan(pending = false) {
    const option = state.options.technique;
    if (!option || !window.MabiOptimizer?.applyTechniquesMml) return null;
    const skip = getScaleSkipMask(pending);
    const used = TECHNIQUES.map(([name]) => [name, { mode: option[name].mode, parts: option[name].channels.map((on, index) => on && !skip[index] && index < partSlots()) }])
      .filter(([, item]) => item.mode && item.parts.some(Boolean));
    return used.length ? Object.fromEntries(used) : null;
  }
  function applyTechniquePlan(input, plan) {
    if (!plan) return { mml: input };
    return window.MabiOptimizer.applyTechniquesMml(input, { partCount: partSlots(), techniques: plan });
  }
  // 롤의 "빠진 노트"가 굴려 쳐서 늦어진 음도 원본 음과 짝지을 수 있게 한다.
  window.MobibardPlayerStrumParts = () => getTechniquePlan()?.strum?.parts || null;

  function transformPreviewSource(sourceMml, channelOptions, dynamicsOption, { technique = true } = {}) {
    const optimizer = window.MabiOptimizer;
    let out = String(sourceMml || "");
    if (!optimizer || !out) return out;
    out = applyTrimStage(out, optimizer);
    out = applyScalePlan(out, getScalePlan(Boolean(state.instrumentDirty))).mml;
    const channels = cloneChannelOptions(channelOptions);
    if (window.MabiUtils?.isMabinogiMmlRule?.() && optimizer.applySlurRulesMml) out = optimizer.applySlurRulesMml(out, { partCount: partSlots(), maxSeconds: channels.map(channel => channel.slurWindow) }).mml;
    const dynamics = cloneDynamicsOption(dynamicsOption);

    // 볼륨 생성: 장르는 공통, 강약은 채널별. 강약이 같은 채널끼리 묶어 한 번씩 적용한다(채널은 서로 독립).
    if (dynamics.genre && optimizer.generateDynamicsMml) {
      for (const [strength, targets] of dynamicsStrengthGroups(channels)) {
        out = resultMml(optimizer.generateDynamicsMml(out, {
          partCount: partSlots(),
          genre: dynamics.genre,
          strength,
          targetPartIndexes: targets,
          overwriteExisting: true
        }), out);
      }
    }

    const previewRestModes = channels.map(channel => String(channel.restMode || "keep"));
    if (optimizer.trimShortRestsMml && previewRestModes.some(mode => mode !== "keep")) {
      out = resultMml(optimizer.trimShortRestsMml(out, {
        partCount: partSlots(),
        partModes: previewRestModes
      }), out);
    }
    const previewFixedVolumes = channels.map(channel => channel.volumeFixed == null ? null : Number(channel.volumeFixed));
    if (optimizer.setVolumesMml && previewFixedVolumes.some(volume => volume != null)) {
      out = resultMml(optimizer.setVolumesMml(out, {
        partCount: partSlots(),
        partVolumes: previewFixedVolumes
      }), out);
    }
    const previewVolumeDeltas = channels.map(channel => channel.volumeFixed == null ? (Number(channel.volumeDelta) || 0) : 0);
    if (optimizer.adjustVolumesMml && previewVolumeDeltas.some(delta => delta !== 0)) {
      out = resultMml(optimizer.adjustVolumesMml(out, {
        partCount: partSlots(),
        partDeltas: previewVolumeDeltas,
        raiseZeroMinOne: true
      }), out);
    }
    const previewOctaveDeltas = channels.map(channel => Number(channel.octaveDelta) || 0);
    if (optimizer.transposeOctavesMml && previewOctaveDeltas.some(octaves => octaves !== 0)) {
      out = resultMml(optimizer.transposeOctavesMml(out, {
        partCount: partSlots(),
        partOctaves: previewOctaveDeltas
      }), out);
    }
    if (technique) out = applyTechniquePlan(out, getTechniquePlan(Boolean(state.instrumentDirty))).mml;

    if (state.options.drumSimplify && window.MabiUtils?.simplifyDrumMml) out = window.MabiUtils.simplifyDrumMml(out, getDrumSimplifyMask()).mml;
    const leadingBeats = Math.max(0, Math.round((Number(state.options.leading.beats) || 0) * 2) / 2);
    if (leadingBeats > 0 && optimizer.addLeadingSilenceMml) {
      out = resultMml(optimizer.addLeadingSilenceMml(out, leadingSilenceOptions(leadingBeats)), out);
    }
    if (state.options.tempo.simplify && optimizer.simplifyTemposMml) {
      out = resultMml(optimizer.simplifyTemposMml(out, {
        partCount: partSlots(),
        maxBpmDeltaExclusive: 5,
        preserveExtrema: true
      }), out);
    }
    if (state.options.volumeSimplify && optimizer.simplifyVolumesMml) {
      out = resultMml(optimizer.simplifyVolumesMml(out, { partCount: partSlots(), maxDelta: 1, parts: state.options.volumeSimplifyChannels }), out);
    }
    if (Number(state.options.tempo.scale) !== 100) out = scaleTempoCommands(out, state.options.tempo.scale);
    const fadeInSeconds = normalizeFadeSeconds(state.options.fade?.inSeconds);
    const fadeOutSeconds = normalizeFadeSeconds(state.options.fade?.outSeconds);
    if ((fadeInSeconds > 0 || fadeOutSeconds > 0) && optimizer.applyFadeMml) {
      out = resultMml(optimizer.applyFadeMml(out, { partCount: partSlots(), fadeInSeconds, fadeOutSeconds }), out);
    }
    return applyTempoOverridesToMml(out, state.tempoOverrides);
  }

  function clearPendingPlaybackPreview() {
    try {
      window.dispatchEvent(new CustomEvent("mobibard:preview-source", { detail: { active: false } }));
    } catch (_) {}
  }

  async function preparePendingPlaybackPreview() {
    const hasPending = Boolean(state.instrumentDirty || state.channelOptionsDirty);
    if (!hasPending) {
      clearPendingPlaybackPreview();
      return true;
    }
    try {
      let source = String(state.sourceMml || "");
      if (state.instrumentDirty && window.MobibardMidiEditor?.buildPendingPreviewMml) {
        const pendingMidiMml = await window.MobibardMidiEditor.buildPendingPreviewMml();
        if (pendingMidiMml) source = String(pendingMidiMml);
      }
      if (!source) return false;
      const channelState = state.channelOptionsDirty
        ? ensureChannelDraft()
        : { channels: state.options.channels, dynamics: state.options.dynamics };
      const previewMml = transformPreviewSource(source, channelState.channels, channelState.dynamics);
      try {
        window.dispatchEvent(new CustomEvent("mobibard:preview-source", {
          detail: { active: true, mml: previewMml, label: t("previewPending") }
        }));
      } catch (_) {}
      showToast(t("previewPending"), "info");
      return true;
    } catch (error) {
      showToast(error?.message || String(error), "error");
      return false;
    }
  }

  let pendingExportDialogOpen = false;

  async function confirmPendingExport(action = "copy") {
    if (!state.instrumentDirty && !state.channelOptionsDirty) return true;
    if (pendingExportDialogOpen) return false;

    const isSave = action === "save";
    const message = t(isSave ? "pendingExportSave" : "pendingExportCopy");
    const confirmUi = window.MobibardInlineUi?.confirm;
    pendingExportDialogOpen = true;
    try {
      if (typeof confirmUi !== "function") return window.confirm(message);
      return await confirmUi(message, {
        title: t("pendingExportTitle"),
        confirmText: t(isSave ? "pendingExportSaveConfirm" : "pendingExportCopyConfirm"),
        cancelText: t("pendingExportBack"),
        modal: true
      });
    } finally {
      pendingExportDialogOpen = false;
    }
  }

  window.MobibardBeforePlay = preparePendingPlaybackPreview;
  window.MobibardBeforeExport = confirmPendingExport;

  function applyFromSource({ force = false } = {}) {
    if (!state.sourceMml) {
      // Safety net for the built-in/default text: if something delayed source
      // initialization, never leave a visible MML string disconnected from the
      // transformation pipeline. This makes every channel/global option usable
      // even before the user loads a file.
      const visibleMml = String($("mainMml")?.value || "").trim();
      if (visibleMml) {
        state.sourceMml = visibleMml;
        if (!state.originalMml) state.originalMml = visibleMml;
        if (!state.sourceMeta?.name) {
          state.sourceMeta = { name: "Sample MML", sourceType: "mml", sourceLabel: "MML" };
        }
        state.sourceVersion += 1;
        state.lastApplySignature = "";
        state.metricsCache = { sourceVersion: -1, restInput: "", rest: new Map(), volumeSource: "", volume: [], noteStatsSource: "", noteStats: [], tempoInput: "", tempoResult: null };
        resetPipelineCache();
      } else {
        scheduleCopyRowsRender();
        scheduleOptionMetricsUpdate();
        return;
      }
    }
    const optimizer = window.MabiOptimizer;
    if (!optimizer) return;
    const signature = getApplySignature();
    if (!force && signature === state.lastApplySignature) return;

    const startedAt = performance.now();
    const transformCalls = { dynamics: 0, rest: 0, volumeFixed: 0, volume: 0, octave: 0, drumSimplify: 0, leading: 0, tempoClean: 0, volumeSimplify: 0, tempoScale: 0, fade: 0, tempoOverride: 0 };
    const diagnostics = { cacheHits: 0, stageDurations: {} };
    let out = String(state.sourceMml);
    let previousKey = `source:${state.sourceVersion}`;
    let stageIndex = 0;
    try {
      // 자르기는 원본에 가장 먼저 적용한다(시작 공백·페이드는 잘린 결과 기준).
      let stage = pipelineStage(stageIndex++, previousKey, "trim", normalizeTrimOption(state.options.trim), out, input => applyTrimStage(input, optimizer), diagnostics);
      out = stage.output;
      previousKey = stage.key;
      // 음계 바꾸기: 음높이가 달라지면 이어지는 슬러도 달라지므로 슬러 규칙보다 먼저 한다.
      const scalePlan = getScalePlan();
      stage = pipelineStage(stageIndex++, previousKey, "scale", scalePlan, out, input => {
        if (!scalePlan) return input;
        const result = applyScalePlan(input, scalePlan);
        state.scaleChangedNotes = result.changedNotes;
        return result.mml;
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;
      if (!scalePlan) state.scaleChangedNotes = 0;
      syncScaleControls();
      // 슬러 규칙(마비노기 규칙일 때만): 원본의 &가 슬러 창이나 최대 지속(3초 · 50%) 때문에 실제로 이어지지 않는 자리는 새로 울리게 고쳐 보여 주고 재생한다.
      //   채널별 슬러 탐색 시간(0.5~3초)을 묶음 길이 한도로 쓴다.
      const slurRuleOn = Boolean(window.MabiUtils?.isMabinogiMmlRule?.());
      const slurWindows = getAppliedSlurWindows();
      stage = pipelineStage(stageIndex++, previousKey, "slurRule", slurRuleOn ? slurWindows : false, out, input => (slurRuleOn && optimizer.applySlurRulesMml ? optimizer.applySlurRulesMml(input, { partCount: partSlots(), maxSeconds: slurWindows }).mml : input), diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const dynamics = state.options.dynamics;
      const dynamicsStrengths = state.options.channels.map(channel => normalizeDynamicsStrength(channel.dynamicsStrength));
      stage = pipelineStage(stageIndex++, previousKey, "dynamics", {
        genre: dynamics.genre,
        strengths: dynamicsStrengths
      }, out, input => {
        if (!dynamics.genre || !optimizer.generateDynamicsMml) return input;
        let next = input;
        for (const [strength, targets] of dynamicsStrengthGroups(state.options.channels)) {
          transformCalls.dynamics += 1;
          next = resultMml(optimizer.generateDynamicsMml(next, {
            partCount: partSlots(),
            genre: dynamics.genre,
            strength,
            targetPartIndexes: targets,
            overwriteExisting: true
          }), next);
        }
        return next;
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const restMetricInput = String(out || "");
      if (state.metricsCache.restInput !== restMetricInput) {
        state.metricsCache.restInput = restMetricInput;
        state.metricsCache.rest = new Map();
      }
      const restModes = state.options.channels.map(channel => String(channel.restMode || "keep"));
      stage = pipelineStage(stageIndex++, previousKey, "rest", restModes, out, input => {
        if (!optimizer.trimShortRestsMml || !restModes.some(mode => mode !== "keep")) return input;
        transformCalls.rest += 1;
        return resultMml(optimizer.trimShortRestsMml(input, {
          partCount: partSlots(),
          partModes: restModes
        }), input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      state.volumeStageInput = out;   // 볼륨 조절 전 MML(볼륨 분포 미리보기용)
      const fixedVolumes = state.options.channels.map(channel => channel.volumeFixed == null ? null : Number(channel.volumeFixed));
      stage = pipelineStage(stageIndex++, previousKey, "volumeFixed", fixedVolumes, out, input => {
        if (!optimizer.setVolumesMml || !fixedVolumes.some(volume => volume != null)) return input;
        transformCalls.volumeFixed += 1;
        return resultMml(optimizer.setVolumesMml(input, {
          partCount: partSlots(),
          partVolumes: fixedVolumes
        }), input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const volumeDeltas = state.options.channels.map(channel => channel.volumeFixed == null ? (Number(channel.volumeDelta) || 0) : 0);
      stage = pipelineStage(stageIndex++, previousKey, "volume", volumeDeltas, out, input => {
        if (!optimizer.adjustVolumesMml || !volumeDeltas.some(delta => delta !== 0)) return input;
        transformCalls.volume += 1;
        return resultMml(optimizer.adjustVolumesMml(input, {
          partCount: partSlots(),
          partDeltas: volumeDeltas,
          raiseZeroMinOne: true
        }), input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const octaveDeltas = state.options.channels.map(channel => Number(channel.octaveDelta) || 0);
      stage = pipelineStage(stageIndex++, previousKey, "octave", octaveDeltas, out, input => {
        if (!optimizer.transposeOctavesMml || !octaveDeltas.some(octaves => octaves !== 0)) return input;
        transformCalls.octave += 1;
        return resultMml(optimizer.transposeOctavesMml(input, {
          partCount: partSlots(),
          partOctaves: octaveDeltas
        }), input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      // 주법: 메아리는 볼륨을, 굴려 치기는 음높이 순서를 보고 정하므로 볼륨 · 옥타브 단계 뒤에 한다.
      const techniquePlan = getTechniquePlan();
      if (!techniquePlan) state.techniqueResult = null;
      stage = pipelineStage(stageIndex++, previousKey, "technique", techniquePlan, out, input => {
        if (!techniquePlan) return input;
        const result = applyTechniquePlan(input, techniquePlan);
        state.techniqueResult = { strum: result.strummed, echo: result.echoes, restrike: result.restruck, addedChars: result.addedChars };
        return result.mml;
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;
      syncTechniqueControls();

      // 드럼 간소화: 드럼 채널(MIDI 드럼, 마비노기 북 · 심벌즈)의 옥타브 코드를 지우고 첫 음 앞에 o2만 둔다(공용 MabiUtils).
      const drumMask = state.options.drumSimplify ? getDrumSimplifyMask() : [false, false, false, false, false, false];
      const drumResult = drumMask.some(Boolean) && window.MabiUtils?.simplifyDrumMml ? window.MabiUtils.simplifyDrumMml(out, drumMask) : null;
      state.drumSimplifyCount = Math.max(0, Number(drumResult?.removed) || 0);
      updateDrumSimplifyButton();
      stage = pipelineStage(stageIndex++, previousKey, "drumSimplify", drumMask, out, input => {
        if (!drumResult) return input;
        transformCalls.drumSimplify += 1;
        return drumResult.mml;
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const leadingBeats = Math.max(0, Math.round((Number(state.options.leading.beats) || 0) * 2) / 2);
      const leadingOptions = leadingSilenceOptions(leadingBeats);
      stage = pipelineStage(stageIndex++, previousKey, "leading", [leadingBeats, leadingOptions.trimBeats ?? null], out, input => {
        if (leadingBeats <= 0 || !optimizer.addLeadingSilenceMml) return input;
        transformCalls.leading += 1;
        return resultMml(optimizer.addLeadingSilenceMml(input, leadingOptions), input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const cleanupAnalysis = getTempoCleanupAnalysis(out);
      state.tempoCleanCount = Math.max(0, Number(cleanupAnalysis?.removedCount) || 0);
      updateTempoCleanButton();
      stage = pipelineStage(stageIndex++, previousKey, "tempoClean", state.options.tempo.simplify, out, input => {
        if (!state.options.tempo.simplify) return input;
        transformCalls.tempoClean += 1;
        return resultMml(cleanupAnalysis, input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const volSimpAnalysis = getVolumeSimplifyAnalysis(out);
      state.volumeSimplifyCount = Math.max(0, Number(volSimpAnalysis?.removedChanges) || 0);
      state.volumeSimplifyByPart = getVolumeSimplifyAnalysis(out, null)?.removedByPart || [];
      updateTempoCleanButton();
      stage = pipelineStage(stageIndex++, previousKey, "volumeSimplify", state.options.volumeSimplify, out, input => {
        if (!state.options.volumeSimplify) return input;
        transformCalls.volumeSimplify += 1;
        return resultMml(volSimpAnalysis, input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      stage = pipelineStage(stageIndex++, previousKey, "tempoScale", state.options.tempo.scale, out, input => {
        if (Number(state.options.tempo.scale) === 100) return input;
        transformCalls.tempoScale += 1;
        return scaleTempoCommands(input, state.options.tempo.scale);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      const fadeInSeconds = normalizeFadeSeconds(state.options.fade?.inSeconds);
      const fadeOutSeconds = normalizeFadeSeconds(state.options.fade?.outSeconds);
      stage = pipelineStage(stageIndex++, previousKey, "fade", { fadeInSeconds, fadeOutSeconds }, out, input => {
        if ((fadeInSeconds <= 0 && fadeOutSeconds <= 0) || !optimizer.applyFadeMml) return input;
        transformCalls.fade += 1;
        return resultMml(optimizer.applyFadeMml(input, { partCount: partSlots(), fadeInSeconds, fadeOutSeconds }), input);
      }, diagnostics);
      out = stage.output;
      previousKey = stage.key;

      stage = pipelineStage(stageIndex++, previousKey, "tempoOverride", state.tempoOverrides, out, input => {
        if (!state.tempoOverrides.length) return input;
        transformCalls.tempoOverride += 1;
        return applyTempoOverridesToMml(input, state.tempoOverrides);
      }, diagnostics);
      out = stage.output;

      state.lastApplySignature = signature;
      const changed = writeResultMml(out);
      try {
        window.dispatchEvent(new CustomEvent("mobibard:options-applied", {
          detail: {
            durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
            sourceVersion: state.sourceVersion,
            changed,
            transformCalls,
            cacheHits: diagnostics.cacheHits,
            stageDurations: diagnostics.stageDurations
          }
        }));
      } catch (_) {}
    } catch (error) {
      showToast(error?.message || String(error), "error");
    }
  }

  function normalizeMainToParts(text) {
    let source = String(text || "").trim();
    const match = source.match(/^\s*MML\s*@([\s\S]*?)\s*;?\s*$/i);
    if (match) source = match[1];
    const parts = source.split(",").slice(0, partSlots()).map(item => String(item || "").trim());
    while (parts.length < partSlots()) parts.push("");
    return parts;
  }

  function normalizeMainToPartsAll(text) {
    let source = String(text || "").trim();
    const match = source.match(/^\s*MML\s*@([\s\S]*?)\s*;?\s*$/i);
    if (match) source = match[1];
    return source.split(",").slice(0, PART_SLOT_MAX).map(item => String(item || "").trim());
  }

  // 병렬 악보: 12채널 MML에서 악보 하나(0 = A: 채널 1~6, 1 = B: 채널 7~12)를 꺼낸다.
  // 악보 B 첫 채널에 템포가 없으면 공용 엔진으로 다시 써서 템포를 넣는다(게임에서 따로 연주되므로).
  function scoreMmlFromSlots(mml, scoreIndex) {
    let parts = normalizeMainToPartsAll(mml);
    while (parts.length < PART_SLOT_MAX) parts.push("");
    const head = scoreIndex * 6;
    const hasTempo = text => /t\s*\d/i.test(String(text || "").replace(/[^a-z0-9\s]/gi, " "));
    if (scoreIndex > 0 && parts.slice(head, head + 6).some(Boolean) && !hasTempo(parts[head]) && parts.some(hasTempo)) {
      try {
        const rendered = window.MabiOptimizer?.addLeadingSilenceMml?.(`MML@${parts.join(",")};`, { partCount: PART_SLOT_MAX, beats: 0, keepLeading: true });
        if (rendered?.mml) {
          parts = normalizeMainToPartsAll(rendered.mml);
          while (parts.length < PART_SLOT_MAX) parts.push("");
        }
      } catch (_) {}
    }
    const list = parts.slice(head, head + 6);
    while (list.length > 1 && !list[list.length - 1]) list.pop();
    return `MML@${list.join(",")};`;
  }
  window.MobibardScoreMml = (mml, scoreIndex) => scoreMmlFromSlots(mml, scoreIndex);

  // 복사 줄의 채널별 글자 수: 채널 이름 없이 숫자만, 각 채널 색으로. 병렬 악보면 A · B 두 줄.
  function partCountsLine(parts, offset, prefix = "") {
    const line = el("span", "wb19-part-counts");
    if (prefix) line.append(el("span", "wb19-part-counts-prefix", { text: `${prefix} : ` }));
    let any = false;
    for (let index = offset; index < offset + 6; index += 1) {
      const part = String(parts[index] || "");
      if (!part) continue;
      if (any) line.append(el("span", "wb19-part-counts-sep", { text: " · " }));
      const count = el("span", "wb19-part-count", { text: part.length.toLocaleString(), title: channelLabel(index) });
      count.style.color = `var(--part${index})`;
      line.append(count);
      any = true;
    }
    if (!any) line.append(el("span", "wb19-part-count", { text: "0" }));
    return line;
  }

  function copyDetailNode(parts, parallel) {
    const detail = el("span", `copy-detail wb19-copy-detail${parallel ? " is-parallel" : ""}`);
    if (parallel) detail.append(partCountsLine(parts, 0, "A"), partCountsLine(parts, 6, "B"));
    else detail.append(partCountsLine(parts, 0));
    return detail;
  }

  function scoreCopyButton(letter, getMml, disabled = false) {
    const button = el("button", "copy-button wb4-copy-button wb19-score-copy-button", { type: "button", text: t("copyScore", [letter]) });
    button.disabled = Boolean(disabled);
    button.addEventListener("click", async () => {
      if (await confirmPendingExport("copy")) void copyText(getMml());
    });
    return button;
  }

  function partDetail(parts) {
    return parts.map((part, index) => ({ part, index })).filter(item => item.part).map(item => `${channelLabel(item.index)} ${item.part.length.toLocaleString()}`).join(" · ") || "0";
  }

  function showToast(message, tone = "success", duration = 1500) {
    let toast = state.ui.toast;
    if (!toast) {
      toast = el("div", "wb9-toast", { role: "status", "aria-live": "polite", hidden: true });
      state.ui.toast = toast;
      document.body.append(toast);
    }
    clearTimeout(state.toastTimer);
    window.clearTimeout(state.toastHideTimer);
    toast.textContent = String(message || "");
    toast.dataset.tone = tone;
    toast.hidden = false;
    // showModal() 팝업은 z-index보다 위(top layer)에 그려지므로, 토스트도 매번 top layer 맨 위로 다시 올린다.
    if (toast.showPopover) {
      toast.popover = "manual";
      if (toast.matches(":popover-open")) toast.hidePopover();
      toast.showPopover();
    }
    toast.classList.remove("is-visible");
    requestAnimationFrame(() => toast.classList.add("is-visible"));
    state.toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
      state.toastHideTimer = window.setTimeout(() => {
        toast.hidden = true;
        if (toast.matches("[popover]:popover-open")) toast.hidePopover();
      }, 180);
    }, duration);
  }

  // Default SoundFont is fetched on first playback (plugins/formats/soundbank/soundbank.js); tell the user.
  window.addEventListener("mobibard:default-soundbank", (event) => {
    const stateName = event.detail?.state;
    if (stateName === "downloading") showToast(localeText("soundbank.download_start"), "info", 20000);
    else if (stateName === "ready") showToast(localeText("soundbank.download_ready"), "success", 2200);
    else if (stateName === "error") showToast(localeText("soundbank.download_failed"), "error", 4000);
  });

  function setUnavailableReason(node, unavailable, reasonKey = "") {
    if (!node) return;
    const locked = Boolean(unavailable);
    node.classList.toggle("is-reason-disabled", locked);
    if (locked) {
      node.dataset.disabledReason = String(reasonKey || "");
      node.setAttribute("aria-disabled", "true");
      const message = reasonKey ? t(reasonKey) : "";
      if (message) {
        node.title = message;
        node.dataset.disabledReasonTitle = "1";
      }
    } else {
      delete node.dataset.disabledReason;
      node.classList.remove("is-reason-disabled");
      if (node.getAttribute("aria-disabled") === "true") node.removeAttribute("aria-disabled");
      if (node.dataset.disabledReasonTitle === "1") node.removeAttribute("title");
      delete node.dataset.disabledReasonTitle;
    }
  }

  function refreshUnavailableReasonTitles() {
    document.querySelectorAll("[data-disabled-reason]").forEach(node => {
      const key = String(node.dataset.disabledReason || "");
      if (!key) return;
      const message = t(key);
      if (message) {
        node.title = message;
        node.dataset.disabledReasonTitle = "1";
      }
    });
    document.querySelectorAll(".wb9-target-disabled-hint").forEach(node => {
      node.textContent = t("genreSelectFirstShort");
    });
  }

  function installUnavailableReasonGuard() {
    if (state.ui.unavailableReasonGuardInstalled) return;
    state.ui.unavailableReasonGuardInstalled = true;
    const reasonNode = target => target?.closest?.('[data-disabled-reason][aria-disabled="true"]') || null;
    const notify = node => {
      const key = String(node?.dataset?.disabledReason || "");
      if (key) showToast(t(key), "info");
    };
    document.addEventListener("pointerdown", event => {
      const node = reasonNode(event.target);
      if (!node) return;
      event.preventDefault();
      event.stopPropagation();
      notify(node);
    }, true);
    document.addEventListener("click", event => {
      const node = reasonNode(event.target);
      if (!node) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    document.addEventListener("keydown", event => {
      const node = reasonNode(event.target);
      if (!node) return;
      if (["Tab", "Shift", "Control", "Alt", "Meta", "Escape"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      notify(node);
    }, true);
  }

  function trackScoreCopy() {
    const event = { name: "score_copy", params: { page: "player", copy_scope: "split" } };
    try {
      const analytics = window.MobibardAnalytics;
      if (analytics && typeof analytics.logEvent === "function") {
        analytics.logEvent(event.name, event.params);
      } else {
        const queueKey = "__MOBIBARD_ANALYTICS_QUEUE__";
        const queue = Array.isArray(window[queueKey]) ? window[queueKey] : (window[queueKey] = []);
        queue.push(event);
        if (queue.length > 100) queue.splice(0, queue.length - 100);
      }
    } catch (_) {}
  }

  async function copyText(text) {
    const value = String(text || "").trim();
    if (!value) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch (_) {
      const textarea = el("textarea");
      textarea.value = value;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.append(textarea);
      textarea.select();
      try { copied = document.execCommand("copy") === true; } catch (_) { copied = false; }
      textarea.remove();
    }
    if (!copied) return;
    trackScoreCopy();
    showToast(t("copyToast"));
  }

  function invalidateCopySplitPlan() {
    state.copySplitCache = { mml: "", maxChars: 0, searchPercent: 0, pages: null };
    state.copySplitPlan = { sourceVersion: -1, maxChars: 0, searchPercent: 0, geometrySignature: "", pages: null };
    state.scoreSplitMarkerCache = { mml: "", maxChars: 0, searchPercent: 0, markers: [] };
    state.scoreSplitMarkerRevision = (Number(state.scoreSplitMarkerRevision) || 0) + 1;
  }

  function copySplitGeometrySignature() {
    // Cached timing boundaries are only reusable while the musical geometry is
    // unchanged. Rest trimming can extend notes across former silences, leading
    // silence shifts every event. Volume/octave/dynamics/fade changes keep the same timing geometry and
    // may safely reuse the expensive boundary search.
    return JSON.stringify({
      restModes: state.options.channels.map(channel => String(channel.restMode || "keep")),
      leadingBeats: Math.max(0, Math.round((Number(state.options.leading?.beats) || 0) * 2) / 2)
    });
  }

  // 최종 복사용 MML: 소리가 없는 V0 음을 쉼표로 바꾼다. 읽을 수 없는 MML(편집 중)은 그대로 돌려준다.
  function withoutSilentNotes(mml) {
    try { return window.MabiOptimizer?.removeSilentNotesMml?.(mml, { partCount: partSlots() }).mml ?? mml; } catch (_) { return mml; }
  }

  function splitPagesForCopy(mml) {
    const maxChars = Math.max(200, Math.min(5000, Math.round(Number(state.options.split.maxChars) || 2400)));
    const searchPercent = [50, 60, 70, 80, 90].includes(Number(state.options.split.searchPercent)) ? Number(state.options.split.searchPercent) : 50;
    state.options.split.maxChars = maxChars;
    state.options.split.searchPercent = searchPercent;

    const input = String(mml || "");
    const cached = state.copySplitCache;
    if (cached?.mml === input && cached.maxChars === maxChars && cached.searchPercent === searchPercent && Array.isArray(cached.pages)) {
      return cached.pages;
    }

    // 복사하는 결과에는 소리가 없는 V0 음을 넣지 않는다(편집 중인 MML에는 그대로 남는다).
    const exportInput = withoutSilentNotes(input);
    const sourceParts = normalizeMainToParts(exportInput);
    const sourceLengths = sourceParts.map(part => String(part || "").length);
    if (sourceLengths.every(length => length <= maxChars)) {
      const pages = [{ index: 1, mml: exportInput, parts: sourceParts, lengths: sourceLengths, maxPartLength: Math.max(0, ...sourceLengths) }];
      state.copySplitCache = { mml: input, maxChars, searchPercent, pages };
      return pages;
    }

    if (!window.MabiOptimizer?.splitMmlPages) {
      const pages = [{ index: 1, mml: exportInput, parts: sourceParts }];
      state.copySplitCache = { mml: input, maxChars, searchPercent, pages };
      return pages;
    }

    const geometrySignature = copySplitGeometrySignature();
    const plan = state.copySplitPlan;
    const canReusePlan = plan?.sourceVersion === state.sourceVersion
      && plan.maxChars === maxChars
      && plan.searchPercent === searchPercent
      && plan.geometrySignature === geometrySignature
      && Array.isArray(plan.pages)
      && plan.pages.length;
    const result = window.MabiOptimizer.splitMmlPages(input, {
      partCount: partSlots(),
      maxChars,
      dropSilent: true,
      searchEndPercent: searchPercent,
      maxCommonSilenceBeats: 2,
      preferredPages: canReusePlan ? plan.pages : undefined
    });
    const pages = Array.isArray(result?.pages) && result.pages.length ? result.pages : [{ index: 1, mml: exportInput, parts: sourceParts }];
    state.copySplitCache = { mml: input, maxChars, searchPercent, pages };
    state.copySplitPlan = {
      sourceVersion: state.sourceVersion,
      maxChars,
      searchPercent,
      geometrySignature,
      pages: pages.map(page => ({ start: page.start, end: page.end, nextStart: page.nextStart }))
        .filter(page => Number.isFinite(page.start) && Number.isFinite(page.end) && Number.isFinite(page.nextStart))
    };
    return pages;
  }

  const SCORE_SPLIT_UNITS_PER_BEAT = 256;

  function getScoreSplitMarkers() {
    const mml = String($("mainMml")?.value || "");
    const maxChars = Math.max(200, Math.min(5000, Math.round(Number(state.options.split.maxChars) || 2400)));
    const searchPercent = [50, 60, 70, 80, 90].includes(Number(state.options.split.searchPercent))
      ? Number(state.options.split.searchPercent)
      : 50;
    const cached = state.scoreSplitMarkerCache;
    if (cached?.mml === mml && cached.maxChars === maxChars && cached.searchPercent === searchPercent && Array.isArray(cached.markers)) {
      return cached.markers;
    }

    let pages = [];
    try { pages = splitPagesForCopy(mml); } catch (_) { pages = []; }
    if (!Array.isArray(pages) || pages.length <= 1) {
      state.scoreSplitMarkerCache = { mml, maxChars, searchPercent, markers: [] };
      return [];
    }

    const sourceParts = normalizeMainToParts(mml);
    let detailedParts = [];
    try { detailedParts = window.MabiMml?.splitMmlPartsDetailed?.(mml)?.slice(0, partSlots()) || []; } catch (_) { detailedParts = []; }
    while (detailedParts.length < partSlots()) {
      const index = detailedParts.length;
      detailedParts.push({ text: sourceParts[index] || "", sourceStart: 0, sourceEnd: 0 });
    }

    const markers = [];
    for (let index = 0; index < pages.length - 1; index++) {
      const page = pages[index] || {};
      const units = Number(page.end);
      if (!Number.isFinite(units) || units < 0) continue;
      const beat = units / SCORE_SPLIT_UNITS_PER_BEAT;
      const sourcePositions = Array.from({ length: partSlots() }, (_, partIndex) => {
        const textLength = String(sourceParts[partIndex] || "").length;
        const direct = Number(page?.sourcePositions?.[partIndex]);
        if (Number.isFinite(direct) && direct >= 0) return Math.max(0, Math.min(textLength, Math.round(direct)));
        return textLength;
      });
      const mainPositions = sourcePositions.map((position, partIndex) => {
        const offset = Math.max(0, Number(detailedParts[partIndex]?.sourceStart) || 0);
        return Math.max(0, Math.min(mml.length, offset + position));
      });
      const directTime = Number(page.endSeconds);
      const time = Number.isFinite(directTime) ? Math.max(0, directTime) : Math.max(0, beat * 0.5);
      markers.push({ id: index + 1, label: `S${index + 1}`, units, beat, time, partPositions: sourcePositions, mainPositions });
    }

    state.scoreSplitMarkerCache = { mml, maxChars, searchPercent, markers };
    return markers;
  }

  function getCodeScoreSplitMarkers(partIndex = null) {
    const markers = getScoreSplitMarkers();
    if (!markers.length) return [];
    const mml = String($("mainMml")?.value || "");
    const sourceParts = normalizeMainToParts(mml);
    if (Number.isInteger(partIndex) && partIndex >= 0 && partIndex < partSlots()) {
      const partText = String(sourceParts[partIndex] || "");
      if (!partText) return [];
      return markers.map(marker => ({
        ...marker,
        position: Math.max(0, Math.min(partText.length, Number(marker.partPositions?.[partIndex]) || 0)),
        partIndex
      }));
    }
    const out = [];
    for (const marker of markers) {
      for (let channel = 0; channel < Math.min(partSlots(), marker.mainPositions?.length || 0); channel++) {
        if (!String(sourceParts[channel] || "")) continue;
        out.push({
          ...marker,
          position: Math.max(0, Math.min(mml.length, Number(marker.mainPositions[channel]) || 0)),
          partIndex: channel
        });
      }
    }
    return out;
  }

  function refreshScoreSplitMarkerPresentation() {
    try { window.dispatchEvent(new CustomEvent("mobibard:score-split-markers-changed")); } catch (_) {}
  }

  function renderCopyItem(title, detail, button) {
    const row = el("div", "copy-item wb4-copy-item");
    const meta = el("div", "copy-meta");
    meta.append(el("strong", "copy-title", { text: title }), detail instanceof Node ? detail : el("span", "copy-detail", { text: detail }));
    const buttons = Array.isArray(button) ? button : [button];
    if (buttons.length > 1) {
      const group = el("div", "wb19-copy-pair");
      group.append(...buttons);
      row.append(meta, group);
    } else {
      row.append(meta, buttons[0]);
    }
    return row;
  }

  function createQuestionPanel({ title = "", message = "", defaultValue = "", mode = "prompt", multiline = false, confirmText = "", cancelText = "", host = null } = {}) {
    const panel = el("section", "wb4-inline-panel wb4-question-panel");
    const form = el("form", "dialog-card wb4-question-card");
    const titleNode = el("h3", "", { text: title || t(mode === "confirm" ? "confirm" : "promptValue") });
    const messageNode = el("p", "", { text: message });
    const uid = `wb-question-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    titleNode.id = `${uid}-title`;
    messageNode.id = `${uid}-message`;
    form.append(titleNode, messageNode);
    let input = null;
    if (mode === "prompt") {
      input = el(multiline ? "textarea" : "input", "wb4-question-input");
      if (!multiline) input.type = "text";
      input.value = String(defaultValue ?? "");
      form.append(input);
    }
    const actions = el("div", "dialog-actions");
    const cancel = el("button", "", { type: "button", text: cancelText || t("cancel") });
    const confirm = el("button", "primary", { type: "submit", text: confirmText || t("confirm") });
    actions.append(cancel, confirm);
    form.append(actions);
    panel.append(form);
    panel.setAttribute("role", mode === "confirm" ? "dialog" : "region");
    panel.setAttribute("aria-labelledby", titleNode.id);
    panel.setAttribute("aria-describedby", messageNode.id);
    (host || state.ui.sourceInlineHost || state.ui.copyInlineHost || state.ui.legacyHost)?.append(panel);
    panel.open = false;
    panel.showModal = () => { panel.open = true; panel.hidden = false; };
    panel.close = () => { panel.open = false; panel.hidden = true; panel.dispatchEvent(new Event("close")); };
    panel.hidden = true;
    return { panel, form, input, cancel, confirm };
  }


  window.MobibardInlineUi = {
    prompt(message, defaultValue = "", options = {}) {
      return new Promise(resolve => {
        const ui = createQuestionPanel({ title: options.title || "", message, defaultValue, mode: "prompt", multiline: Boolean(options.multiline) });
        let done = false;
        const finish = value => {
          if (done) return;
          done = true;
          ui.panel.close();
          ui.panel.remove();
          resolve(value);
        };
        ui.cancel.addEventListener("click", () => finish(null));
        ui.form.addEventListener("submit", event => {
          event.preventDefault();
          finish(ui.input?.value ?? "");
        });
        ui.panel.showModal();
        requestAnimationFrame(() => ui.input?.focus());
      });
    },
    confirm(message, options = {}) {
      return new Promise(resolve => {
        const modal = Boolean(options.modal);
        const ui = createQuestionPanel({
          title: options.title || t("confirm"),
          message,
          mode: "confirm",
          confirmText: options.confirmText || "",
          cancelText: options.cancelText || "",
          host: modal ? document.body : (options.host || null)
        });
        if (modal) {
          ui.panel.classList.add("wb13-modal-confirm");
          ui.panel.setAttribute("aria-modal", "true");
        }
        let done = false;
        const finish = value => {
          if (done) return;
          done = true;
          ui.panel.close();
          ui.panel.remove();
          resolve(Boolean(value));
        };
        ui.cancel.addEventListener("click", () => finish(false));
        ui.form.addEventListener("submit", event => {
          event.preventDefault();
          finish(true);
        });
        ui.panel.addEventListener("keydown", event => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          finish(false);
        });
        if (modal) {
          ui.panel.addEventListener("pointerdown", event => {
            if (event.target === ui.panel) finish(false);
          });
        }
        ui.panel.showModal();
        requestAnimationFrame(() => (modal ? ui.cancel : ui.confirm)?.focus());
      });
    }
  };

  /* PlayerUi v6: source preview, common overview, and task-oriented lower tabs. */
  

  function wb6t(key, values = []) {
    return localeText(`layout6.${key}`, values, key);
  }

  function wb6Text(key, className = "", tag = "span") {
    return el(tag, className, { "data-wb6-text": key, text: wb6t(key) });
  }

  function retranslateStaticAttributes(prevLang) {
    const catalogs = window.__MOBIBARD_LOCALES__ || {};
    const prev = catalogs[prevLang]?.strings;
    const next = catalogs[lang()]?.strings;
    if (!prev || !next || prevLang === lang()) return;
    const exact = new Map();
    const patterns = [];
    Object.keys(prev).forEach(key => {
      const from = prev[key];
      const to = next[key];
      if (typeof from !== "string" || typeof to !== "string" || !from || from === to) return;
      if (/\{\d+\}/.test(from)) {
        const slots = [];
        const source = from.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{(\d+)\}/g, (_, n) => { slots.push(Number(n)); return "(.+?)"; });
        patterns.push({ regex: new RegExp(`^${source}$`), slots, to });
      } else if (!exact.has(from)) exact.set(from, to);
    });
    const convert = value => {
      if (exact.has(value)) return exact.get(value);
      for (const item of patterns) {
        const m = item.regex.exec(value);
        if (!m) continue;
        let out = item.to;
        item.slots.forEach((slot, i) => { out = out.replaceAll(`{${slot}}`, exact.get(m[i + 1]) ?? m[i + 1]); });
        return out;
      }
      return null;
    };
    document.querySelectorAll(".wb9-toast").forEach(node => {
      const converted = convert(node.textContent || "");
      if (converted != null) node.textContent = converted;
    });
    document.querySelectorAll("[aria-label],[title],[placeholder]").forEach(node => {
      ["aria-label", "title", "placeholder"].forEach(attr => {
        const value = node.getAttribute(attr);
        if (!value) return;
        const converted = convert(value);
        if (converted != null) node.setAttribute(attr, converted);
      });
    });
  }

  function updateLocalText() {
    retranslateStaticAttributes(state.lastLang);
    state.lastLang = lang();
    document.querySelectorAll("[data-wb4-text]").forEach(node => {
      if (node.dataset.hasFile) return;
      node.textContent = t(node.dataset.wb4Text);
    });
    updateRevertButton();
    document.querySelectorAll(".wb6-channel-count-name").forEach((node, index) => { node.textContent = channelLabel(index); });
    document.querySelectorAll(".wb9-option-count").forEach(node => setCountBadge(node, node.dataset.count));
    // 채널별 양자화·간소화·슬러와 트랙 정보는 자체 문구를 쓰므로 공용 개수 표시 뒤에 다시 그린다.
    syncMidiQuantizeControl();
    syncVolumeSimplifyControls();
    syncSlurControls();
    syncScaleControls();
    syncTechniqueControls();
    updateTrackInfo();
    document.querySelectorAll(".wb13-octave-range").forEach(node => {
      if (!/^O\d/.test(node.textContent)) node.textContent = t("noNotes");
    });
    document.querySelectorAll("[data-wb4-aria]").forEach(node => node.setAttribute("aria-label", t(node.dataset.wb4Aria)));
    document.querySelectorAll("[data-wb6-text]").forEach(node => { node.textContent = wb6t(node.dataset.wb6Text); });
    document.querySelectorAll("[data-player-workflow-title]").forEach(node => { node.textContent = appText(node.dataset.playerWorkflowTitle, node.dataset.playerWorkflowTitle); });
    document.querySelectorAll("[data-player-workflow-description]").forEach(node => { node.textContent = appText(node.dataset.playerWorkflowDescription, node.dataset.playerWorkflowDescription); });
    document.querySelectorAll("[data-wb8-feature-key]").forEach(node => { node.textContent = t(node.dataset.wb8FeatureKey); });
    document.querySelectorAll("[data-wb8-channel-index]").forEach(node => {
      const index = Number(node.dataset.wb8ChannelIndex);
      node.textContent = index < 0 ? t("applyAll") : channelLabel(index);
    });
    document.querySelectorAll('.wb16-volume-mode-button').forEach(node => node.refreshText?.());
    if (state.ui.titleName) state.ui.titleName.textContent = appText("mml.generator_title", "MML 생성기");
    if (state.ui.fileName && !state.ui.fileName.dataset.hasFile) state.ui.fileName.textContent = t("noFile");
    state.ui.channelTabGroups?.forEach(group => group.forEach(button => {
      const index = Number(button.dataset.channelIndex);
      button.textContent = channelTabLabel(index);
    }));
    if (state.ui.codeHelpButton) state.ui.codeHelpButton.textContent = t("codeHelp");
    updateCodeModeHint();
    state.ui.sourceTextarea?.setAttribute("aria-label", t("codeViewSourceLabel"));
    if (state.ui.tutorialButton) state.ui.tutorialButton.textContent = appText("tutorial.open", "가이드");
    updateTutorialLocale();
    if ($("pasteBtn")) $("pasteBtn").textContent = t("pasteMml");
    const play = $("playToggleBtn");
    if (play) {
      const playing = play.classList.contains("danger");
      play.setAttribute("aria-label", wb6t(playing ? "stop" : "play"));
      play.title = wb6t(playing ? "stop" : "play");
    }
    const rewind = $("rewindBtn");
    if (rewind) {
      rewind.setAttribute("aria-label", wb6t("rewind"));
      rewind.title = wb6t("rewind");
    }
    const leftHead = $("midiRoleList")?.closest(".midi-left-panel")?.querySelector(".dialog-section-head strong");
    if (leftHead) {
      leftHead.removeAttribute("data-i18n");
      leftHead.textContent = wb6t("channelSettings");
    }
    const instrumentHead = $("midiInstrumentPanelTitle");
    if (instrumentHead) {
      instrumentHead.removeAttribute("data-i18n");
      instrumentHead.textContent = wb6t("instrumentSettings");
    }
    refreshPlayerUiText();
    syncMidiQuantizeControl();
    updateTempoCleanButton();
    // 소리 › 악기 맨 위 편집 옵션 버튼(드럼 · 연주 효과): 이름 · 상태 · 설명을 새 언어로
    updateDrumSimplifyButton();
    updateDrumReinterpretButton();
    updateMidiPerformanceButton();
    updateEffectButtons();
    syncParallelScoreUi();
    state.ui.leadingControl?.setSuffix?.(t("seconds"));
    scheduleOptionMetricsUpdate();
    syncVolumeModeControls();
    syncDynamicsFeatureControls();
    scheduleChannelCountsUpdate();
    scheduleCopyRowsRender();
  }


  function refreshPlayerUiText() {
    const supported = document.querySelector("[data-supported-files-button]");
    if (supported) supported.textContent = t("supported");
    if ($("midiLoadBtn")) $("midiLoadBtn").textContent = t("loadFile");
    if ($("googleDriveLoadBtn")) $("googleDriveLoadBtn").textContent = t("driveLoad");
    if ($("pasteBtn")) $("pasteBtn").textContent = t("pasteMml");

    document.querySelectorAll(".wb17-notch").forEach(node => node.relabel?.(restDefinitions()));
    const restKeys = { keep: "keep", "64": "rest64", "32": "rest32", "16": "rest16", "8": "rest8", "4": "rest4", all: "all" };
    document.querySelectorAll(".wb9-rest-buttons .wb4-segment").forEach(button => {
      const key = restKeys[String(button.dataset.value || "")];
      if (key) button.textContent = t(key);
    });

    const quantizeKeys = { "64": "quantize64", "32": "quantize32" };
    document.querySelectorAll(".wb7-quantize-segments .wb4-segment").forEach(button => {
      const key = quantizeKeys[String(button.dataset.value || "")];
      if (key) button.textContent = t(key);
    });

    const genreKeys = { "": "genreSelect", pop: "pop", jazz: "jazz", ballad: "ballad", bossa: "bossa", rock: "rock", funk: "funk", classical: "classical" };
    document.querySelectorAll(".wb9-genre-select").forEach(select => {
      [...select.options].forEach(option => {
        const key = genreKeys[String(option.value || "")];
        if (key) option.textContent = t(key);
      });
    });

    const strengthKeys = { light: "light", normal: "normal", strong: "strong" };
    document.querySelectorAll(".wb9-strength-select").forEach(select => {
      [...select.options].forEach(option => {
        const key = strengthKeys[String(option.value || "")];
        if (key) option.textContent = t(key);
      });
    });

    const shortLabels = channelShortLabels();
    document.querySelectorAll(".wb9-playback-channel[data-playback-channel-index]").forEach(button => {
      const index = Math.max(0, Math.min(PART_SLOT_MAX - 1, Number(button.dataset.playbackChannelIndex) || 0));
      button.textContent = shortLabels[index];
      button.title = channelLabel(index);
    });
    document.querySelectorAll(".wb19-playback-all").forEach(button => {
      button.textContent = localeText("ui.all", [], "All");
    });
    syncMuteControlLabel();
    document.querySelectorAll(".wb9-target-channel").forEach(button => {
      const index = [...button.parentElement.children].indexOf(button);
      const normalized = Math.max(0, Math.min(PART_SLOT_MAX - 1, index));
      button.textContent = shortLabels[normalized];
      button.title = button.getAttribute("aria-disabled") === "true" ? t("unavailableDynamics") : channelLabel(normalized);
    });
    refreshUnavailableReasonTitles();

    const mobibeat = $("rhythmGameBtn");
    const mobibeatLabel = mobibeat?.querySelector("span:last-child");
    if (mobibeatLabel) mobibeatLabel.textContent = t("mobibeat");
    if (mobibeat) {
      const mobibeatTitle = localeText("game.open_mobibeat", [], t("mobibeat"));
      mobibeat.title = mobibeatTitle;
      mobibeat.setAttribute("aria-label", mobibeatTitle);
    }
  }

  function syncOriginalPreviewSource() {
    const checkbox = state.ui.originalCheckbox;
    if (!checkbox) return;
    const available = Boolean(state.originalPreviewAvailable);
    checkbox.disabled = !available;
    const originalLabel = checkbox.closest(".wb6-original-label") || checkbox.parentElement;
    setUnavailableReason(originalLabel, !available, "unavailableOriginal");
    checkbox.title = available ? "" : wb6t("originalUnavailable");
    if (!available && checkbox.checked) checkbox.checked = false;
    const requested = available && Boolean(checkbox.checked);
    state.originalPreview = requested;
    checkbox.setAttribute("aria-checked", requested ? "true" : "false");
    state.ui.previewBlock?.classList.toggle("is-original-preview", requested);
    try {
      window.dispatchEvent(new CustomEvent("mobibard:original-midi-preview", {
        detail: { active: requested }
      }));
    } catch (_) {}
  }

  // 코드 탭의 "전체" 보기: 병렬 악보면 −1 = 전체 A(채널 1~6), −2 = 전체 B(채널 7~12). 아니면 −1 = 전체 하나.
  function isParallelScoreView() { return partSlots() > 6; }
  function allViewScoreIndex(view = state.activeChannelView) {
    if (!isParallelScoreView()) return null;
    return Number(view) === -2 ? 1 : Number(view) === -1 ? 0 : null;
  }
  function channelTabLabel(value) {
    if (value === -2) return t("allScore", ["B"]);
    if (value < 0) return isParallelScoreView() ? t("allScore", ["A"]) : wb6t("allChannels");
    return channelLabel(value);
  }
  // 악보 하나(6채널)를 MML 한 덩어리로(빈 끝 채널은 뺀다)
  function composeScoreParts(parts) {
    const list = parts.slice(0, 6).map(part => String(part || "").replace(/[\r\n]+/g, "").trim());
    while (list.length > 1 && !list[list.length - 1]) list.pop();
    return `MML@${list.join(",")};`;
  }

  function createChannelTabs(scope, includeAll = false) {
    const tabs = el("div", `wb6-channel-tabs wb6-${scope}-channel-tabs${includeAll ? " wb7-has-all-channel" : ""}`, {
      role: "tablist",
      "aria-label": appText("mml.select_part", t("selectChannel"))
    });
    const channelValues = Array.from({ length: PART_SLOT_MAX }, (_, index) => index);
    // 7칸 격자: 윗줄 = 전체 A + 악보 A 6채널, 아랫줄 = 전체 B + 악보 B 6채널(병렬 악보일 때만 보인다)
    const values = includeAll ? [-1, ...channelValues.slice(0, 6), -2, ...channelValues.slice(6)] : channelValues;
    const buttons = [];
    values.forEach(value => {
      const activeValue = includeAll ? state.activeChannelView : state.activeChannel;
      const active = value === activeValue;
      const button = el("button", `wb6-channel-tab ${value < 0 ? `wb7-all-channel-tab${value === -2 ? " wb19-all-b-channel-tab" : ""}` : `wb6-channel-tab-${value}`}`, {
        type: "button",
        role: "tab",
        text: channelTabLabel(value),
        "aria-selected": active ? "true" : "false",
        tabindex: active ? "0" : "-1",
        style: value < 0 ? "--wb6-channel-color:var(--wb4-accent)" : `--wb6-channel-color:var(--part${value})`
      });
      button.dataset.channelIndex = String(value);
      button.dataset.channelScope = scope;
      button.addEventListener("click", () => activateChannelView(value));
      button.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const current = Math.max(0, values.indexOf(includeAll ? state.activeChannelView : state.activeChannel));
        let target = current;
        if (event.key === "ArrowLeft") target = (current + values.length - 1) % values.length;
        if (event.key === "ArrowRight") target = (current + 1) % values.length;
        if (event.key === "Home") target = 0;
        if (event.key === "End") target = values.length - 1;
        activateChannelView(values[target]);
        buttons[target]?.focus();
      });
      tabs.append(button);
      buttons.push(button);
    });
    state.ui.channelTabGroups ||= [];
    state.ui.channelTabGroups.push(buttons);
    return tabs;
  }

  function commonValue(getter) {
    const values = ensureChannelDraft().channels.map(getter);
    return { value: values[0], mixed: values.some(value => String(value) !== String(values[0])) };
  }

  function normalizeQuantizeChoice(value) {
    const n = Number(value);
    return n === 16 || n === 32 ? n : 64;
  }


  function quantizeDefs() {
    return [["64", t("quantize64")], ["32", t("quantize32")], ["16", t("quantize16")]];
  }

  // 언어를 바꾸면 updateLocalText가 data-wb4-text로 버튼 글자를 다시 쓴다.
  function tagSegmentKeys(control, keys) {
    control.querySelectorAll("[data-value]").forEach(button => {
      const key = keys[button.dataset.value];
      if (key) button.dataset.wb4Text = key;
    });
    return control;
  }
  const QUANTIZE_SEGMENT_KEYS = { 64: "quantize64", 32: "quantize32", 16: "quantize16" };
  const SIMPLIFY_SEGMENT_KEYS = { off: "simplifyOff", on: "simplifyOn" };

  // 노트 탭 > 양자화: 채널마다 64/32/16. 즉시 다시 변환한다(적용 버튼 없음).
  function getQuantizeDraft() {
    if (!Array.isArray(state.quantizeDraft)) state.quantizeDraft = state.midiChannelQuantize.map(normalizeQuantizeChoice);
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => normalizeQuantizeChoice(state.quantizeDraft[index]));
  }

  function getSimplifyDraft() {
    if (!Array.isArray(state.simplifyDraft)) state.simplifyDraft = state.options.volumeSimplifyChannels.map(Boolean);
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => state.simplifyDraft[index] === true);
  }

  function dispatchChannelQuantize() {
    const channels = state.midiChannelQuantize.map(normalizeQuantizeChoice);
    state.midiQuantizeDivision = channels.includes(64) ? 64 : 32;
    try { window.dispatchEvent(new CustomEvent("mobibard:set-midi-quantize", { detail: { division: state.midiQuantizeDivision, channels } })); } catch (_) {}
  }

  function buildQuantizeFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb16-quantize-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "quantize" });
    const controls = { batch: null, channels: [] };
    state.ui.quantizeControls = controls;
    controls.batch = segmented(quantizeDefs(), String(normalizeQuantizeChoice(state.midiChannelQuantize[0])), value => {
      state.quantizeDraft = Array(PART_SLOT_MAX).fill(normalizeQuantizeChoice(value));
      syncMidiQuantizeControl();
      markChannelOptionsDirty();
    }, "wb16-quantize-segments");
    tagSegmentKeys(controls.batch, QUANTIZE_SEGMENT_KEYS);
    panel.append(wb9OptionListRow({ index: -1, control: controls.batch }));
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const control = segmented(quantizeDefs(), String(normalizeQuantizeChoice(state.midiChannelQuantize[index])), value => {
        const list = getQuantizeDraft();
        list[index] = normalizeQuantizeChoice(value);
        state.quantizeDraft = list;
        syncMidiQuantizeControl();
        markChannelOptionsDirty();
      }, "wb16-quantize-segments");
      tagSegmentKeys(control, QUANTIZE_SEGMENT_KEYS);
      controls.channels.push(control);
      panel.append(wb9OptionListRow({ index, control }));
    }
    syncMidiQuantizeControl();
    return panel;
  }

  // 볼륨 탭 > 간소화: 채널마다 켬/끔. 즉시 적용한다.
  function buildVolumeSimplifyFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb16-volume-simplify-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "simplify" });
    const defs = () => [["off", t("simplifyOff")], ["on", t("simplifyOn")]];
    const controls = { batch: null, channels: [], badges: [], batchBadge: null };
    state.ui.volumeSimplifyControls = controls;
    const commit = () => {
      syncVolumeSimplifyControls();
      markChannelOptionsDirty();
    };
    controls.batch = segmented(defs(), "off", value => {
      state.simplifyDraft = Array(PART_SLOT_MAX).fill(value === "on");
      commit();
    }, "wb16-simplify-segments");
    tagSegmentKeys(controls.batch, SIMPLIFY_SEGMENT_KEYS);
    controls.batchBadge = el("span", "wb9-option-count", { text: t("itemCount", [0]) });
    panel.append(wb9OptionListRow({ index: -1, control: controls.batch, metric: { badge: controls.batchBadge } }));
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const control = segmented(defs(), state.options.volumeSimplifyChannels[index] ? "on" : "off", value => {
        const list = getSimplifyDraft();
        list[index] = value === "on";
        state.simplifyDraft = list;
        commit();
      }, "wb16-simplify-segments");
      tagSegmentKeys(control, SIMPLIFY_SEGMENT_KEYS);
      const badge = el("span", "wb9-option-count", { text: t("itemCount", [0]) });
      controls.channels.push(control);
      controls.badges.push(badge);
      panel.append(wb9OptionListRow({ index, control, metric: { badge } }));
    }
    syncVolumeSimplifyControls();
    return panel;
  }

  function syncVolumeSimplifyControls() {
    const controls = state.ui.volumeSimplifyControls;
    if (!controls) return;
    const values = getSimplifyDraft();
    const same = values.every(value => value === values[0]);
    controls.batch?.setValue(values[0] ? "on" : "off", { silent: true, mixed: !same });
    controls.channels.forEach((control, index) => control.setValue(values[index] ? "on" : "off", { silent: true }));
    const byPart = Array.isArray(state.volumeSimplifyByPart) ? state.volumeSimplifyByPart : [];
    const locale = document.documentElement.lang || undefined;
    const label = count => t("volumeSimplifyEnabledCount", [Math.max(0, Number(count) || 0).toLocaleString(locale)]);
    controls.badges.forEach((badge, index) => {
      badge.textContent = label(byPart[index]);
      badge.classList.toggle("is-muted", !values[index]);
    });
    if (controls.batchBadge) controls.batchBadge.textContent = label(byPart.reduce((sum, count, index) => sum + (values[index] ? Number(count) || 0 : 0), 0));
  }

  const SLUR_TYPE_IDS = ["phrase", "bow", "run", "resolve", "ornament", "arpeggio", "motif"];
  function normalizeSlurList(list) {
    const source = Array.isArray(list) ? list : [];
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => SLUR_TYPE_IDS.filter(id => Array.isArray(source[index]) && source[index].includes(id)));
  }

  // 소리 탭 > 슬러: 채널마다 자동 슬러 유형을 여러 개 고른다. 초안을 고친 뒤 상단 적용 막대로 적용한다.
  function getSlurDraft() {
    if (!Array.isArray(state.slurDraft)) state.slurDraft = normalizeSlurList(state.midiChannelSlur);
    return normalizeSlurList(state.slurDraft);
  }

  function dispatchChannelSlur() {
    try { window.dispatchEvent(new CustomEvent("mobibard:set-midi-slur", { detail: { channels: normalizeSlurList(state.midiChannelSlur), windows: getAppliedSlurWindows() } })); } catch (_) {}
  }

  function getAppliedSlurWindows() {
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => normalizeSlurWindow(state.options.channels?.[index]?.slurWindow));
  }

  // 슬러 탭 아래: 채널별 슬러 탐색 시간 슬라이더(0.5~3초). 원본이 MML이어도 최종 결과의 & 판단에 쓰이므로 항상 켜 둔다.
  function buildSlurWindowSection(panel, controls) {
    const section = el("div", "wb18-slur-window");
    const head = el("div", "wb18-slur-window-head");
    head.append(keyedText("slurWindowTitle", "", "strong"), keyedText("slurWindowHint", "", "small"));
    section.append(head);
    const unit = t("seconds");
    const commit = () => {
      syncSlurWindowControls();
      markChannelOptionsDirty();
    };
    controls.windowBatch = sliderNumber({ min: SLUR_WINDOW_MIN, max: SLUR_WINDOW_MAX, step: 0.1, value: SLUR_WINDOW_DEFAULT, suffix: unit, onChange: value => {
      const next = normalizeSlurWindow(value);
      ensureChannelDraft().channels.forEach(channel => { channel.slurWindow = next; });
      commit();
    } });
    section.append(wb9OptionListRow({ index: -1, control: controls.windowBatch, extraClass: "wb18-slur-window-row" }));
    controls.windows = [];
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const control = sliderNumber({ min: SLUR_WINDOW_MIN, max: SLUR_WINDOW_MAX, step: 0.1, value: SLUR_WINDOW_DEFAULT, suffix: unit, onChange: value => {
        const channel = ensureChannelDraft().channels[index];
        if (channel) channel.slurWindow = normalizeSlurWindow(value);
        commit();
      } });
      controls.windows.push(control);
      section.append(wb9OptionListRow({ index, control, extraClass: "wb18-slur-window-row" }));
    }
    panel.append(section);
  }

  function syncSlurWindowControls() {
    const controls = state.ui.slurControls;
    if (!controls?.windows) return;
    const values = ensureChannelDraft().channels.map(channel => normalizeSlurWindow(channel?.slurWindow));
    const same = values.every(value => value === values[0]);
    controls.windowBatch?.setValue(values[0], { silent: true, mixed: !same });
    controls.windows.forEach((control, index) => control.setValue(values[index], { silent: true }));
  }

  function slurChips(onToggle, onAll) {
    const wrap = el("div", "wb16-slur-chips", { role: "group" });
    // 맨 왼쪽 "모두" 버튼: 이 줄의 7개 유형을 한 번에 켜거나 끈다.
    wrap.allButton = el("button", "wb4-segment wb16-slur-chip wb16-slur-all", { type: "button", text: t("slurRowAll"), "aria-pressed": "false" });
    wrap.allButton.dataset.wb4Text = "slurRowAll";
    wrap.allButton.addEventListener("click", () => {
      if (wrap.allButton.getAttribute("aria-disabled") === "true") return;
      onAll();
    });
    wrap.append(wrap.allButton);
    wrap.buttons = SLUR_TYPE_IDS.map(id => {
      const button = el("button", "wb4-segment wb16-slur-chip", { type: "button", text: t(`slur_${id}`), title: t(`slur_${id}_tip`), "aria-pressed": "false" });
      button.dataset.slurType = id;
      button.dataset.wb4Text = `slur_${id}`;
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") === "true") return;
        onToggle(id);
      });
      wrap.append(button);
      return button;
    });
    return wrap;
  }

  // 소리 > 슬러 도움말: 유형마다 대표적인 음 배치와 이어지는 곳을 작은 그림으로 보여 준다.
  // 음: [시작, 길이, 음높이(반음)] — 시작·길이는 16분음표 단위. links: 이어지는 음 번호 쌍.
  const SLUR_HELP_PATTERNS = {
    phrase: { notes: [[0, 2, 0], [2, 2, 2], [4, 2, 4], [6, 2, 5], [8, 2, 4], [10, 2, 2], [12, 4, 0]], links: [[0, 1], [1, 2], [3, 4], [4, 5], [5, 6]] },
    bow: { notes: [[0, 1, 0], [1, 1, 4], [2, 1, 2], [3, 1, 5], [4, 1, 4], [5, 1, 7], [6, 1, 5], [7, 1, 9]], links: [[0, 1], [1, 2], [2, 3], [4, 5], [5, 6], [6, 7]] },
    run: { notes: [[0, 1, 0], [1, 1, 2], [2, 1, 4], [3, 1, 5], [4, 1, 7], [5, 1, 9], [6, 1, 11], [7, 1, 12]], links: [[0, 1], [1, 2], [2, 3], [4, 5], [5, 6], [6, 7]] },
    resolve: { notes: [[0, 4, 5], [4, 2, 4], [8, 4, 2], [12, 2, 0]], links: [[0, 1], [2, 3]] },
    ornament: { notes: [[0, 0.5, 2], [0.5, 3.5, 0], [6, 0.5, 7], [6.5, 0.5, 5], [7, 1, 7], [8, 1, 5], [9, 1, 7], [10, 2, 5]], links: [[0, 1], [3, 4], [4, 5], [5, 6], [6, 7]] },
    arpeggio: { notes: [[0, 1, 0], [1, 1, 4], [2, 1, 7], [3, 1, 12], [4, 1, 7], [5, 1, 4], [6, 1, 0]], links: [[0, 1], [1, 2], [4, 5], [5, 6]] },
    motif: { notes: [[0, 2, 4], [2, 1, 2], [3, 1, 0], [6, 2, 7], [8, 1, 5], [9, 1, 4]], links: [[0, 1], [1, 2], [3, 4], [4, 5]] }
  };

  function slurHelpSvg(pattern) {
    const width = 236;
    const height = 76;
    const pad = 8;
    const totalGrid = Math.max(...pattern.notes.map(([start, length]) => start + length));
    const pitches = pattern.notes.map(note => note[2]);
    const minPitch = Math.min(...pitches);
    const span = Math.max(6, Math.max(...pitches) - minPitch);
    const unit = (width - pad * 2) / totalGrid;
    const rowY = pitch => pad + 10 + (1 - (pitch - minPitch) / span) * (height - pad * 2 - 18);
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("class", "wb16-slur-help-svg");
    svg.setAttribute("aria-hidden", "true");
    for (let beat = 0; beat <= totalGrid; beat += 4) {
      const line = document.createElementNS(ns, "line");
      const x = pad + beat * unit;
      line.setAttribute("x1", x); line.setAttribute("x2", x); line.setAttribute("y1", 2); line.setAttribute("y2", height - 2);
      line.setAttribute("class", "wb16-slur-help-beat");
      svg.append(line);
    }
    const rects = pattern.notes.map(([start, length, pitch]) => {
      const rect = document.createElementNS(ns, "rect");
      const x = pad + start * unit + 1;
      const y = rowY(pitch) - 4;
      const w = Math.max(3, length * unit - 2);
      rect.setAttribute("x", x); rect.setAttribute("y", y); rect.setAttribute("width", w); rect.setAttribute("height", 8); rect.setAttribute("rx", 2);
      rect.setAttribute("class", "wb16-slur-help-note");
      svg.append(rect);
      return { x, y, w };
    });
    pattern.links.forEach(([from, to]) => {
      const a = rects[from];
      const b = rects[to];
      const x1 = a.x + a.w * 0.5;
      const x2 = b.x + b.w * 0.5;
      const top = Math.min(a.y, b.y) - 7;
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", `M ${x1} ${a.y - 1} Q ${(x1 + x2) / 2} ${top} ${x2} ${b.y - 1}`);
      path.setAttribute("class", "wb16-slur-help-arc");
      svg.append(path);
    });
    return svg;
  }

  function openSlurHelp() {
    closeSlurHelp();
    const overlay = el("div", "wb16-slur-help-overlay", { role: "presentation" });
    const dialog = el("div", "wb16-slur-help", { role: "dialog", "aria-modal": "true", "aria-label": t("slurHelpTitle") });
    const head = el("div", "wb16-slur-help-head");
    const close = el("button", "wb16-slur-help-close", { type: "button", text: t("close") });
    head.append(el("strong", "", { text: t("slurHelpTitle") }), close);
    const grid = el("div", "wb16-slur-help-grid");
    SLUR_TYPE_IDS.forEach(id => {
      const card = el("div", "wb16-slur-help-card");
      card.append(el("strong", "wb16-slur-help-name", { text: t(`slur_${id}`) }), slurHelpSvg(SLUR_HELP_PATTERNS[id]), el("p", "wb16-slur-help-text", { text: t(`slur_${id}_tip`) }));
      grid.append(card);
    });
    const note = el("p", "wb16-slur-help-rule", { text: t("slurHelpRule") });
    dialog.append(head, grid, note);
    overlay.append(dialog);
    overlay.addEventListener("click", event => { if (event.target === overlay) closeSlurHelp(); });
    close.addEventListener("click", closeSlurHelp);
    state.slurHelpKeydown = event => { if (event.key === "Escape") closeSlurHelp(); };
    document.addEventListener("keydown", state.slurHelpKeydown);
    document.body.append(overlay);
    state.ui.slurHelpOverlay = overlay;
    close.focus();
  }

  function closeSlurHelp() {
    state.ui.slurHelpOverlay?.remove();
    state.ui.slurHelpOverlay = null;
    if (state.slurHelpKeydown) document.removeEventListener("keydown", state.slurHelpKeydown);
    state.slurHelpKeydown = null;
  }

  function buildSlurFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb16-slur-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "slur" });
    const helpRow = el("div", "wb16-slur-help-row");
    const helpButton = el("button", "wb16-slur-help-button", { type: "button", "data-wb4-text": "slurHelp", text: t("slurHelp") });
    helpButton.addEventListener("click", openSlurHelp);
    helpRow.append(helpButton);
    panel.append(helpRow);
    const controls = { batch: null, channels: [], badges: [] };
    state.ui.slurControls = controls;
    const commit = () => {
      syncSlurControls();
      markChannelOptionsDirty();
    };
    controls.batch = slurChips(id => {
      const list = getSlurDraft();
      const allOn = list.every(types => types.includes(id));
      state.slurDraft = list.map(types => (allOn ? types.filter(type => type !== id) : [...new Set([...types, id])]));
      commit();
    }, () => {
      const list = getSlurDraft();
      const allOn = list.every(types => SLUR_TYPE_IDS.every(id => types.includes(id)));
      state.slurDraft = list.map(() => (allOn ? [] : SLUR_TYPE_IDS.slice()));
      commit();
    });
    panel.append(wb9OptionListRow({ index: -1, control: controls.batch }));
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const control = slurChips(id => {
        const list = getSlurDraft();
        list[index] = list[index].includes(id) ? list[index].filter(type => type !== id) : [...list[index], id];
        state.slurDraft = list;
        commit();
      }, () => {
        const list = getSlurDraft();
        list[index] = SLUR_TYPE_IDS.every(id => list[index].includes(id)) ? [] : SLUR_TYPE_IDS.slice();
        state.slurDraft = list;
        commit();
      });
      const badge = el("span", "wb9-option-count", { text: t("slurLinked", [0]) });
      controls.channels.push(control);
      controls.badges.push(badge);
      panel.append(wb9OptionListRow({ index, control, metric: { badge } }));
    }
    buildSlurWindowSection(panel, controls);
    syncSlurControls();
    return panel;
  }

  function syncSlurControls() {
    const controls = state.ui.slurControls;
    if (!controls) return;
    const list = getSlurDraft();
    const setChip = (button, active, mixed = false) => {
      button.textContent = t(`slur_${button.dataset.slurType}`);
      button.title = t(`slur_${button.dataset.slurType}_tip`);
      button.classList.toggle("active", active);
      button.classList.toggle("is-mixed", mixed);
      button.setAttribute("aria-pressed", active ? "true" : mixed ? "mixed" : "false");
      setUnavailableReason(button, !state.midiQuantizeAvailable, "unavailableQuantize");
    };
    controls.batch?.buttons.forEach(button => {
      const id = button.dataset.slurType;
      const count = list.filter(types => types.includes(id)).length;
      setChip(button, count === partSlots(), count > 0 && count < partSlots());
    });
    controls.channels.forEach((control, index) => control.buttons.forEach(button => setChip(button, list[index].includes(button.dataset.slurType))));
    const setAll = (control, count, total) => {
      const button = control?.allButton;
      if (!button) return;
      const full = count === total;
      const mixed = count > 0 && count < total;
      button.textContent = t("slurRowAll");
      button.classList.toggle("active", full);
      button.classList.toggle("is-mixed", mixed);
      button.setAttribute("aria-pressed", full ? "true" : mixed ? "mixed" : "false");
      setUnavailableReason(button, !state.midiQuantizeAvailable, "unavailableQuantize");
    };
    setAll(controls.batch, list.reduce((sum, types) => sum + SLUR_TYPE_IDS.filter(id => types.includes(id)).length, 0), SLUR_TYPE_IDS.length * partSlots());
    controls.channels.forEach((control, index) => setAll(control, SLUR_TYPE_IDS.filter(id => list[index].includes(id)).length, SLUR_TYPE_IDS.length));
    const linked = Array.isArray(state.midiSlurLinked) ? state.midiSlurLinked : [];
    const locale = document.documentElement.lang || undefined;
    controls.badges.forEach((badge, index) => {
      badge.textContent = t("slurLinked", [Math.max(0, Number(linked[index]) || 0).toLocaleString(locale)]);
      badge.classList.toggle("is-muted", !list[index].length);
    });
    syncSlurWindowControls();
  }

  function syncMidiQuantizeControl() {
    const controls = state.ui.quantizeControls;
    if (!controls) return;
    const values = getQuantizeDraft();
    const same = values.every(value => value === values[0]);
    controls.batch?.setValue(String(values[0]), { silent: true, mixed: !same });
    controls.channels.forEach((control, index) => control.setValue(String(values[index]), { silent: true }));
    [controls.batch, ...controls.channels].filter(Boolean).forEach(control => {
      control.querySelectorAll("button").forEach(button => {
        button.disabled = false;
        setUnavailableReason(button, !state.midiQuantizeAvailable, "unavailableQuantize");
        button.title = state.midiQuantizeAvailable ? "" : t("unavailableQuantize");
      });
      control.classList.toggle("is-disabled", !state.midiQuantizeAvailable);
      control.setAttribute("aria-disabled", state.midiQuantizeAvailable ? "false" : "true");
    });
  }

  function scheduleChannelCountsUpdate() {
    if (state.channelCountFrame) cancelAnimationFrame(state.channelCountFrame);
    state.channelCountFrame = requestAnimationFrame(() => {
      state.channelCountFrame = 0;
      updateChannelCodeCount();
    });
  }

  function updateChannelCodeCount(index = state.activeChannelView) {
    const mainText = String($("mainMml")?.value || "");
    const mainParts = normalizeMainToParts(mainText);
    const counts = [];
    for (let partIndex = 0; partIndex < PART_SLOT_MAX; partIndex += 1) {
      const partText = String(mainParts[partIndex] || $(`part${partIndex}`)?.value || "");
      const count = partText.length;
      counts.push(count);
      const countNode = state.ui.channelCharCounts?.[partIndex];
      if (countNode) {
        const formatted = Number(count).toLocaleString(document.documentElement.lang || undefined);
        countNode.textContent = lang() === "en" ? `${formatted} ${t("chars")}` : `${formatted}${t("chars")}`;
      }
    }

    const allChannels = Number(index) < 0;
    const scoreIndex = allViewScoreIndex(index);
    const sourceView = state.activeWorkspaceTab === "code" && !state.codeViewApplied;
    const originalText = String(state.originalMml || state.sourceMml || "");
    const sourceParts = sourceView ? normalizeMainToParts(originalText) : null;
    // 병렬 악보의 전체 A · B: 그 악보(6채널)만 센다(결과는 복사할 때와 같은 악보 MML).
    const scoreText = scoreIndex == null ? null : sourceView
      ? composeScoreParts(sourceParts.slice(scoreIndex * 6, scoreIndex * 6 + 6))
      : scoreMmlFromSlots(mainText, scoreIndex);
    const metricText = scoreText != null ? scoreText : sourceView
      ? (allChannels ? originalText : String(sourceParts[index] || ""))
      : (allChannels ? mainText : String(mainParts[index] || $(`part${index}`)?.value || ""));
    const charValue = scoreText != null || sourceView
      ? metricText.length
      : (allChannels ? mainText.length : Number(counts[index] || 0));
    if (scoreText != null && !sourceView) refreshScoreViewPanel(scoreText);
    const restValue = (metricText.match(/r(?=\s*(?:\d|\.|&|[a-g<>ovtln#+,;@-]|$))/gi) || []).length;
    const volumeValue = (metricText.match(/v\s*\d+/gi) || []).length;
    const formatMetric = value => Number(value || 0).toLocaleString(document.documentElement.lang || undefined);

    if (state.ui.codeCount) {
      const count = formatMetric(charValue);
      state.ui.codeCount.textContent = lang() === "en" ? `${count} ${t("chars")}` : `${count}${t("chars")}`;
      state.ui.codeCount.className = allChannels
        ? "char-count wb4-channel-code-count wb6-code-count wb7-all-code-count wb10-code-metric-value"
        : `char-count wb4-channel-code-count wb6-code-count part-count-${index} wb10-code-metric-value`;
    }
    if (state.ui.codeRestCount) state.ui.codeRestCount.textContent = t("itemCount", [formatMetric(restValue)]);
    if (state.ui.codeVolumeCount) state.ui.codeVolumeCount.textContent = t("itemCount", [formatMetric(volumeValue)]);
  }

  function buildOverviewBlock(canvas) {
    const block = el("section", "wb4-block wb6-overview-block", {
      "data-active-channel": state.activeChannel
    });
    state.ui.overviewBlock = block;
    const countStrip = el("div", "wb6-channel-count-strip", {
      "aria-label": wb6t("charsSummary")
    });
    state.ui.channelCharCounts = [];
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const item = el("div", `wb6-channel-count wb6-channel-count-${index}`, {
        style: `--wb6-channel-color:var(--part${index})`
      });
      const name = el("span", "wb6-channel-count-name", { text: channelLabel(index) });
      const value = el("strong", "wb6-channel-count-value", { text: lang() === "en" ? `0 ${t("chars")}` : `0${t("chars")}` });
      item.append(name, value);
      countStrip.append(item);
      state.ui.channelCharCounts.push(value);
    }
    state.ui.commonGroups = buildCommonOptions();
    const tabs = el("div", "wb6-workspace-tabs", { role: "tablist" });
    const definitions = [
      ["note", "noteTab"],
      ["sound", "soundTab"],
      ["volume", "volumeTab"],
      ["code", "codeTab"]
    ];
    state.ui.workspaceTabs = [];
    definitions.forEach(([name, key], index) => {
      const button = el("button", "wb6-workspace-tab", {
        type: "button",
        role: "tab",
        "data-workspace-tab": name,
        "data-wb6-text": key,
        text: wb6t(key),
        "aria-selected": index === 0 ? "true" : "false",
        tabindex: index === 0 ? "0" : "-1"
      });
      button.addEventListener("click", () => activateWorkspaceTab(name));
      button.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const current = definitions.findIndex(item => item[0] === state.activeWorkspaceTab);
        let target = current;
        if (event.key === "ArrowLeft") target = (current + definitions.length - 1) % definitions.length;
        if (event.key === "ArrowRight") target = (current + 1) % definitions.length;
        if (event.key === "Home") target = 0;
        if (event.key === "End") target = definitions.length - 1;
        activateWorkspaceTab(definitions[target][0]);
        state.ui.workspaceTabs[target]?.focus();
      });
      tabs.append(button);
      state.ui.workspaceTabs.push(button);
    });
    state.ui.workspacePanels = {
      instrument: buildInstrumentWorkspacePanel(),
      channel: buildChannelOptionsWorkspacePanel(),
      code: buildCodeWorkspacePanel()
    };
    block.append(countStrip, tabs, state.ui.featureTabBar, ...Object.values(state.ui.workspacePanels));
    canvas.append(block);
  }

  function buildInstrumentWorkspacePanel() {
    const panel = el("section", "wb6-workspace-panel wb6-instrument-panel wb7-instrument-panel", {
      role: "tabpanel",
      "data-workspace-panel": "instrument",
      hidden: true
    });
    state.ui.instrumentApplyBar = el("div", "wb11-pending-apply wb11-instrument-apply", {
      role: "status",
      "aria-live": "polite"
    });
    state.ui.instrumentApplyBar.classList.add("is-idle");
    const pendingText = keyedText("idleInstrument", "wb11-pending-apply-text");
    state.ui.instrumentApplyText = pendingText;
    state.ui.instrumentCancelButton = $("midiConvertCancel");
    state.ui.instrumentApplyButton = $("midiConvertApply");
    const pendingActions = el("div", "wb11-pending-actions wb13-instrument-pending-actions");
    if (state.ui.instrumentCancelButton) {
      state.ui.instrumentCancelButton.removeAttribute("data-i18n");
      state.ui.instrumentCancelButton.setAttribute("data-wb4-text", "cancel");
      state.ui.instrumentCancelButton.textContent = t("cancel");
      state.ui.instrumentCancelButton.className = "wb11-cancel-button wb13-instrument-cancel-button";
      pendingActions.append(state.ui.instrumentCancelButton);
    }
    if (state.ui.instrumentApplyButton) {
      state.ui.instrumentApplyButton.removeAttribute("data-i18n");
      state.ui.instrumentApplyButton.setAttribute("data-wb4-text", "apply");
      state.ui.instrumentApplyButton.textContent = t("apply");
      state.ui.instrumentApplyButton.className = "wb11-apply-button primary";
      pendingActions.append(state.ui.instrumentApplyButton);
    }
    state.ui.instrumentApplyBar.append(pendingText, pendingActions);
    // 악기 탭 맨 위: 아래 메뉴(사용할 채널 수 등)와 같은 모양으로 한 줄씩 — 왼쪽 제목, 오른쪽 버튼(이름은 버튼 안에)
    //   드럼(간소화 · 변환) → 연주 효과(피치벤드 · 슬러 · 에코 · 코러스). 메뉴얼은 "사용할 채널 수" 맨 오른쪽.
    if (state.ui.drumSimplifyButton) {
      const optionRow = (titleKey, extraClass = "") => {
        const box = el("div", `wb19-option-row ${extraClass}`.trim());
        const title = keyedText(titleKey, "wb19-effects-title", "strong");
        const body = el("div", "wb19-top-cell-body wb19-option-buttons");
        box.append(title, body);
        return { box, body };
      };
      const drumRow = optionRow("drumOptionsTitle", "wb19-drum-cell");
      // 드럼 재해석(마비노기식 북 · 심벌): MIDI를 연 상태에서만 보인다.
      const styleWrap = el("div", "wb19-drum-style-cell");
      styleWrap.hidden = true;
      styleWrap.append(state.ui.drumReinterpretButton);
      drumRow.body.append(state.ui.drumSimplifyButton, styleWrap);
      state.ui.instrumentDrumRow = el("div", "wb19-instrument-drum-row");
      state.ui.instrumentDrumRow.append(drumRow.box);
      // 연주 효과: MIDI를 연 상태에서만 보인다.
      const effectsRow = optionRow("performanceEffectsTitle", "wb19-effects-row");
      effectsRow.box.hidden = true;
      effectsRow.body.classList.add("wb19-effects-buttons");
      effectsRow.body.classList.remove("wb19-top-cell-body");
      effectsRow.body.append(state.ui.midiPerformanceButton, state.ui.effectEchoButton, state.ui.effectChorusButton);
      state.ui.instrumentEffectsRow = effectsRow.box;
    }
    state.ui.assignmentHost = el("div", "wb4-assignment-host wb6-assignment-host");
    state.ui.assignmentEmpty = wb6Text("noInstrumentSource", "wb4-assignment-empty wb6-assignment-empty");
    state.ui.assignmentEmpty.hidden = true; // 안내 문구 대신 악기 탭 내용을 항상 보여준다.
    state.ui.assignmentHost.append(state.ui.assignmentEmpty);
    panel.append(state.ui.instrumentApplyBar);
    if (state.ui.instrumentDrumRow) panel.append(state.ui.instrumentDrumRow);
    if (state.ui.instrumentEffectsRow) panel.append(state.ui.instrumentEffectsRow);
    panel.append(state.ui.assignmentHost);
    return panel;
  }

  function buildCodeWorkspacePanel() {
    const panel = el("section", "wb6-workspace-panel wb6-code-panel", {
      role: "tabpanel",
      "data-workspace-panel": "code",
      hidden: true,
      "data-active-channel": String(state.activeChannelView)
    });
    panel.append(createChannelTabs("code", true));
    const tools = el("div", "wb4-channel-code-tools wb6-code-tools wb10-code-tools");
    const metrics = el("div", "wb10-code-metrics", { role: "group", "aria-label": t("codeEdit") });
    const createMetric = (key, valueNode) => {
      const item = el("div", "wb10-code-metric");
      item.append(keyedText(key, "wb10-code-metric-label"), valueNode);
      return item;
    };

    state.ui.codeCount = $("charCount") || el("span", "char-count wb4-channel-code-count wb6-code-count");
    state.ui.codeCount.replaceChildren();
    state.ui.codeCount.className = "char-count wb4-channel-code-count wb6-code-count wb10-code-metric-value";
    state.ui.codeRestCount = el("strong", "wb10-code-metric-value", { text: t("itemCount", [0]) });
    state.ui.codeVolumeCount = el("strong", "wb10-code-metric-value", { text: t("itemCount", [0]) });
    metrics.append(
      createMetric("codeChars", state.ui.codeCount),
      createMetric("codeRests", state.ui.codeRestCount),
      createMetric("codeVolumes", state.ui.codeVolumeCount)
    );
    tools.append(metrics);

    state.ui.codeHelpButton = $("codeHelpBtn");
    if (state.ui.codeHelpButton) {
      state.ui.codeHelpButton.removeAttribute("data-i18n");
      state.ui.codeHelpButton.textContent = t("codeHelp");
      state.ui.codeHelpButton.className = "wb4-code-help-button wb6-code-help-button";
      tools.append(state.ui.codeHelpButton);
    }
    state.ui.codeEditorHost = el("div", "wb4-channel-code-editor wb6-channel-code-editor", { id: "wb4ChannelCodeEditor" });
    // Two views of the code tab: FREE edit (the result with every setting applied, edited directly;
    // each edit is reverse-calculated onto the source) or the ORIGINAL source.
    const viewGroup = el("div", "wb-code-view-radios", { role: "radiogroup", "aria-label": t("codeEdit") });
    state.ui.codeViewRadios = {};
    [["applied", "codeViewFree", "codeViewAppliedRadio"], ["source", "codeViewSource", "codeViewSourceRadio"]].forEach(([mode, key, id]) => {
      const label = el("label", "wb-code-view-toggle");
      const input = el("input", "", { type: "radio", name: "codeViewMode", id, value: mode });
      input.addEventListener("change", () => { if (input.checked) setCodeViewApplied(mode === "applied"); });
      state.ui.codeViewRadios[mode] = input;
      label.append(input, keyedText(key, "wb-code-view-toggle-label"));
      viewGroup.append(label);
    });
    tools.prepend(viewGroup);
    state.ui.codeRevertButton = el("button", "wb4-code-help-button wb6-code-help-button wb-code-revert-button", { type: "button" });
    state.ui.codeRevertButton.append(keyedText("codeRevertAll", "wb-code-revert-label"));
    state.ui.codeRevertButton.addEventListener("click", () => void revertAllToOriginal());
    // 채널 탭에서는 그 채널만 원본으로 되돌리는 버튼도 함께 보인다.
    state.ui.codeRevertChannelButton = el("button", "wb4-code-help-button wb6-code-help-button wb-code-revert-button wb-code-revert-channel", { type: "button" });
    // 글자는 "멜로디 리셋"처럼 현재 채널 이름으로 updateRevertButton 에서 채운다.
    state.ui.codeRevertChannelLabel = el("span", "wb-code-revert-label");
    state.ui.codeRevertChannelButton.append(state.ui.codeRevertChannelLabel);
    state.ui.codeRevertChannelButton.addEventListener("click", () => void revertChannelToOriginal());
    // 코드 도움말 버튼 바로 왼쪽에 둔다.
    const actions = el("div", "wb-code-actions");
    if (state.ui.codeHelpButton?.parentNode === tools) {
      tools.insertBefore(actions, state.ui.codeHelpButton);
      actions.append(state.ui.codeRevertChannelButton, state.ui.codeRevertButton, state.ui.codeHelpButton);
    } else {
      actions.append(state.ui.codeRevertChannelButton, state.ui.codeRevertButton);
      tools.append(actions);
    }
    state.ui.sourceEditorHost = el("div", "wb4-channel-code-editor wb6-channel-code-editor wb-source-editor", { id: "wbSourceCodeEditor" });
    // Same overlay structure as the applied view: a coloured <pre> under a transparent textarea.
    state.ui.sourceTextarea = el("textarea", "highlight-source wb-source-textarea", { id: "sourceMmlEditor", spellcheck: "false", "aria-label": t("codeViewSourceLabel") });
    state.ui.sourceHighlight = el("pre", "mml-highlight", { "aria-hidden": "true" });
    const sourceColored = el("div", "colored-textarea");
    sourceColored.append(state.ui.sourceHighlight, state.ui.sourceTextarea);
    state.ui.sourcePanel = el("div", "wb-source-panel part-panel part-0");
    state.ui.sourcePanel.append(sourceColored);
    state.ui.sourceTextarea.addEventListener("input", () => { normalizeSourceEditorCase(); updateSourceHighlight(); scheduleSourceEdit(); });
    state.ui.sourceTextarea.addEventListener("scroll", syncSourceHighlightScroll);
    state.ui.sourceTextarea.addEventListener("blur", () => flushSourceEdit());
    state.ui.sourceEditorHost.append(state.ui.sourcePanel);
    panel.append(tools, state.ui.sourceEditorHost, state.ui.codeEditorHost);
    return panel;
  }

  // ---- code tab: original (editable) / applied (read-only) -------------------------------------
  function composeSourceMml(parts) {
    const list = parts.slice(0, partSlots()).map(part => String(part || "").replace(/[\r\n]+/g, "").trim());
    while (list.length > 1 && !list[list.length - 1]) list.pop();
    return `MML@${list.join(",")};`;
  }

  // Same casing rule as the applied result: t / o / l / v commands upper-case, notes lower-case.
  function normalizeSourceCommandCase(text) {
    return String(text || "").replace(/[A-Za-z]/g, ch => {
      const lower = ch.toLowerCase();
      if ("tolv".includes(lower)) return lower.toUpperCase();
      if ("rnabcdefg".includes(lower)) return lower;
      return ch;
    });
  }

  function currentSourceEditorText() {
    const view = state.activeChannelView;
    // 원본 편집은 언제나 처음 원본(자유 편집 수정이 섞이지 않은 것)을 보여주고 고친다.
    const original = String(state.originalMml || state.sourceMml || "");
    const scoreIndex = allViewScoreIndex(view);
    const text = scoreIndex != null
      ? composeScoreParts(normalizeMainToParts(original).slice(scoreIndex * 6, scoreIndex * 6 + 6))
      : view < 0 ? original : String(normalizeMainToParts(original)[view] || "");
    return normalizeSourceCommandCase(text);
  }

  function normalizeSourceEditorCase() {
    const area = state.ui.sourceTextarea;
    if (!area) return;
    const before = area.value;
    const after = normalizeSourceCommandCase(before);
    if (before === after) return;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    area.value = after;
    try { area.setSelectionRange(start, end); } catch (_) {}
  }

  function syncSourceHighlightScroll() {
    const area = state.ui.sourceTextarea;
    const pre = state.ui.sourceHighlight;
    if (!area || !pre) return;
    pre.scrollTop = area.scrollTop;
    pre.scrollLeft = area.scrollLeft;
  }

  function updateSourceHighlight() {
    const area = state.ui.sourceTextarea;
    const pre = state.ui.sourceHighlight;
    if (!area || !pre) return;
    const view = state.activeChannelView;
    const index = view < 0 ? -1 : Math.max(0, Math.min(PART_SLOT_MAX - 1, view));
    if (state.ui.sourcePanel) state.ui.sourcePanel.className = `wb-source-panel part-panel ${index < 0 ? "main-panel" : `part-${index}`}`;
    pre.className = `mml-highlight${index < 0 ? "" : ` ch${index}`}`;
    const render = window.__mobibardRenderSourceHighlight;
    pre.innerHTML = allViewScoreIndex(view) != null
      ? renderScoreHighlight(area.value)
      : (typeof render === "function" ? render(area.value, index) : "") + "\n";
    syncSourceHighlightScroll();
  }

  function refreshSourceEditor({ force = false } = {}) {
    const area = state.ui.sourceTextarea;
    if (!area) return;
    if (!force && document.activeElement === area) { updateSourceHighlight(); return; }
    const text = currentSourceEditorText();
    if (area.value !== text) area.value = text;
    updateSourceHighlight();
  }

  function updateCodeModeHint() {
    if (!state.ui.codeModeHint) return;
    state.ui.codeModeHint.textContent = t(state.codeViewApplied ? "codeAppliedHint" : "codeSourceHint");
    state.ui.codeModeHint.dataset.mode = state.codeViewApplied ? "applied" : "source";
  }

  function applyCodeViewVisibility() {
    const applied = Boolean(state.codeViewApplied);
    if (state.ui.codeEditorHost) state.ui.codeEditorHost.hidden = !applied;
    if (state.ui.sourceEditorHost) state.ui.sourceEditorHost.hidden = applied;
    state.ui.workspacePanels?.code?.setAttribute("data-code-view", applied ? "applied" : "source");
    if (state.ui.codeViewRadios) {
      state.ui.codeViewRadios.source.checked = !applied;
      state.ui.codeViewRadios.applied.checked = applied;
    }
    // 자유 편집에서만 결과 코드를 고칠 수 있다.
    ["mainMml", "part0", "part1", "part2", "part3", "part4", "part5"].forEach(id => {
      const area = $(id);
      if (area) { area.readOnly = !applied; area.setAttribute("aria-readonly", applied ? "false" : "true"); }
    });
    // 시작 직후처럼 설정 적용이 아직 한 번도 돌지 않았다면, 고치기 전에 결과를 먼저 만들어 둔다(역계산의 기준).
    if (applied && !state.lastResultMml && state.sourceMml && window.MabiOptimizer) applyFromSource({ force: true });
    updateRevertButton();
    updateCodeModeHint();
    if (!applied) refreshSourceEditor({ force: true });
  }

  function setCodeViewApplied(applied) {
    flushSourceEdit();
    flushFreeEdit({ final: true });
    state.codeViewApplied = Boolean(applied);
    applyCodeViewVisibility();
    updateChannelCodeCount();
  }

  let sourceEditTimer = 0;
  function scheduleSourceEdit() {
    clearTimeout(sourceEditTimer);
    sourceEditTimer = setTimeout(flushSourceEdit, 350);
  }

  function flushSourceEdit() {
    if (!sourceEditTimer) return;
    clearTimeout(sourceEditTimer);
    sourceEditTimer = 0;
    const area = state.ui.sourceTextarea;
    if (!area || state.codeViewApplied) return;
    const view = state.activeChannelView;
    const original = String(state.originalMml || state.sourceMml || "");
    const parts = normalizeMainToParts(original);
    let nextParts;
    const scoreIndex = allViewScoreIndex(view);
    if (scoreIndex != null) {
      // 전체 A · B: 그 악보의 6채널만 바꾼다(다른 악보는 그대로).
      const edited = normalizeMainToParts(area.value).slice(0, 6);
      nextParts = parts.slice();
      for (let i = 0; i < 6; i += 1) nextParts[scoreIndex * 6 + i] = edited[i] || "";
    } else if (view < 0) nextParts = normalizeMainToParts(area.value);
    else {
      nextParts = parts.slice();
      nextParts[view] = area.value;
    }
    const nextOriginal = composeSourceMml(nextParts);
    if (nextOriginal === original) {
      updateChannelCodeCount();
      return;
    }
    // 자유 편집 수정이 없으면 수정본도 원본과 같다. 있으면 "원본에서 바뀐 부분"을 수정본 위에 얹는다(채널별).
    let nextSource = nextOriginal;
    let dropped = [];
    if (state.sourceMml && state.sourceMml !== original && window.MabiFreeEdit) {
      try {
        const merged = window.MabiFreeEdit.merge(state.sourceMml, original, nextOriginal);
        nextSource = composeSourceMml(merged.parts);
        dropped = merged.droppedParts || [];
      } catch (_) {
        nextSource = nextOriginal;
        dropped = [0, 1, 2, 3, 4, 5];
      }
    }
    state.originalMml = nextOriginal;
    setSourceAndReapply(nextSource);
    if (dropped.length) showToast(t("codeFreeDropped", [dropped.map(index => channelLabel(index)).join(", ")]), "info", 3600);
  }

  // ---- 자유 편집 -------------------------------------------------------------------------------
  // 결과 코드를 고치면 (원본, 수정 전 결과, 고친 결과) 세 개만으로 원본 쪽 값을 역계산해 원본을 바꾸고
  // 설정을 다시 적용한다(plugins/common/mml-free-edit.js). 히스토리는 없고 "원본으로 모두 되돌리기"만 있다.
  let freeEditTimer = 0;
  let freeEditDirty = false;

  function updateRevertButton() {
    const button = state.ui.codeRevertButton;
    if (!button) return;
    button.hidden = !state.codeViewApplied;
    button.disabled = !state.originalMml || state.originalMml === state.sourceMml;
    const channelButton = state.ui.codeRevertChannelButton;
    if (channelButton) {
      const view = Number(state.activeChannelView);
      channelButton.hidden = !state.codeViewApplied || !(view >= 0);
      if (view >= 0) {
        channelButton.disabled = !state.originalMml
          || normalizeMainToParts(state.originalMml)[view] === normalizeMainToParts(state.sourceMml)[view];
        channelButton.title = t("codeRevertChannelTitle", [channelLabel(view)]);
        if (state.ui.codeRevertChannelLabel) state.ui.codeRevertChannelLabel.textContent = t("codeRevertChannelNamed", [channelLabel(view)]);
      }
    }
  }

  function isFreeEditActive() {
    return Boolean(state.codeViewApplied && state.activeWorkspaceTab === "code");
  }

  function scheduleFreeEdit() {
    freeEditDirty = true;
    clearTimeout(freeEditTimer);
    freeEditTimer = setTimeout(() => flushFreeEdit(), 800);
  }

  function setSourceAndReapply(next) {
    state.sourceMml = next;
    state.sourceVersion += 1;
    state.lastApplySignature = "";
    state.tempoCleanCount = 0;
    state.volumeSimplifyCount = 0;
    state.metricsCache = { sourceVersion: -1, restInput: "", rest: new Map(), volumeSource: "", volume: [], noteStatsSource: "", noteStats: [], tempoInput: "", tempoResult: null };
    resetPipelineCache();
    markPlayerEdited();
    applyFromSource({ force: true });
    scheduleChannelCountsUpdate();
    scheduleCopyRowsRender();
    scheduleOptionMetricsUpdate();
    scheduleSessionPersist();
    updateRevertButton();
  }

  // 결과 음(want) → 원본 음. from/to: 옆 노트의 원본 · 결과(옥타브 설정 같은 다른 이동량을 알아낸다).
  function scaleSourcePitch(plan) {
    const map = window.MabiScale.createMap(plan);
    return (want, from, to, index) => {
      if (from == null) { from = 60; to = plan.parts[index] ? map(60) : 60; }
      if (!plan.parts[index]) return want + from - to;
      const target = want - (to - map(from));
      for (let gap = 0; gap <= 6; gap += 1) {
        if (map(target + gap) === target) return target + gap;
        if (map(target - gap) === target) return target - gap;
      }
      return target;
    };
  }

  function flushFreeEdit({ final = false } = {}) {
    clearTimeout(freeEditTimer);
    freeEditTimer = 0;
    if (!freeEditDirty) return;
    const api = window.MabiFreeEdit;
    const mainMml = $("mainMml");
    const edited = String(mainMml?.value || "");
    let base = String(state.lastResultMml || state.sourceMml || "");
    if (!api || !mainMml || !base || edited === base) { freeEditDirty = false; return; }
    const shown = base;
    // 주법은 음을 늘리므로 결과의 음이 원본 음과 하나씩 짝지어지지 않는다.
    // 주법을 뺀 결과와 견줘 늘어난 음까지 원본에 넣고, 두 번 들어가지 않게 주법은 끈다.
    const bakeTechnique = Boolean(getTechniquePlan());
    let result;
    try {
      // 음계를 바꾼 상태: 이어진 음이 합쳐진 원본과 견주고, 새로 쓴 음은 그 음이 나오는 원본 음으로 되돌린다.
      if (bakeTechnique) base = transformPreviewSource(state.sourceMml, state.options.channels, state.options.dynamics, { technique: false });
      const plan = getScalePlan();
      const collapsed = plan ? applyScalePlan(state.sourceMml, plan, { collapsed: true }).collapsedMml : state.sourceMml;
      result = api.invert(collapsed, base, edited, plan ? { sourcePitch: scaleSourcePitch(plan) } : {});
      if (plan) {
        const current = normalizeMainToParts(state.sourceMml);
        result.parts = result.parts.map((part, index) => (result.changedParts.includes(index) ? part : current[index] ?? part));
      }
    } catch (error) {
      if (!error?.code) {
        // 입력 중인 문법 오류는 기다렸다가, 편집을 마칠 때(포커스 이동)만 알린다.
        if (final) { freeEditDirty = false; showToast(t("codeFreeParseError"), "error", 2600); }
        return;
      }
      freeEditDirty = false;
      showToast(t("codeFreeUnmapped"), "error", 3200);
      writeResultMml(shown);
      return;
    }
    freeEditDirty = false;
    if (!result.changedParts.length) return;
    const active = document.activeElement;
    const selection = active && typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd] : null;
    if (bakeTechnique) TECHNIQUES.forEach(([name]) => { state.options.technique[name] = { ...state.options.technique[name], mode: "" }; });
    setSourceAndReapply(composeSourceMml(result.parts));
    if (selection && active === document.activeElement) {
      const length = String(active.value || "").length;
      try { active.setSelectionRange(Math.min(selection[0], length), Math.min(selection[1], length)); } catch (_) {}
    }
    const missed = api.countMismatches(edited, state.lastResultMml, result.changedParts);
    if (result.tempoEdited) showToast(t("codeFreeTempo"), "info", 3200);
    else if (missed > 0) showToast(t("codeFreeMismatch", [missed]), "info", 3200);
    else if (bakeTechnique) showToast(t("techniqueBaked"), "info", 3200);
  }

  async function revertAllToOriginal() {
    if (!state.originalMml || state.originalMml === state.sourceMml) return;
    const ok = await window.MobibardInlineUi?.confirm?.(t("codeRevertConfirm"), { modal: true, title: t("codeRevertAll"), confirmText: t("codeRevertAll"), cancelText: t("cancel") });
    if (!ok) return;
    freeEditDirty = false;
    clearTimeout(freeEditTimer);
    setSourceAndReapply(state.originalMml);
    refreshSourceEditor({ force: true });
    showToast(t("codeRevertDone"), "success");
  }

  async function revertChannelToOriginal() {
    const view = Number(state.activeChannelView);
    if (!(view >= 0) || !state.originalMml) return;
    flushFreeEdit({ final: true });
    const original = normalizeMainToParts(state.originalMml);
    const current = normalizeMainToParts(state.sourceMml);
    if (original[view] === current[view]) return;
    const name = channelLabel(view);
    const label = t("codeRevertChannelNamed", [name]);
    const ok = await window.MobibardInlineUi?.confirm?.(t("codeRevertChannelConfirm", [name]), { modal: true, title: label, confirmText: label, cancelText: t("cancel") });
    if (!ok) return;
    freeEditDirty = false;
    clearTimeout(freeEditTimer);
    current[view] = original[view];
    setSourceAndReapply(composeSourceMml(current));
    refreshSourceEditor({ force: true });
    showToast(t("codeRevertChannelDone", [name]), "success");
  }

  function installFreeEditHandlers() {
    ["mainMml", "part0", "part1", "part2", "part3", "part4", "part5"].forEach(id => {
      const area = $(id);
      if (!area) return;
      area.addEventListener("input", event => {
        if (state.applying || !event.isTrusted || !isFreeEditActive()) return;
        scheduleFreeEdit();
      });
      area.addEventListener("blur", () => { if (freeEditDirty) flushFreeEdit({ final: true }); });
    });
  }

  function buildCopyWorkspacePanel() {
    const panel = el("section", "wb6-workspace-panel wb6-copy-panel", {
      role: "tabpanel",
      "data-workspace-panel": "copy"
    });
    state.ui.copyRows = el("div", "wb4-copy-results");
    state.ui.copyInlineHost = el("div", "wb4-inline-host");
    panel.append(state.ui.copyRows, state.ui.copyInlineHost);
    return panel;
  }

  function buildWorkspaceBlock(canvas) {
    const block = el("section", "wb4-block wb6-workspace-block", {
      "data-active-channel": state.activeChannel
    });
    state.ui.workspaceBlock = block;
    const copyPanel = buildCopyWorkspacePanel();
    state.ui.workspacePanels = { ...(state.ui.workspacePanels || {}), copy: copyPanel };
    block.append(copyPanel);
    canvas.append(block);
    activateWorkspaceTab(state.activeWorkspaceTab || "note");
  }

  // 병렬 악보의 전체 A · B(결과 보기): 그 악보의 MML을 읽기 전용으로 보여 준다(복사되는 내용과 같다). 고치기는 채널 탭에서 한다.
  function ensureScoreViewPanel() {
    if (state.ui.scoreViewPanel) return state.ui.scoreViewPanel;
    const panel = el("div", "wb-source-panel part-panel main-panel wb19-score-view-panel");
    const colored = el("div", "colored-textarea");
    const pre = el("pre", "mml-highlight", { "aria-hidden": "true" });
    const area = el("textarea", "highlight-source wb-source-textarea wb19-score-view", { readonly: "readonly", spellcheck: "false" });
    area.readOnly = true;
    area.addEventListener("scroll", () => { pre.scrollTop = area.scrollTop; pre.scrollLeft = area.scrollLeft; });
    colored.append(pre, area);
    panel.append(colored);
    panel.hidden = true;
    state.ui.scoreViewPanel = panel;
    state.ui.scoreViewArea = area;
    state.ui.scoreViewHighlight = pre;
    state.ui.codeEditorHost?.append(panel);
    return panel;
  }
  function refreshScoreViewPanel(text) {
    const panel = state.ui.scoreViewPanel;
    if (!panel || panel.hidden) return;
    const value = String(text ?? "");
    if (state.ui.scoreViewArea.value !== value) state.ui.scoreViewArea.value = value;
    state.ui.scoreViewHighlight.innerHTML = renderScoreHighlight(value);
  }
  // 공용 강조 함수는 병렬 악보를 12채널로 채워 그리므로, 악보 하나(6채널)는 채널 색만 직접 칠한다.
  function renderScoreHighlight(value) {
    // 악보 B를 보고 있으면 채널 7~12 색을 쓴다.
    const offset = (allViewScoreIndex() || 0) * 6;
    const esc = text => String(text).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
    const match = String(value).match(/^(\s*MML\s*@)([\s\S]*?)(;?)(\s*)$/i);
    if (!match) return esc(value) + "\n";
    const parts = match[2].split(",");
    return `<span class="mml-prefix">${esc(match[1])}</span>`
      + parts.map((part, index) => `<span class="ch${Math.min(PART_SLOT_MAX - 1, offset + index)}">${esc(part)}</span>`).join('<span class="mml-separator">,</span>')
      + (match[3] ? '<span class="mml-suffix">;</span>' : "") + esc(match[4]) + "\n";
  }

  function syncChannelCodeEditor() {
    const view = state.activeChannelView;
    const scoreIndex = allViewScoreIndex(view);
    const scorePanel = ensureScoreViewPanel();
    const panelName = view < 0 ? "main" : `part${view}`;
    const panel = document.querySelector(`.mml-panel[data-panel="${panelName}"]`);
    if (state.ui.codeEditorHost) {
      state.ui.codeEditorHost.querySelectorAll(".mml-panel").forEach(item => { item.hidden = true; });
      if (scoreIndex != null) {
        scorePanel.hidden = false;
        refreshScoreViewPanel(scoreMmlFromSlots($("mainMml")?.value || "", scoreIndex));
      } else {
        scorePanel.hidden = true;
        if (panel) {
          state.ui.codeEditorHost.append(panel);
          panel.hidden = false;
        }
      }
    }
    const hiddenTab = document.querySelector(`.tab-btn[data-tab="${panelName}"]`);
    if (hiddenTab) hiddenTab.click();
    // 숨은 옛 탭을 누르면 그 패널이 다시 보일 수 있으니, 전체 A · B 보기에서는 다시 숨긴다.
    if (scoreIndex != null) state.ui.codeEditorHost?.querySelectorAll(".mml-panel").forEach(item => { item.hidden = true; });
    flushSourceEdit();
    applyCodeViewVisibility();
    updateChannelCodeCount(view);
  }

  function activateChannel(index) {
    activateChannelView(index);
  }

  function buildShell() {
    document.body.classList.add("player-ui");
    installUnavailableReasonGuard();
    state.activeWorkspaceTab = "note";
    state.activeChannelView = 0;
    state.originalPreview = false;
    state.ui.channelTabGroups = [];
    buildHeaderActions();
    const shell = el("section", "wb4-shell wb6-shell wb7-shell wb8-shell");
    const canvas = el("div", "wb4-canvas wb6-canvas wb7-canvas wb8-canvas");
    state.ui.canvas = canvas;
    state.ui.legacyHost = el("div", "wb4-legacy-host", { hidden: true });
    buildTitle(canvas);
    buildWorkflowHead(canvas, 1, "workflow.play_title", "workflow.play_description", true);
    buildSourceBlock(canvas);
    buildPreviewBlock(canvas);
    buildWorkflowHead(canvas, 2, "workflow.global_title", "workflow.global_description");
    buildOverviewBlock(canvas);
    buildWorkflowHead(canvas, 3, "workflow.copy_detail_title", "workflow.copy_detail_description");
    buildWorkspaceBlock(canvas);
    // Move the retained copy/save controls before the legacy file toolbar is removed.
    // app.js binds these elements synchronously immediately after this script.
    renderCopyRows();
    state.ui.legacyHost.append(editorCard);
    canvas.append(state.ui.legacyHost);
    shell.append(canvas);
    main.replaceChildren(shell);
    fileToolbar.remove();
    menuCard.remove();
    // The result text is view/copy only; edits go through the original-source editor.
    ["mainMml", "part0", "part1", "part2", "part3", "part4", "part5"].forEach(id => {
      const area = $(id);
      if (area) { area.readOnly = true; area.setAttribute("aria-readonly", "true"); }
    });
    activateChannelView(state.activeChannelView);
  }

  const TUTORIAL_STEPS = Object.freeze([
    { image: "01-source.webp", title: "tutorial.step1.title", body: "tutorial.step1.body", note: "tutorial.step1.note" },
    { image: "02-note-tab.webp", title: "tutorial.step2.title", body: "tutorial.step2.body", note: "tutorial.step2.note" },
    { image: "03-sound-instrument.webp", title: "tutorial.step3.title", body: "tutorial.step3.body", note: "tutorial.step3.note" },
    { image: "04-sound-slur.webp", title: "tutorial.step4.title", body: "tutorial.step4.body", note: "tutorial.step4.note" },
    { image: "04-sound-style.webp", title: "tutorial.stepStyle.title", body: "tutorial.stepStyle.body", note: "tutorial.stepStyle.note" },
    { image: "05-volume-tab.webp", title: "tutorial.step5.title", body: "tutorial.step5.body", note: "tutorial.step5.note" },
    { image: "06-preview.webp", title: "tutorial.step6.title", body: "tutorial.step6.body", note: "tutorial.step6.note" },
    { image: "07-copy.webp", title: "tutorial.step7.title", body: "tutorial.step7.body", note: "tutorial.step7.note" }
  ]);
  let tutorialStepIndex = 0;

  function tutorialLanguageFolder() {
    const current = lang();
    return ["ko", "en", "ja", "zh-CN", "zh-TW"].includes(current) ? current : "en";
  }

  function tutorialText(key, fallback = "") {
    return appText(key, fallback || key);
  }

  function tutorialFormat(key, values = [], fallback = "") {
    return localeText(key, values, fallback || key);
  }

  function renderTutorialStep() {
    const dialog = state.ui.tutorialDialog;
    if (!dialog) return;
    tutorialStepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, Number(tutorialStepIndex) || 0));
    const step = TUTORIAL_STEPS[tutorialStepIndex];
    const title = tutorialText(step.title, `Step ${tutorialStepIndex + 1}`);
    const folder = tutorialLanguageFolder();
    if (state.ui.tutorialStepTitle) state.ui.tutorialStepTitle.textContent = title;
    if (state.ui.tutorialBody) state.ui.tutorialBody.textContent = tutorialText(step.body, "");
    if (state.ui.tutorialNote) state.ui.tutorialNote.textContent = tutorialText(step.note, "");
    if (state.ui.tutorialProgress) state.ui.tutorialProgress.textContent = tutorialFormat(
      "tutorial.progress",
      [tutorialStepIndex + 1, TUTORIAL_STEPS.length],
      `${tutorialStepIndex + 1} / ${TUTORIAL_STEPS.length}`
    );
    if (state.ui.tutorialImage) {
      state.ui.tutorialImage.hidden = false;
      state.ui.tutorialImage.src = `assets/tutorial/${folder}/${step.image}?rev=20261224-tutorial-style`;
      state.ui.tutorialImage.alt = tutorialFormat("tutorial.image_alt", [title], `${title} screen example`);
    }
    if (state.ui.tutorialImageFallback) state.ui.tutorialImageFallback.hidden = true;
    if (state.ui.tutorialPrev) {
      state.ui.tutorialPrev.disabled = tutorialStepIndex === 0;
      state.ui.tutorialPrev.textContent = tutorialText("tutorial.prev", "Previous");
    }
    if (state.ui.tutorialNext) {
      const last = tutorialStepIndex === TUTORIAL_STEPS.length - 1;
      state.ui.tutorialNext.textContent = tutorialText(last ? "tutorial.finish" : "tutorial.next", last ? "Done" : "Next");
    }
    state.ui.tutorialDots?.forEach((button, index) => {
      const active = index === tutorialStepIndex;
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "step" : "false");
      button.setAttribute("aria-label", tutorialFormat("tutorial.jump", [index + 1], `Go to step ${index + 1}`));
    });
    const next = TUTORIAL_STEPS[tutorialStepIndex + 1];
    if (next) {
      const preload = new Image();
      preload.src = `assets/tutorial/${folder}/${next.image}?rev=20261224-tutorial-style`;
    }
  }

  function updateTutorialLocale() {
    if (!state.ui.tutorialDialog) return;
    if (state.ui.tutorialDialogTitle) state.ui.tutorialDialogTitle.textContent = tutorialText("tutorial.title", "Quick tutorial");
    if (state.ui.tutorialClose) {
      state.ui.tutorialClose.textContent = tutorialText("tutorial.close", "Close");
      state.ui.tutorialClose.setAttribute("aria-label", tutorialText("tutorial.close", "Close"));
    }
    if (state.ui.tutorialImageFallback) state.ui.tutorialImageFallback.textContent = tutorialText("tutorial.image_error", "Preview image unavailable.");
    renderTutorialStep();
  }

  function installTutorial() {
    const button = state.ui.tutorialButton;
    if (!button || state.ui.tutorialDialog) return;
    const dialog = el("dialog", "wb14-tutorial-dialog", { id: "playerTutorialDialog", "aria-labelledby": "playerTutorialTitle" });
    const card = el("div", "wb14-tutorial-card");
    const head = el("header", "wb14-tutorial-head");
    const headText = el("div", "wb14-tutorial-head-text");
    state.ui.tutorialDialogTitle = el("h2", "wb14-tutorial-title", { id: "playerTutorialTitle" });
    state.ui.tutorialProgress = el("span", "wb14-tutorial-progress");
    headText.append(state.ui.tutorialDialogTitle, state.ui.tutorialProgress);
    state.ui.tutorialClose = el("button", "wb14-tutorial-close", { type: "button" });
    head.append(headText, state.ui.tutorialClose);

    const content = el("div", "wb14-tutorial-content");
    const visual = el("div", "wb14-tutorial-visual");
    state.ui.tutorialImage = el("img", "wb14-tutorial-image", { decoding: "async" });
    state.ui.tutorialImageFallback = el("p", "wb14-tutorial-image-fallback", { hidden: true });
    state.ui.tutorialImage.addEventListener("error", () => {
      state.ui.tutorialImage.hidden = true;
      state.ui.tutorialImageFallback.hidden = false;
    });
    visual.append(state.ui.tutorialImage, state.ui.tutorialImageFallback);

    const copy = el("div", "wb14-tutorial-copy");
    state.ui.tutorialStepTitle = el("h3", "wb14-tutorial-step-title");
    state.ui.tutorialBody = el("p", "wb14-tutorial-body");
    state.ui.tutorialNote = el("p", "wb14-tutorial-note");
    copy.append(state.ui.tutorialStepTitle, state.ui.tutorialBody, state.ui.tutorialNote);
    content.append(visual, copy);

    const footer = el("footer", "wb14-tutorial-footer");
    const dots = el("div", "wb14-tutorial-dots", { role: "group" });
    state.ui.tutorialDots = TUTORIAL_STEPS.map((_, index) => {
      const dot = el("button", "wb14-tutorial-dot", { type: "button" });
      dot.addEventListener("click", () => { tutorialStepIndex = index; renderTutorialStep(); });
      dots.append(dot);
      return dot;
    });
    const nav = el("div", "wb14-tutorial-nav");
    state.ui.tutorialPrev = el("button", "wb14-tutorial-prev", { type: "button" });
    state.ui.tutorialNext = el("button", "wb14-tutorial-next primary", { type: "button" });
    nav.append(state.ui.tutorialPrev, state.ui.tutorialNext);
    footer.append(dots, nav);
    card.append(head, content, footer);
    dialog.append(card);
    document.body.append(dialog);
    state.ui.tutorialDialog = dialog;

    const close = () => { if (dialog.open) dialog.close(); };
    button.addEventListener("click", () => {
      tutorialStepIndex = 0;
      updateTutorialLocale();
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      requestAnimationFrame(() => state.ui.tutorialNext?.focus());
    });
    state.ui.tutorialClose.addEventListener("click", close);
    state.ui.tutorialPrev.addEventListener("click", () => {
      if (tutorialStepIndex <= 0) return;
      tutorialStepIndex -= 1;
      renderTutorialStep();
    });
    state.ui.tutorialNext.addEventListener("click", () => {
      if (tutorialStepIndex >= TUTORIAL_STEPS.length - 1) { close(); return; }
      tutorialStepIndex += 1;
      renderTutorialStep();
    });
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
    dialog.addEventListener("pointerdown", event => { if (event.target === dialog) close(); });
    dialog.addEventListener("keydown", event => {
      if (event.key === "ArrowLeft" && tutorialStepIndex > 0) {
        event.preventDefault(); tutorialStepIndex -= 1; renderTutorialStep();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (tutorialStepIndex < TUTORIAL_STEPS.length - 1) { tutorialStepIndex += 1; renderTutorialStep(); }
      }
    });
    updateTutorialLocale();
  }

  function targetForPanel(id) {
    if (id === "midiConvertDialog") return state.ui.assignmentHost;
    if (id === "mmiImportDialog") return state.ui.sourceInlineHost;
    if (id === "googleDriveSaveDialog") return state.ui.copyInlineHost;
    return state.ui.legacyHost;
  }

  function registerPanel(panel) {
    const target = targetForPanel(panel.id) || state.ui.legacyHost;
    const local = { open: false, returnValue: "" };
    state.panelState.set(panel, local);
    panel.classList.add("wb4-inline-panel");
    panel.hidden = true;
    panel.removeAttribute("aria-modal");
    panel.setAttribute("role", "region");
    Object.defineProperty(panel, "open", {
      configurable: true,
      enumerable: true,
      get: () => local.open,
      set: value => value ? panel.showModal() : panel.close()
    });
    Object.defineProperty(panel, "returnValue", {
      configurable: true,
      enumerable: true,
      get: () => local.returnValue,
      set: value => { local.returnValue = String(value ?? ""); }
    });
    panel.showModal = () => {
      local.open = true;
      panel.hidden = false;
      panel.setAttribute("aria-hidden", "false");
      if (panel.id === "midiConvertDialog") {
        // 파일을 열면 노트 > 트랙을 기본으로 보여 준다.
        if (panel.dataset.keepTab === "1") delete panel.dataset.keepTab;
        else showNoteTrackTab();
        state.ui.assignmentEmpty.hidden = true;
        const leftHead = panel.querySelector(".midi-left-panel .dialog-section-head strong");
        if (leftHead) {
          leftHead.removeAttribute("data-i18n");
          leftHead.textContent = wb6t("channelSettings");
        }
        updateMidiChannelFilter();
        requestAnimationFrame(updateMidiChannelFilter);
      }
      state.openPanels.push(panel);
      if (target === state.ui.legacyHost) panel.hidden = true;
      requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    };
    panel.show = panel.showModal;
    panel.close = (value = "") => {
      if (!local.open) return;
      local.open = false;
      local.returnValue = String(value ?? "");
      panel.hidden = true;
      panel.setAttribute("aria-hidden", "true");
      const index = state.openPanels.lastIndexOf(panel);
      if (index >= 0) state.openPanels.splice(index, 1);
      panel.dispatchEvent(new Event("close"));
    };
    target?.append(panel);
  }

  function convertDialogs() {
    const nativePopupIds = new Set(["tempoEditDialog", "partSoundDialog", "codeHelpDialog", "pasteMmlDialog", "midiRecommendDialog"]);
    Array.from(document.querySelectorAll("dialog")).forEach(dialog => {
      if (nativePopupIds.has(dialog.id)) return;
      const panel = el("section", `${dialog.className} wb4-converted-dialog`);
      for (const attr of Array.from(dialog.attributes)) {
        if (["class", "open", "aria-modal"].includes(attr.name)) continue;
        panel.setAttribute(attr.name, attr.value);
      }
      while (dialog.firstChild) panel.append(dialog.firstChild);
      dialog.replaceWith(panel);
      registerPanel(panel);
    });
    state.ui.assignmentHost?.addEventListener("change", event => {
      if (event.target.closest("#midiConvertDialog")) scheduleMidiAutoApply();
    });
    state.ui.assignmentHost?.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button || !button.closest("#midiConvertDialog")) return;
      if (["midiSelectAllBtn", "midiClearAllBtn", "midiRecommendBtn", "midiConvertReloadFile", "midiConvertGoogleDriveLoad", "midiConvertApply", "midiConvertCancel"].includes(button.id)) return;
      if (button.closest("#midiRecommendDialog")) return;
      scheduleMidiAutoApply();
    });
  }

  function installGlobalHandling() {
    window.addEventListener("mobibard:source-baseline", event => receiveSourceBaseline(event.detail || {}));
    // 채널 악기가 바뀌면 드럼 간소화 대상도 바뀔 수 있다(대상이 같으면 적용 서명이 같아 다시 계산하지 않는다).
    window.addEventListener("mobibard:part-instruments-changed", () => queueApply({ userEdit: false }));
    window.addEventListener("mobibard:tempo-edit-committed", event => recordTempoOverride(event.detail || {}));
    window.addEventListener("mobibard:tempo-structure-committed", event => recordTempoStructureOverride(event.detail || {}));
    window.addEventListener("mobibard:midi-settings-dirty", () => {
      queueMicrotask(() => refreshInstrumentDirtyState());
    });
    window.addEventListener("mobibard:midi-settings-cancelled", () => {
      setInstrumentDirty(false);
      clearPendingPlaybackPreview();
      showToast(t("instrumentCancelled"), "info");
      scheduleSessionPersist();
    });
    window.addEventListener("mobibard:midi-convert-complete", event => {
      if (event.detail?.name) setSourceName(event.detail.name);
      const quantizeOnly = event.detail?.reason === "quantize";
      state.midiSlurLinked = Array.isArray(event.detail?.slurLinked) ? event.detail.slurLinked : [];
      if (event.detail?.trackInfo) state.trackInfo = event.detail.trackInfo;
      updateTrackInfo();
      syncSlurControls();
      if (quantizeOnly) refreshInstrumentDirtyState({ markEdit: false });
      else setInstrumentDirty(false);
      clearPendingPlaybackPreview();
      scheduleSessionPersist();
      // 변환이 끝나도 지금 보고 있는 탭을 유지한다(파일을 열 때의 기본 탭은 노트 > 트랙).
      scheduleChannelCountsUpdate();
      renderCopyRows();
    });
    window.addEventListener("mobibard:original-preview-availability", event => {
      state.originalPreviewAvailable = Boolean(event.detail?.available);
      if (!state.originalPreviewAvailable && state.ui.originalCheckbox) state.ui.originalCheckbox.checked = false;
      syncOriginalPreviewSource();
    });
    window.addEventListener("mobibard:original-preview-state", event => {
      const active = Boolean(event.detail?.active) && state.originalPreviewAvailable;
      state.originalPreview = active;
      if (state.ui.originalCheckbox) {
        state.ui.originalCheckbox.checked = active;
        state.ui.originalCheckbox.setAttribute("aria-checked", active ? "true" : "false");
      }
      state.ui.previewBlock?.classList.toggle("is-original-preview", active);
      // 원본 재생 중에는 채널 음소거를 쓸 수 없다(원본은 채널로 나뉘지 않음).
      const muteButton = $("muteControlButton");
      if (muteButton) {
        muteButton.disabled = active;
        muteButton.classList.toggle("is-disabled", active);
        if (active) {
          const popover = $("muteControlPopover");
          if (popover && !popover.hidden) { popover.hidden = true; muteButton.setAttribute("aria-expanded", "false"); }
        }
      }
    });
    window.addEventListener("mobibard:midi-quantize-state", event => {
      state.midiQuantizeAvailable = Boolean(event.detail?.available);
      state.midiQuantizeDivision = Number(event.detail?.division) === 32 ? 32 : 64;
      if (Array.isArray(event.detail?.channels)) {
        state.midiChannelQuantize = event.detail.channels.slice(0, PART_SLOT_MAX).map(normalizeQuantizeChoice);
        if (!state.channelOptionsDirty) state.quantizeDraft = state.midiChannelQuantize.slice();
      }
      if (Array.isArray(event.detail?.slur)) {
        state.midiChannelSlur = normalizeSlurList(event.detail.slur);
        if (!state.channelOptionsDirty) state.slurDraft = normalizeSlurList(state.midiChannelSlur);
      }
      syncMidiQuantizeControl();
      syncSlurControls();
    });
    window.addEventListener("mobibard:localechange", updateLocalText);
    $("mainMml")?.addEventListener("input", event => {
      if (!state.applying) {
        state.manualEdited = true;
        invalidateCopySplitPlan();
        if (event.isTrusted) markPlayerEdited();
      }
      scheduleChannelCountsUpdate();
      scheduleCopyRowsRender();
      scheduleSessionPersist();
    });
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      $(`part${index}`)?.addEventListener("input", event => {
        if (!state.applying && event.isTrusted) markPlayerEdited();
        scheduleChannelCountsUpdate();
        scheduleCopyRowsRender();
        scheduleSessionPersist();
      });
    }
    window.addEventListener("resize", syncPlaybackChannelPlacement, { passive: true });
    window.addEventListener("pagehide", () => { if (state.sessionHasUserEdit && state.sourceMml) void persistLastPlayerSession(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && state.sessionHasUserEdit && state.sourceMml) void persistLastPlayerSession();
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      if (document.querySelector(".wb13-modal-confirm:not([hidden])")) return;
      const panel = [...state.openPanels].reverse().find(item => item.open && !item.hidden);
      if (!panel) return;
      const cancel = new Event("cancel", { cancelable: true });
      if (panel.dispatchEvent(cancel)) panel.close("escape");
    }, true);
  }

  /* PlayerUi v9: immediate source-based options, compact metrics, and cached transforms. */
  function wb9NumberControl({ min, max, step = 1, value, suffix = "", label = "", onChange }) {
    const wrap = el("div", "wb9-number-control");
    const numericStep = Math.max(Number.EPSILON, Number(step) || 1);
    const decimals = String(numericStep).includes(".") ? String(numericStep).split(".")[1].length : 0;
    let current = Number(value) || 0;
    const input = el("input", "wb4-number wb9-number-input", {
      type: "number", min, max, step: numericStep, value: current,
      "aria-label": label || undefined
    });
    const buttonWrap = el("div", "wb9-number-step-buttons");
    const up = el("button", "wb9-number-step is-up", {
      type: "button", text: "▲",
      "aria-label": t("increaseValue", [label || t("promptValue")])
    });
    const down = el("button", "wb9-number-step is-down", {
      type: "button", text: "▼",
      "aria-label": t("decreaseValue", [label || t("promptValue")])
    });
    const suffixNode = suffix ? el("span", "wb4-number-suffix wb9-number-suffix", { text: suffix }) : null;
    const normalize = raw => {
      let next = Number(raw);
      if (!Number.isFinite(next)) next = current;
      next = Math.max(Number(min), Math.min(Number(max), next));
      next = Math.round(next / numericStep) * numericStep;
      return Number(next.toFixed(decimals));
    };
    const format = next => decimals > 0 ? Number(next).toFixed(decimals).replace(/\.0+$/, "") : String(Math.round(next));
    const syncButtons = () => {
      up.disabled = current >= Number(max);
      down.disabled = current <= Number(min);
    };
    const setValue = (raw, { silent = true, mixed = false } = {}) => {
      const next = normalize(raw);
      current = next;
      input.value = mixed ? "" : format(next);
      input.placeholder = mixed ? t("mixedValues") : "";
      wrap.dataset.mixed = mixed ? "true" : "false";
      syncButtons();
      if (!silent && !mixed) onChange(next);
    };
    const stepBy = direction => {
      const base = input.value === "" ? current : Number(input.value);
      setValue(base + numericStep * direction, { silent: false });
      input.focus();
    };
    up.addEventListener("click", () => stepBy(1));
    down.addEventListener("click", () => stepBy(-1));
    input.addEventListener("change", () => setValue(input.value, { silent: false }));
    input.addEventListener("blur", () => setValue(input.value, { silent: true }));
    wrap.setValue = setValue;
    wrap.setSuffix = text => {
      if (suffixNode) suffixNode.textContent = String(text ?? "");
    };
    wrap._input = input;
    wrap._suffix = suffixNode;
    buttonWrap.append(up, down);
    wrap.append(input, buttonWrap);
    if (suffixNode) wrap.append(suffixNode);
    setValue(current);
    return wrap;
  }

  function scheduleCopyRowsRender() {
    state.copyDirty = true;
    if (state.copyRenderFrame) cancelAnimationFrame(state.copyRenderFrame);
    state.copyRenderFrame = requestAnimationFrame(() => {
      state.copyRenderFrame = 0;
      if (!state.copyDirty) return;
      state.copyDirty = false;
      renderCopyRows();
    });
  }

  function getRestRemovalCounts(mode) {
    if (!state.sourceMml || mode === "keep") return Array.from({ length: PART_SLOT_MAX }, () => 0);
    if (state.metricsCache.sourceVersion !== state.sourceVersion) {
      state.metricsCache.sourceVersion = state.sourceVersion;
      state.metricsCache.restInput = "";
      state.metricsCache.rest = new Map();
    }
    if (state.metricsCache.rest.has(mode)) return state.metricsCache.rest.get(mode);
    const metricInput = state.metricsCache.restInput || state.sourceMml;
    let counts = Array.from({ length: PART_SLOT_MAX }, () => 0);
    try {
      const result = window.MabiOptimizer?.countShortRestsMml?.(metricInput, {
        partCount: partSlots(),
        all: mode === "all",
        denom: mode === "all" ? 64 : (/^d\d+$/.test(String(mode)) ? String(mode) : Number(mode))
      });
      counts = Array.from({ length: PART_SLOT_MAX }, (_, index) => Math.max(0, Number(result?.counts?.[index]) || 0));
    } catch (_) {}
    state.metricsCache.rest.set(mode, counts);
    return counts;
  }

  function getNoteMetricStats(source) {
    const input = String(source || "");
    if (state.metricsCache.noteStatsSource === input && state.metricsCache.noteStats.length === partSlots()) return state.metricsCache.noteStats;
    const parts = normalizeMainToParts(input);
    const stats = parts.map((part, index) => {
      if (!part) return { total: 0, volumeCounts: [], minMidi: null, maxMidi: null };
      try {
        const notes = window.MabiMml?.parseMmlPart?.(part, index)?.notes || [];
        const volumes = new Map();
        let minMidi = Infinity;
        let maxMidi = -Infinity;
        for (const note of notes) {
          const volume = Math.max(0, Math.min(15, Math.round(Number(note?.volume ?? 8))));
          volumes.set(volume, (volumes.get(volume) || 0) + 1);
          const midi = Math.max(0, Math.min(127, Math.round(Number(note?.midi) || 0)));
          minMidi = Math.min(minMidi, midi);
          maxMidi = Math.max(maxMidi, midi);
        }
        return {
          total: notes.length,
          volumeCounts: [...volumes.entries()],
          minMidi: Number.isFinite(minMidi) ? minMidi : null,
          maxMidi: Number.isFinite(maxMidi) ? maxMidi : null
        };
      } catch (_) {
        return { total: 0, volumeCounts: [], minMidi: null, maxMidi: null };
      }
    });
    state.metricsCache.noteStatsSource = input;
    state.metricsCache.noteStats = stats;
    return stats;
  }

  function getVolumeDistributions() {
    const source = String($("mainMml")?.value || "");
    const draft = ensureChannelDraft().channels;
    const adjustments = draft.map((channel, index) => Number(channel.volumeDelta || 0) - Number(state.options.channels[index]?.volumeDelta || 0));
    const fixed = draft.map(channel => channel.volumeFixed == null ? "keep" : String(channel.volumeFixed));
    const cacheKey = `${source}
#draft-volume:${adjustments.join(",")}
#draft-fixed:${fixed.join(",")}`;
    if (state.metricsCache.volumeSource === cacheKey && state.metricsCache.volume.length === partSlots()) return state.metricsCache.volume;
    // V0 노트가 있는 곡에서 볼륨을 고치는 중이면 볼륨 조절 전 MML에서 센다(조절한 결과만 보면 원래 V0이던 노트를 가려낼 수 없다).
    const applied = state.options.channels;
    const pendingVolume = draft.some((channel, index) => adjustments[index] !== 0 || (channel.volumeFixed ?? null) !== (applied[index]?.volumeFixed ?? null));
    const fromStage = pendingVolume && /v0(?!\d)/i.test(state.volumeStageInput || "");
    const baseStats = getNoteMetricStats(fromStage ? state.volumeStageInput : source);
    const rows = baseStats.map((stats, index) => {
      if (!stats?.total) return { total: 0, items: [] };
      const counts = new Map();
      const fixedVolume = draft[index]?.volumeFixed;
      if (fixedVolume != null) {
        const target = Math.max(1, Math.min(15, Math.round(Number(fixedVolume) || 1)));
        for (const [baseVolume, count] of stats.volumeCounts || []) {
          const volume = target;
          counts.set(volume, (counts.get(volume) || 0) + Number(count || 0));
        }
      } else {
        const delta = fromStage ? Number(draft[index]?.volumeDelta || 0) : (adjustments[index] || 0);
        for (const [baseVolume, count] of stats.volumeCounts || []) {
          const sourceVolume = Math.max(0, Math.min(15, Math.round(Number(baseVolume) || 0)));
          const volume = sourceVolume === 0
            ? Math.max(0, Math.min(15, Math.round(delta)))
            : Math.max(1, Math.min(15, Math.round(sourceVolume + delta)));
          counts.set(volume, (counts.get(volume) || 0) + Number(count || 0));
        }
      }
      return {
        total: stats.total,
        items: [...counts.entries()].sort((a, b) => b[0] - a[0]).map(([volume, count]) => ({ volume, count }))
      };
    });
    state.metricsCache.volumeSource = cacheKey;
    state.metricsCache.volume = rows;
    return rows;
  }

  function getOctaveRanges() {
    const source = String($("mainMml")?.value || "");
    const baseStats = getNoteMetricStats(source);
    const draft = ensureChannelDraft().channels;
    return baseStats.map((stats, index) => {
      if (!stats?.total || stats.minMidi == null || stats.maxMidi == null) return null;
      const delta = (Number(draft[index]?.octaveDelta) || 0) - (Number(state.options.channels[index]?.octaveDelta) || 0);
      const minMidi = Math.max(0, Math.min(127, Math.round(stats.minMidi + delta * 12)));
      const maxMidi = Math.max(0, Math.min(127, Math.round(stats.maxMidi + delta * 12)));
      return {
        min: Math.max(0, Math.min(9, Math.floor(minMidi / 12) - 1)),
        max: Math.max(0, Math.min(9, Math.floor(maxMidi / 12) - 1)),
        count: stats.total
      };
    });
  }

  function renderOctaveRange(node, range) {
    if (!node) return;
    node.textContent = range ? `O${range.min} – O${range.max}` : t("noNotes");
    node.classList.toggle("is-empty", !range);
  }

  function setCountBadge(node, count) {
    if (!node) return;
    node.dataset.count = String(Math.max(0, Number(count) || 0));
    node.textContent = t("itemCount", [Math.max(0, Number(count) || 0).toLocaleString(document.documentElement.lang || undefined)]);
  }

  function renderVolumeChips(node, items) {
    if (!node) return;
    node.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    if (!values.length) {
      node.append(el("span", "wb9-volume-chip is-empty", { text: "V-" }));
      return;
    }
    values.forEach(({ volume, count }) => node.append(el("span", "wb9-volume-chip", {
      text: `V${volume} × ${Number(count).toLocaleString(document.documentElement.lang || undefined)}`
    })));
  }

  function updateOptionMetrics() {
    if (!state.ui.featurePanels || !isChannelWorkspaceTab()) return;
    if (state.activeOptionFeature === "rest") {
      const channelCounts = ensureChannelDraft().channels.map((channel, index) => getRestRemovalCounts(channel.restMode)[index] || 0);
      setCountBadge(state.ui.restBatchMetric, channelCounts.reduce((sum, count) => sum + count, 0));
      (state.ui.restMetricNodes || []).forEach((node, index) => setCountBadge(node, channelCounts[index]));
      return;
    }
    if (state.activeOptionFeature === "volume") {
      const rows = getVolumeDistributions();
      rows.forEach((row, index) => {
        const metric = state.ui.volumeMetricNodes?.[index];
        renderVolumeChips(metric?.detail, row.items);
      });
      return;
    }
    if (state.activeOptionFeature === "octave") {
      const ranges = getOctaveRanges();
      (state.ui.octaveMetricNodes || []).forEach((node, index) => renderOctaveRange(node, ranges[index]));
      const valid = ranges.filter(Boolean);
      renderOctaveRange(state.ui.octaveBatchMetric, valid.length ? {
        min: Math.min(...valid.map(item => item.min)),
        max: Math.max(...valid.map(item => item.max))
      } : null);
    }
  }

  function scheduleOptionMetricsUpdate() {
    state.metricsDirty = true;
    if (!isChannelWorkspaceTab()) return;
    if (state.metricsIdleHandle) {
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(state.metricsIdleHandle);
      else clearTimeout(state.metricsIdleHandle);
    }
    const run = () => {
      state.metricsIdleHandle = 0;
      if (!state.metricsDirty || !isChannelWorkspaceTab()) return;
      state.metricsDirty = false;
      updateOptionMetrics();
    };
    state.metricsIdleHandle = typeof requestIdleCallback === "function"
      ? requestIdleCallback(run, { timeout: 180 })
      : window.setTimeout(run, 50);
  }

  function syncFeatureBatchState(feature) {
    if (feature === "volume") {
      syncVolumeModeControls();
      return;
    }
    const refs = state.ui.featureControls?.[feature];
    if (!refs) return;
    const getter = feature === "rest" ? channel => channel.restMode : channel => channel.octaveDelta;
    const values = ensureChannelDraft().channels.map(getter);
    const value = { value: values[0], mixed: values.some(item => String(item) !== String(values[0])) };
    refs.batch?.setValue(value.value, { mixed: value.mixed });
  }

  function wb9OptionListRow({ index = -1, control, metric = null, extraClass = "", metricPlacement = "after" }) {
    const row = el("div", `wb8-option-list-row wb9-option-list-row ${index < 0 ? "wb8-option-list-all wb9-option-list-all" : `wb8-option-list-channel wb8-option-list-channel-${index}`} ${extraClass}`.trim(), {
      style: index < 0 ? "--wb8-channel-color:var(--wb4-accent)" : `--wb8-channel-color:var(--part${index})`
    });
    const label = el("div", "wb8-option-list-label wb9-option-list-label");
    const labelText = el("strong", "wb9-option-channel-name", {
      text: index < 0 ? t("applyAll") : channelLabel(index),
      "data-wb8-channel-index": index
    });
    label.append(labelText);
    const body = el("div", "wb8-option-list-control wb9-option-list-control");
    if (metricPlacement === "top") {
      const metricRow = el("div", "wb13-option-metric-top");
      if (metric?.badge) metricRow.append(metric.badge);
      if (metric?.detail) metricRow.append(metric.detail);
      if (metricRow.childNodes.length) row.append(metricRow);
      if (control) body.append(control);
      row.append(label, body);
      return row;
    }
    if (metricPlacement === "above") {
      const metricRow = el("div", "wb13-option-metric-above");
      if (metric?.badge) metricRow.append(metric.badge);
      if (metric?.detail) metricRow.append(metric.detail);
      if (metricRow.childNodes.length) body.append(metricRow);
      if (control) body.append(control);
      row.append(label, body);
      return row;
    }
    if (metric?.badge) label.append(metric.badge);
    if (control) body.append(control);
    row.append(label, body);
    if (metric?.detail) row.append(metric.detail);
    return row;
  }

  function restDefinitions() {
    return [["keep", t("keep")], ["64", t("rest64")], ["32", t("rest32")], ["d32", "." + t("rest32")], ["16", t("rest16")], ["d16", "." + t("rest16")], ["8", t("rest8")], ["d8", "." + t("rest8")], ["4", t("rest4")], ["all", t("all")]];
  }

  function buildRestFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb8-rest-feature wb9-rest-feature", { role: "tabpanel", "data-option-feature-panel": "rest" });
    const channels = ensureChannelDraft().channels;
    state.ui.restMetricNodes = [];
    state.ui.featureControls.rest = { channels: [] };
    const common = commonValue(channel => channel.restMode);
    const batch = notchSlider(restDefinitions(), common.value, value => {
      channels.forEach(channel => { channel.restMode = value; });
      state.ui.featureControls.rest.channels.forEach(control => control.setValue(value));
      syncFeatureBatchState("rest");
      markChannelOptionsDirty();
      scheduleOptionMetricsUpdate();
    }, "wb9-rest-buttons wb9-rest-buttons-batch wb17-rest-notch");
    batch.setValue(common.value, { mixed: common.mixed });
    state.ui.featureControls.rest.batch = batch;
    state.ui.restBatchMetric = el("span", "wb9-option-count", { text: t("restRemovedNone") });
    panel.append(wb9OptionListRow({ index: -1, control: batch, metric: { badge: state.ui.restBatchMetric } }));
    channels.forEach((channel, index) => {
      const control = notchSlider(restDefinitions(), channel.restMode, value => {
        channel.restMode = value;
        syncFeatureBatchState("rest");
        markChannelOptionsDirty();
        scheduleOptionMetricsUpdate();
      }, "wb9-rest-buttons wb17-rest-notch");
      const badge = el("span", "wb9-option-count wb9-rest-count", { text: t("restRemovedNone") });
      state.ui.featureControls.rest.channels.push(control);
      state.ui.restMetricNodes.push(badge);
      panel.append(wb9OptionListRow({ index, control, metric: { badge } }));
    });
    return panel;
  }

  function volumeModeOf(channel) {
    return channel?.volumeFixed == null ? "original" : "fixed";
  }

  function wb16VolumeModeButton(initialMode, onChange) {
    const button = el("button", "wb4-segment wb16-volume-mode-button", { type: "button" });
    let mode = initialMode === "fixed" ? "fixed" : "original";
    let mixed = false;
    const render = () => {
      button.dataset.mode = mixed ? "mixed" : mode;
      // Visual treatment is intentionally inverted: Original uses the accented/selected
      // appearance while Fixed uses the quieter button appearance. The mode behavior itself
      // is unchanged.
      button.classList.toggle("active", !mixed && mode === "original");
      button.classList.toggle("is-mixed", mixed);
      button.textContent = mixed ? t("volumeModeMixed") : (mode === "fixed" ? t("volumeFixedMode") : t("volumeOriginal"));
      button.setAttribute("aria-pressed", !mixed && mode === "original" ? "true" : "false");
      const helpKey = mixed ? "volumeModeMixedHelp" : (mode === "fixed" ? "volumeFixedModeHelp" : "volumeOriginalHelp");
      const help = t(helpKey);
      button.title = help;
      button.setAttribute("aria-label", help);
    };
    button.setMode = (nextMode, { silent = true, isMixed = false } = {}) => {
      mixed = Boolean(isMixed);
      if (!mixed) mode = nextMode === "fixed" ? "fixed" : "original";
      render();
      if (!silent && !mixed) onChange(mode);
    };
    button.addEventListener("click", () => {
      const next = mixed ? "fixed" : (mode === "fixed" ? "original" : "fixed");
      button.setMode(next, { silent: false });
    });
    button.refreshText = render;
    render();
    return button;
  }

  function wb16VolumeOptionListRow({ index = -1, control, metric = null }) {
    const row = el("div", `wb8-option-list-row wb9-option-list-row wb16-volume-row ${index < 0 ? "wb8-option-list-all wb9-option-list-all wb16-volume-batch-row" : `wb8-option-list-channel wb8-option-list-channel-${index} wb13-volume-metric-row`}`.trim(), {
      style: index < 0 ? "--wb8-channel-color:var(--wb4-accent)" : `--wb8-channel-color:var(--part${index})`
    });
    if (metric?.badge || metric?.detail) {
      const metricRow = el("div", "wb13-option-metric-top wb16-volume-metric-top");
      if (metric.badge) metricRow.append(metric.badge);
      if (metric.detail) metricRow.append(metric.detail);
      row.append(metricRow);
    }
    const label = el("div", "wb8-option-list-label wb9-option-list-label");
    label.append(el("strong", "wb9-option-channel-name", {
      text: index < 0 ? t("applyAll") : channelLabel(index),
      "data-wb8-channel-index": index
    }));
    const body = el("div", "wb8-option-list-control wb9-option-list-control wb16-volume-slider-cell");
    body.append(control.slider);
    row.append(label, control.modeButton, body);
    return row;
  }

  function syncVolumeModeControls() {
    const refs = state.ui.featureControls?.volume;
    if (!refs) return;
    const channels = ensureChannelDraft().channels;
    refs.channels?.forEach((control, index) => control?.sync?.(channels[index]));
    if (!refs.batch) return;
    const modes = channels.map(volumeModeOf);
    const mixedMode = modes.some(mode => mode !== modes[0]);
    if (mixedMode) {
      refs.batch.setMixedMode?.();
      return;
    }
    const fixed = modes[0] === "fixed";
    const values = channels.map(channel => fixed ? Number(channel.volumeFixed) : Number(channel.volumeDelta) || 0);
    const mixedValue = values.some(value => String(value) !== String(values[0]));
    refs.batch.syncMode?.(fixed ? "fixed" : "original", values[0], mixedValue);
  }

  function buildVolumeFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb8-volume-feature wb9-volume-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "volume" });
    const channels = ensureChannelDraft().channels;
    state.ui.volumeMetricNodes = [];
    state.ui.volumeBatchMetric = null;
    state.ui.featureControls.volume = { channels: [] };

    const makeCombinedControl = (channel, index) => {
      const isBatch = index < 0;
      let lastFixedValue = channel?.volumeFixed == null ? 10 : Math.max(1, Math.min(15, Math.round(Number(channel.volumeFixed) || 1)));
      let currentMode = volumeModeOf(channel);
      const modeButton = wb16VolumeModeButton(currentMode, nextMode => {
        if (isBatch) {
          const nextFixed = nextMode === "fixed";
          const targetValue = Math.max(1, Math.min(15, Math.round(Number(lastFixedValue) || 10)));
          channels.forEach(item => { item.volumeFixed = nextFixed ? targetValue : null; });
        } else {
          channel.volumeFixed = nextMode === "fixed" ? lastFixedValue : null;
        }
        syncVolumeModeControls();
        markChannelOptionsDirty();
        scheduleOptionMetricsUpdate();
      });

      const initialValue = currentMode === "fixed" ? lastFixedValue : (Number(channel?.volumeDelta) || 0);
      const slider = sliderNumber({
        min: currentMode === "fixed" ? 1 : -15,
        max: 15,
        step: 1,
        value: initialValue,
        onChange: value => {
          if (isBatch) {
            const modes = channels.map(volumeModeOf);
            if (modes.some(mode => mode !== modes[0])) return;
            if (modes[0] === "fixed") {
              lastFixedValue = Math.max(1, Math.min(15, Math.round(Number(value) || 1)));
              channels.forEach(item => { item.volumeFixed = lastFixedValue; });
            } else {
              channels.forEach(item => { item.volumeDelta = Math.max(-15, Math.min(15, Math.round(Number(value) || 0))); });
            }
          } else if (channel.volumeFixed != null) {
            lastFixedValue = Math.max(1, Math.min(15, Math.round(Number(value) || 1)));
            channel.volumeFixed = lastFixedValue;
          } else {
            channel.volumeDelta = Math.max(-15, Math.min(15, Math.round(Number(value) || 0)));
          }
          syncVolumeModeControls();
          markChannelOptionsDirty();
          scheduleOptionMetricsUpdate();
        }
      });

      const control = {
        modeButton,
        slider,
        sync(item) {
          currentMode = volumeModeOf(item);
          if (currentMode === "fixed") lastFixedValue = Math.max(1, Math.min(15, Math.round(Number(item.volumeFixed) || 1)));
          modeButton.setMode(currentMode);
          slider.setBounds({ min: currentMode === "fixed" ? 1 : -15, max: 15, step: 1 });
          slider.setDisabled(false);
          slider.setValue(currentMode === "fixed" ? lastFixedValue : (Number(item.volumeDelta) || 0));
        },
        syncMode(mode, value, mixedValue = false) {
          currentMode = mode === "fixed" ? "fixed" : "original";
          if (currentMode === "fixed" && !mixedValue) lastFixedValue = Math.max(1, Math.min(15, Math.round(Number(value) || 1)));
          modeButton.setMode(currentMode);
          slider.setBounds({ min: currentMode === "fixed" ? 1 : -15, max: 15, step: 1 });
          slider.setDisabled(false);
          slider.setValue(value, { mixed: mixedValue });
        },
        setMixedMode() {
          modeButton.setMode("original", { isMixed: true });
          slider.setDisabled(true);
          slider.setValue(0, { mixed: true });
        }
      };
      return control;
    };

    const batchControl = makeCombinedControl({ volumeFixed: null, volumeDelta: 0 }, -1);
    state.ui.featureControls.volume.batch = batchControl;
    panel.append(wb16VolumeOptionListRow({ index: -1, control: batchControl }));

    channels.forEach((channel, index) => {
      const control = makeCombinedControl(channel, index);
      const metric = { detail: el("div", "wb9-volume-distribution wb13-volume-channel-distribution") };
      state.ui.featureControls.volume.channels.push(control);
      state.ui.volumeMetricNodes.push(metric);
      panel.append(wb16VolumeOptionListRow({ index, control, metric }));
    });
    syncVolumeModeControls();
    return panel;
  }

  function buildOctaveFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb8-octave-feature wb9-octave-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "octave" });
    const channels = ensureChannelDraft().channels;
    state.ui.octaveMetricNodes = [];
    state.ui.featureControls.octave = { channels: [] };
    state.ui.octaveBatchMetric = el("span", "wb13-octave-range wb13-octave-range-all", { text: t("noNotes") });
    const common = commonValue(channel => channel.octaveDelta);
    const batch = sliderNumber({ min: -7, max: 7, step: 1, value: common.value, onChange: value => {
      channels.forEach(channel => { channel.octaveDelta = value; });
      state.ui.featureControls.octave.channels.forEach(control => control.setValue(value));
      syncFeatureBatchState("octave");
      markChannelOptionsDirty();
      scheduleOptionMetricsUpdate();
    }});
    batch.setValue(common.value, { mixed: common.mixed });
    state.ui.featureControls.octave.batch = batch;
    panel.append(wb9OptionListRow({ index: -1, control: batch, metric: { badge: state.ui.octaveBatchMetric } }));
    channels.forEach((channel, index) => {
      const control = sliderNumber({ min: -7, max: 7, step: 1, value: channel.octaveDelta, onChange: value => {
        channel.octaveDelta = value;
        syncFeatureBatchState("octave");
        markChannelOptionsDirty();
        scheduleOptionMetricsUpdate();
      }});
      const range = el("span", "wb13-octave-range", { text: t("noNotes"), title: t("octaveRange") });
      state.ui.featureControls.octave.channels.push(control);
      state.ui.octaveMetricNodes.push(range);
      panel.append(wb9OptionListRow({ index, control, metric: { badge: range } }));
    });
    return panel;
  }

  function wb9SetMixedToggle(toggle, values) {
    const input = toggle?._input;
    if (!input) return;
    input.checked = values.every(Boolean);
    input.indeterminate = values.some(Boolean) && !values.every(Boolean);
  }

  function setToggleDisabled(toggle, disabled, reasonKey = "") {
    if (!toggle?._input) return;
    const locked = Boolean(disabled);
    toggle._input.disabled = locked;
    toggle.classList.toggle("is-disabled", locked);
    setUnavailableReason(toggle, locked, reasonKey);
  }

  function dynamicsStrengthOptions() {
    return [["off", t("dynamicsOff")], ["light", t("light")], ["normal", t("normal")], ["strong", t("strong")]];
  }

  function syncDynamicsFeatureControls() {
    const refs = state.ui.featureControls?.dynamics;
    if (!refs) return;
    const draft = ensureChannelDraft();
    const channels = draft.channels;
    const disabled = !draft.dynamics.genre;
    if (refs.genre) refs.genre.value = draft.dynamics.genre;
    if (refs.genreLabel) refs.genreLabel.textContent = t("dynamicsGenreLabel");
    if (refs.genreDesc) {
      const key = draft.dynamics.genre ? `genreDesc_${draft.dynamics.genre}` : "genreDesc_none";
      refs.genreDesc.textContent = t(key);
    }
    const labels = Object.fromEntries(dynamicsStrengthOptions());
    const values = channels.map(channel => normalizeDynamicsStrength(channel.dynamicsStrength));
    const mixed = values.some(value => value !== values[0]);
    const relabel = seg => seg.querySelectorAll(".wb4-segment").forEach(button => { button.textContent = labels[button.dataset.value] || button.textContent; });
    if (refs.batch) {
      relabel(refs.batch);
      refs.batch.setValue(values[0], { mixed });
    }
    // 장르를 고르기 전에는 강약 버튼을 쓸 수 없다.
    const lockButtons = seg => seg.querySelectorAll(".wb4-segment").forEach(button => {
      button.disabled = disabled;
      button.setAttribute("aria-disabled", disabled ? "true" : "false");
    });
    if (refs.batch) lockButtons(refs.batch);
    refs.channels?.forEach((seg, index) => {
      relabel(seg);
      seg.setValue(values[index]);
      lockButtons(seg);
    });
    refs.panel?.classList.toggle("is-genre-unselected", disabled);
  }

  function buildDynamicsFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb9-rest-feature wb9-dynamics-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "dynamics" });
    const draft = ensureChannelDraft();
    const genre = selectControl(genreValuesWithPlaceholder(), draft.dynamics.genre, value => {
      draft.dynamics.genre = value;
      syncDynamicsFeatureControls();
      markChannelOptionsDirty();
    }, "wb9-genre-select");
    // 장르 줄: 다른 채널 줄과 같은 모양(구분 영역 없음). 콤보박스 오른쪽에 장르 설명.
    const genreRow = el("div", "wb8-option-list-row wb9-option-list-row wb8-option-list-all wb9-option-list-all wb8-option-list-wide wb9-option-list-wide wb9-dynamics-genre-row", { style: "--wb8-channel-color:var(--wb4-accent)" });
    const genreLabelWrap = el("div", "wb8-option-list-label wb9-option-list-label");
    const genreLabel = el("strong", "wb9-option-channel-name", { text: t("dynamicsGenreLabel") });
    genreLabelWrap.append(genreLabel);
    const genreBody = el("div", "wb8-option-list-control wb9-option-list-control wb9-dynamics-genre-body");
    const genreDesc = el("span", "wb9-dynamics-genre-desc", { text: t("genreDesc_none") });
    genreBody.append(genre, genreDesc);
    genreRow.append(genreLabelWrap, genreBody);
    panel.append(genreRow);

    // 강약은 버튼으로 고른다: [적용 안 함] [약하게] [보통] [강하게]
    const makeSegments = onChange => segmented(dynamicsStrengthOptions(), "normal", value => onChange(value), "wb9-rest-buttons wb9-dynamics-buttons");
    const batch = makeSegments(value => {
      draft.channels.forEach(channel => { channel.dynamicsStrength = normalizeDynamicsStrength(value); });
      syncDynamicsFeatureControls();
      markChannelOptionsDirty();
    });
    state.ui.featureControls.dynamics = { panel, genre, genreLabel, genreDesc, batch, channels: [] };
    panel.append(wb9OptionListRow({ index: -1, control: batch, extraClass: "wb8-option-list-wide wb9-option-list-wide" }));
    draft.channels.forEach((channel, index) => {
      const seg = makeSegments(value => {
        channel.dynamicsStrength = normalizeDynamicsStrength(value);
        syncDynamicsFeatureControls();
        markChannelOptionsDirty();
      });
      state.ui.featureControls.dynamics.channels.push(seg);
      panel.append(wb9OptionListRow({ index, control: seg, extraClass: "wb8-option-list-wide wb9-option-list-wide" }));
    });
    syncDynamicsFeatureControls();
    return panel;
  }

  // 소리 > 곡풍: 고르면 바로 적용한다(적용 버튼 없음).
  const KEY_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
  const keyLabel = ({ tonic, mode }) => t(mode === "minor" ? "scaleKeyMinor" : "scaleKeyMajor", [KEY_NAMES[tonic]]);
  const SCALE_GROUPS = [["basic", ["", "major", "minor"]], ["modern", ["rock", "blues", "soul", "jazz", "metal", "trot"]], ["era", ["medieval", "renaissance", "baroque", "romantic", "impression", "modern"]], ["screen", ["fantasy", "noir", "horror"]], ["folk", ["pyeongjo", "gong", "miyako", "ryukyu", "gamelan", "raga", "persian", "arab", "klezmer", "gypsy", "flamenco", "celtic"]]];
  function buildScaleFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb20-scale-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "scale" });
    const change = patch => {
      state.options.scale = { ...state.options.scale, ...patch };
      syncScaleControls();
      queueApply();
    };
    // 다른 하위 탭과 같은 줄 모양: 왼쪽 이름, 오른쪽 조작.
    const row = (key, control) => {
      const box = el("div", "wb8-option-list-row wb9-option-list-row wb8-option-list-all wb9-option-list-all wb20-scale-row", { style: "--wb8-channel-color:var(--wb4-accent)" });
      const label = el("div", "wb8-option-list-label wb9-option-list-label");
      label.append(keyedText(key, "wb9-option-channel-name", "strong"));
      const body = el("div", "wb8-option-list-control wb9-option-list-control");
      body.append(control);
      box.append(label, body);
      return box;
    };
    const buttons = [];
    const choiceRows = SCALE_GROUPS.map(([group, ids]) => {
      const choices = el("div", "wb20-scale-choices", { role: "group", "aria-label": t(`scaleGroup_${group}`) });
      ids.forEach(id => {
        const button = el("button", "wb20-scale-choice", { type: "button", "data-scale-id": id });
        button.append(el("strong"), el("span"));
        button.addEventListener("click", () => change({ id }));
        choices.append(button);
        buttons.push(button);
      });
      return row(`scaleGroup_${group}`, choices);
    });
    const keySelect = el("select", "wb4-select wb20-scale-key");
    ["auto", ...["major", "minor"].flatMap(mode => KEY_NAMES.map((_, tonic) => `${tonic}:${mode}`))].forEach(value => keySelect.append(el("option", "", { value })));
    keySelect.addEventListener("change", () => change({ key: keySelect.value }));
    const channels = state.options.scale.channels.slice();
    const targets = createTargetChannelButtons(channels, values => change({ channels: values }), "wb20-scale-targets");
    const status = el("span", "wb11-pending-apply-text");
    const hint = el("div", "wb11-pending-apply wb11-channel-apply is-idle wb20-scale-hint", { role: "status" });
    hint.append(status);
    const settings = el("div", "wb20-scale-settings");
    settings.append(row("scaleSourceKey", keySelect), row("channelApply", targets));
    panel.append(hint, ...choiceRows, settings);
    state.ui.scaleControls = { buttons, keySelect, channels, targets, status };
    syncScaleControls();
    return panel;
  }
  function syncScaleControls() {
    const ui = state.ui.scaleControls;
    if (!ui) return;
    const option = state.options.scale;
    const key = getSourceKey();
    ui.buttons.forEach(button => {
      const id = button.dataset.scaleId;
      button.children[0].textContent = t(id ? `scale_${id}` : "scaleOff");
      button.children[1].textContent = t(id ? `scaleDesc_${id}` : "scaleOffDesc");
      button.title = id && window.MabiScale ? window.MabiScale.scalePitchClasses(id, key.tonic).map(pc => KEY_NAMES[pc]).join(" ") : "";
      button.classList.toggle("active", option.id === id);
      button.setAttribute("aria-pressed", option.id === id ? "true" : "false");
    });
    [...ui.keySelect.options].forEach(item => {
      const [tonic, mode] = item.value.split(":");
      if (mode) item.textContent = keyLabel({ tonic: Number(tonic), mode });
      else { const found = getDetectedKey(); item.textContent = found ? t("scaleKeyAuto", [keyLabel(found)]) : t("scaleKeyAutoNone"); }
    });
    ui.keySelect.value = option.key;
    ui.keySelect.setAttribute("aria-label", t("scaleSourceKey"));
    option.channels.forEach((on, index) => { ui.channels[index] = on; });
    const skip = getScaleSkipMask();
    ui.targets.sync();
    ui.targets._buttons.forEach((button, index) => {
      setUnavailableReason(button, skip[index], "scaleDrumLocked");
      if (skip[index]) { button.classList.remove("active"); button.classList.add("is-inactive"); button.setAttribute("aria-pressed", "false"); }
      else button.title = channelLabel(index);
    });
    const lines = [];
    if (!option.id) lines.push(t("idleScale"));
    else lines.push(t(`scale_${option.id}`), t("scaleChanged", [Number(state.scaleChangedNotes || 0).toLocaleString(document.documentElement.lang || undefined)]));
    const drums = skip.slice(0, partSlots()).map((on, index) => (on ? channelLabel(index) : "")).filter(Boolean);
    if (drums.length) lines.push(t("scaleDrumKept", [drums.join(" · ")]));
    ui.status.textContent = lines.join("  ·  ");
  }

  // 소리 > 주법: 고르면 바로 적용한다(적용 버튼 없음).
  function buildTechniqueFeaturePanel() {
    const panel = el("section", "wb8-feature-panel wb9-feature-panel wb20-scale-feature wb21-technique-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": "technique" });
    const status = el("span", "wb11-pending-apply-text");
    const hint = el("div", "wb11-pending-apply wb11-channel-apply is-idle wb20-scale-hint", { role: "status" });
    hint.append(status);
    panel.append(hint);
    const items = {};
    TECHNIQUES.forEach(([name, modes]) => {
      const change = patch => {
        state.options.technique = { ...state.options.technique, [name]: { ...state.options.technique[name], ...patch } };
        syncTechniqueControls();
        queueApply();
      };
      const row = el("div", "wb8-option-list-row wb9-option-list-row wb8-option-list-all wb9-option-list-all wb20-scale-row wb21-technique-row", { style: "--wb8-channel-color:var(--wb4-accent)" });
      const label = el("div", "wb8-option-list-label wb9-option-list-label wb21-technique-label");
      const count = el("span", "wb9-option-count wb21-technique-count");
      label.append(keyedText(`technique_${name}`, "wb9-option-channel-name", "strong"), keyedText(`techniqueDesc_${name}`, "wb21-technique-desc"), count);
      const body = el("div", "wb8-option-list-control wb9-option-list-control wb21-technique-body");
      const choices = el("div", "wb20-scale-choices wb21-technique-choices", { role: "group" });
      const buttons = ["", ...modes].map(mode => {
        const button = el("button", "wb20-scale-choice", { type: "button", "data-technique-mode": mode });
        button.append(el("strong"), el("span"));
        button.addEventListener("click", () => change({ mode }));
        choices.append(button);
        return button;
      });
      const channels = state.options.technique[name].channels.slice();
      const targets = createTargetChannelButtons(channels, values => change({ channels: values }), "wb20-scale-targets");
      body.append(choices, targets);
      row.append(label, body);
      panel.append(row);
      items[name] = { row, choices, buttons, channels, targets, count };
    });
    state.ui.techniqueControls = { items, status };
    syncTechniqueControls();
    return panel;
  }
  function syncTechniqueControls() {
    const ui = state.ui.techniqueControls;
    if (!ui) return;
    const locale = document.documentElement.lang || undefined;
    const skip = getScaleSkipMask();
    const result = state.techniqueResult;
    TECHNIQUES.forEach(([name]) => {
      const item = ui.items[name];
      const option = state.options.technique[name];
      item.choices.setAttribute("aria-label", t(`technique_${name}`));
      item.buttons.forEach(button => {
        const mode = button.dataset.techniqueMode;
        button.children[0].textContent = t(mode ? `technique_${name}_${mode}` : "dynamicsOff");
        button.children[1].textContent = t(mode ? `techniqueDesc_${name}_${mode}` : "scaleOffDesc");
        button.classList.toggle("active", option.mode === mode);
        button.setAttribute("aria-pressed", option.mode === mode ? "true" : "false");
      });
      option.channels.forEach((on, index) => { item.channels[index] = on; });
      item.targets.sync();
      item.targets._buttons.forEach((button, index) => {
        setUnavailableReason(button, skip[index], "techniqueDrumLocked");
        if (skip[index]) { button.classList.remove("active"); button.classList.add("is-inactive"); button.setAttribute("aria-pressed", "false"); }
        else button.title = channelLabel(index);
      });
      item.row.classList.toggle("is-off", !option.mode);
      item.count.hidden = !option.mode;
      item.count.textContent = option.mode ? t(`techniqueCount_${name}`, [Number(result?.[name] || 0).toLocaleString(locale)]) : "";
    });
    const lines = [];
    if (!TECHNIQUES.some(([name]) => state.options.technique[name].mode)) lines.push(t("idleTechnique"));
    else {
      const added = Number(result?.addedChars || 0);
      lines.push(t("techniqueChars", [`${added < 0 ? "-" : "+"}${Math.abs(added).toLocaleString(locale)}`]));
    }
    const drums = skip.slice(0, partSlots()).map((on, index) => (on ? channelLabel(index) : "")).filter(Boolean);
    if (drums.length) lines.push(t("scaleDrumKept", [drums.join(" · ")]));
    ui.status.textContent = lines.join("  ·  ");
  }

  // 노트 → 소리 → 볼륨 순서로 이어 붙인 하위 탭 목록에서 한 칸 옮긴다.
  function subtabSequence() {
    return ["note", "sound", "volume"].flatMap(tab => OPTION_FEATURE_GROUPS[tab].map(feature => [tab, feature]));
  }
  function currentSubtabIndex() {
    return subtabSequence().findIndex(([tab, feature]) => tab === state.activeWorkspaceTab && feature === state.activeOptionFeature);
  }
  function stepOptionFeature(dir) {
    const list = subtabSequence();
    const index = currentSubtabIndex();
    const target = list[index + dir];
    if (index < 0 || !target) return;
    const [tab, feature] = target;
    if (tab === state.activeWorkspaceTab) { activateOptionFeature(feature); return; }
    state.activeFeatureByTab = { ...state.activeFeatureByTab, [tab]: feature };
    activateWorkspaceTab(tab);
  }
  function syncSubtabNav() {
    const prev = state.ui.subtabNavPrev, next = state.ui.subtabNavNext;
    if (!prev || !next) return;
    const list = subtabSequence();
    const index = currentSubtabIndex();
    const label = item => item ? t(state.ui.subtabFeatureKeyOf?.[item[1]] || item[1]) : "";
    [[prev, list[index - 1]], [next, list[index + 1]]].forEach(([button, item]) => {
      button.disabled = index < 0 || !item;
      button.title = label(item);
      button.setAttribute("aria-label", button.title || button.textContent);
    });
  }

  function activateOptionFeature(name) {
    const group = OPTION_FEATURE_GROUPS[state.activeWorkspaceTab] || OPTION_FEATURE_GROUPS.note;
    const next = group.includes(name) ? name : group[0];
    state.activeOptionFeature = next;
    if (OPTION_FEATURE_GROUPS[state.activeWorkspaceTab]) {
      state.activeFeatureByTab = { ...state.activeFeatureByTab, [state.activeWorkspaceTab]: next };
    }
    if (next === "track") scheduleTrimRender();
    if (state.ui.workspacePanels && state.activeWorkspaceTab !== "code") {
      state.ui.workspacePanels.instrument.hidden = next !== "instrument";
      state.ui.workspacePanels.channel.hidden = next === "instrument";
      if (next === "instrument") updateMidiChannelFilter();
    }
    state.ui.featureTabs?.forEach(button => {
      button.hidden = !group.includes(button.dataset.optionFeature);
      const active = button.dataset.optionFeature === next;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    });
    state.ui.featurePanels?.forEach(panel => { panel.hidden = panel.dataset.optionFeaturePanel !== next; });
    syncSubtabNav();
    if (next === "rest" || next === "volume" || next === "octave") scheduleOptionMetricsUpdate();
    // 양자화·간소화는 채널 초안과 무관한 전체 옵션이라 적용 막대를 숨긴다.
    if (state.ui.channelApplyBar) state.ui.channelApplyBar.hidden = next === "track" || next === "scale" || next === "technique";
    scheduleSessionPersist();
    setChannelOptionsDirty(Boolean(state.channelOptionsDirty));
  }

  function buildChannelOptionsWorkspacePanel() {
    const panel = el("section", "wb6-workspace-panel wb6-channel-options-panel wb8-channel-options-panel wb9-channel-options-panel", {
      role: "tabpanel",
      "data-workspace-panel": "channel",
      hidden: true
    });
    const definitions = [
      ["track", "trackFeature"], ["quantize", "quantize"], ["rest", "rest"],
      ["instrument", "instrumentFeature"], ["slur", "slur"], ["technique", "techniqueFeature"], ["octave", "octave"], ["scale", "scaleFeature"],
      ["simplify", "simplify"], ["volume", "volumeAdjust"], ["dynamics", "dynamics"]
    ];
    const tabs = el("div", "wb8-feature-tabs wb9-feature-tabs wb16-subtabs", { role: "tablist" });
    state.ui.featureTabBar = tabs;
    state.ui.featureTabs = [];
    definitions.forEach(([name, key], index) => {
      const button = el("button", "wb8-feature-tab wb9-feature-tab", {
        type: "button",
        role: "tab",
        text: t(key),
        "data-option-feature": name,
        "data-wb8-feature-key": key,
        "aria-selected": index === 0 ? "true" : "false",
        tabindex: index === 0 ? "0" : "-1"
      });
      button.addEventListener("click", () => activateOptionFeature(name));
      tabs.append(button);
      state.ui.featureTabs.push(button);
    });
    // 하위 탭 좌우 이동 버튼(시험): 노트 · 소리 · 볼륨의 하위 탭을 한 줄로 이어 보고, 끝에 닿으면 이웃 상위 탭으로 넘어간다.
    const featureKeyOf = Object.fromEntries(definitions);
    const makeNav = (dir) => {
      const nav = el("button", `wb17-subtab-nav wb17-subtab-nav-${dir < 0 ? "prev" : "next"}`, { type: "button", text: dir < 0 ? "‹" : "›" });
      nav.addEventListener("click", () => stepOptionFeature(dir));
      return nav;
    };
    state.ui.subtabNavPrev = makeNav(-1);
    state.ui.subtabNavNext = makeNav(1);
    state.ui.subtabFeatureKeyOf = featureKeyOf;
    tabs.classList.add("wb17-has-nav");
    tabs.prepend(state.ui.subtabNavPrev);
    tabs.append(state.ui.subtabNavNext);
    state.ui.featureControls = {};
    state.ui.channelPanels = [];
    const commonFeaturePanel = (name, content) => {
      const featurePanel = el("section", "wb8-feature-panel wb9-feature-panel wb6-global-panel wb16-common-feature", { role: "tabpanel", hidden: true, "data-option-feature-panel": name });
      featurePanel.append(content);
      return featurePanel;
    };
    state.ui.featurePanels = [
      commonFeaturePanel("track", state.ui.commonGroups.track),
      buildVolumeSimplifyFeaturePanel(),
      buildVolumeFeaturePanel(),
      buildDynamicsFeaturePanel(),
      buildQuantizeFeaturePanel(),
      buildRestFeaturePanel(),
      buildOctaveFeaturePanel(),
      buildTechniqueFeaturePanel(),
      buildScaleFeaturePanel(),
      buildSlurFeaturePanel()
    ];
    state.ui.channelApplyBar = el("div", "wb11-pending-apply wb11-channel-apply", {
      role: "status",
      "aria-live": "polite"
    });
    state.ui.channelApplyBar.classList.add("is-idle");
    const channelCancelButton = el("button", "wb11-cancel-button", {
      type: "button",
      text: t("cancel"),
      "data-wb4-text": "cancel"
    });
    const channelApplyButton = el("button", "wb11-apply-button", {
      type: "button",
      text: t("apply"),
      "data-wb4-text": "apply"
    });
    channelCancelButton.addEventListener("click", cancelChannelOptionsDraft);
    channelApplyButton.addEventListener("click", applyChannelOptionsDraft);
    const channelPendingActions = el("div", "wb11-pending-actions");
    channelPendingActions.append(channelCancelButton, channelApplyButton);
    state.ui.channelCancelButton = channelCancelButton;
    state.ui.channelApplyButton = channelApplyButton;
    state.ui.channelApplyText = keyedText("idleRest", "wb11-pending-apply-text");
    channelCancelButton.tabIndex = -1;
    channelApplyButton.tabIndex = -1;
    state.ui.channelApplyBar.append(state.ui.channelApplyText, channelPendingActions);
    panel.append(state.ui.channelApplyBar, ...state.ui.featurePanels);
    requestAnimationFrame(() => { if (isChannelWorkspaceTab()) activateOptionFeature(state.activeOptionFeature); });
    return panel;
  }

  // 음소거 버튼 묶음(모두 · 멜 · 1~5, 병렬이면 B 줄까지)은 "🔊 채널" 메뉴(볼륨 왼쪽)의 펼침 창 안에 둔다.
  function syncPlaybackChannelPlacement() {
    const channels = state.ui.playbackChannels;
    if (!channels) return;
    const popover = $("muteControlPopover");
    if (popover && channels.parentElement !== popover) popover.append(channels);
    else if (!popover && state.ui.playbackTransportActions && channels.parentElement !== state.ui.playbackTransportActions) state.ui.playbackTransportActions.append(channels);
    syncMuteControlLabel();
  }
  // "채널" 글자: 조금 길면 작은 글씨, 많이 길면 "Ch"로 줄여 다른 메뉴 버튼과 폭을 맞춘다.
  function syncMuteControlLabel() {
    const label = $("muteControlLabel");
    if (!label) return;
    const text = t("muteChannels");
    const length = Array.from(text).length;
    label.textContent = length > 6 ? "Ch" : text;
    label.classList.toggle("is-long", length > 3 && length <= 6);
    const button = $("muteControlButton");
    if (button) button.setAttribute("aria-label", text);
  }

  function buildPreviewBlock(canvas) {
    const block = el("section", "wb4-block wb4-preview-block wb6-preview-block wb8-preview-block wb9-preview-block");
    state.ui.previewBlock = block;
    const transport = playLayout.querySelector(".transport-row");
    const seek = playLayout.querySelector(".seek-row");
    const piano = $("pianoRoll");
    const play = $("playToggleBtn");
    const rewind = $("rewindBtn");
    const playInfo = $("playInfo");
    const loopInput = $("loopPlayback");
    const loopLabel = loopInput?.closest("label");
    const quickControls = transport?.querySelector(".quick-controls");
    const transportActions = transport?.querySelector(".transport-actions");
    const soundButton = $("partSoundBtn");
    const speedWrap = $("speedControlButton")?.closest(".compact-control-wrap");
    const volumeWrap = $("volumeControlButton")?.closest(".compact-control-wrap");

    if (play) {
      play.removeAttribute("data-i18n");
      play.innerHTML = '<span class="shared-transport-icon shared-icon-play" aria-hidden="true"></span>';
      play.classList.add("wb6-transport-symbol", "wb6-play-symbol");
      play.setAttribute("aria-label", wb6t("play"));
      play.title = wb6t("play");
    }
    if (rewind) {
      rewind.removeAttribute("data-i18n");
      rewind.removeAttribute("data-i18n-title");
      rewind.innerHTML = '<span class="shared-transport-icon shared-icon-first" aria-hidden="true"></span>';
      rewind.classList.add("wb6-transport-symbol", "wb6-rewind-symbol");
      rewind.setAttribute("aria-label", wb6t("rewind"));
      rewind.title = wb6t("rewind");
    }
    if (playInfo) {
      playInfo.hidden = true;
      playInfo.classList.add("wb6-hidden-play-info");
    }
    if (quickControls && speedWrap) {
      const channels = el("div", "wb8-playback-channels wb9-playback-channels", { role: "group", "aria-label": t("playbackChannels") });
      const labels = channelShortLabels();
      for (let index = 0; index < PART_SLOT_MAX; index += 1) {
        // 악보(채널 6개)마다 맨 앞에 "모두" 버튼: 그 악보 전체를 한 번에 음소거하거나 푼다.
        if (index % 6 === 0) {
          const score = index / 6;
          channels.append(el("button", `wb8-playback-channel wb19-playback-all active${score ? " score-b-slot" : ""}`, {
            type: "button",
            text: localeText("ui.all", [], "All"),
            "data-playback-all": score,
            "aria-pressed": "true"
          }));
        }
        const button = el("button", `wb8-playback-channel wb8-playback-channel-${index} wb9-playback-channel active`, {
          type: "button",
          text: labels[index],
          "data-playback-channel-index": index,
          "aria-pressed": "true",
          title: channelLabel(index),
          style: `--wb8-channel-color:var(--part${index})`
        });
        channels.append(button);
      }
      state.ui.playbackChannels = channels;
      state.ui.playbackQuickControls = quickControls;
      state.ui.playbackTransportActions = transportActions;
      state.ui.playbackSpeedWrap = speedWrap;
      state.ui.playbackVolumeWrap = volumeWrap;
      ($("muteControlPopover") || transportActions)?.append(channels);
    }
    if (quickControls && soundButton) {
      soundButton.classList.add("wb9-sound-button");
      if (speedWrap?.parentElement === quickControls) speedWrap.after(soundButton);
      else if (volumeWrap?.parentElement === quickControls) volumeWrap.after(soundButton);
      else quickControls.append(soundButton);
    }
    if (loopLabel) {
      state.ui.originalCheckbox = el("input", "", { id: "originalPlayback", type: "checkbox", disabled: true });
      const originalLabel = el("label", "loop-label wb6-original-label wb8-original-label wb9-original-label");
      originalLabel.append(state.ui.originalCheckbox, wb6Text("original"));
      loopLabel.after(originalLabel);
      state.ui.originalCheckbox.addEventListener("change", syncOriginalPreviewSource);
    }

    playLayout.replaceChildren();
    if (piano) playLayout.append(piano);
    if (seek) playLayout.append(seek);
    if (transport) playLayout.append(transport);
    syncPlaybackChannelPlacement();
    prepareTimeline(seek);
    block.append(playLayout);
    state.ui.playbackExtraHost = el("div", "wb4-inline-host");
    block.append(state.ui.playbackExtraHost);
    canvas.append(block);
  }

  function updateSimplifyButton(button, enabled, count, titleKey, countKey) {
    if (!button) return;
    const locale = document.documentElement.lang || undefined;
    const status = enabled
      ? t(countKey, [Math.max(0, Number(count) || 0).toLocaleString(locale)])
      : t("tempoCleanDisabled");
    button.replaceChildren(el("span", "wb9-simplify-title", { text: t(titleKey) }), el("span", "wb9-simplify-status", { text: status }));
    button.classList.toggle("active", Boolean(enabled));
    button.setAttribute("aria-pressed", enabled ? "true" : "false");
  }

  // 드럼 간소화를 적용할 파트(0~5): 소리 설정 쪽(아래 레거시 구역)이 채널 악기 · 수동 배정 혼합 여부로 판단한다.
  function getDrumSimplifyMask() {
    try {
      const mask = window.MobibardPlayerDrumParts?.();
      if (Array.isArray(mask)) return Array.from({ length: PART_SLOT_MAX }, (_, index) => Boolean(mask[index]));
    } catch (_) {}
    return [false, false, false, false, false, false];
  }

  // 병렬 악보 버튼 · 화면 표시(악보 B 채널 줄)를 지금 값에 맞춘다.
  function syncParallelScoreUi() {
    const on = Boolean(window.MobibardPartSlots?.parallel);
    state.options.parallelScore = on;
    document.body.classList.toggle("wb-parallel-score", on);
    const button = state.ui.parallelScoreButton;
    if (button) {
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
      button.textContent = on ? t("parallelScoreOn") : t("parallelScoreOff");
    }
    if (!on && state.activeChannelView >= 6) activateChannelView(0);
    if (!on && state.activeChannelView === -2) activateChannelView(-1);
    // "전체" 탭 이름: 병렬이면 전체 A · 전체 B
    state.ui.channelTabGroups?.forEach(group => group.forEach(tab => { tab.textContent = channelTabLabel(Number(tab.dataset.channelIndex)); }));
    if (state.activeWorkspaceTab === "code") syncChannelCodeEditor();
  }

  window.addEventListener("mobibard:part-slots-changed", event => {
    syncParallelScoreUi();
    const reason = event?.detail?.reason || "";
    if (reason === "restore") return;
    state.lastApplySignature = "";
    state.metricsCache = { sourceVersion: -1, restInput: "", rest: new Map(), volumeSource: "", volume: [], noteStatsSource: "", noteStats: [], tempoInput: "", tempoResult: null };
    state.copySplitCache = null;
    state.scoreSplitMarkerCache = null;
    invalidateCopySplitPlan();
    resetPipelineCache();
    if (state.sourceMml) applyFromSource({ force: true });
    scheduleChannelCountsUpdate();
    scheduleOptionMetricsUpdate();
    state.copyDirty = true;
    scheduleCopyRowsRender();
    if (reason === "user") markPlayerEdited();
    scheduleSessionPersist();
    window.dispatchEvent(new Event("resize"));
  });

  function updateDrumSimplifyButton() {
    // 이름(간소화 — 줄 제목이 '드럼')을 버튼 안에, 상태는 "옥타브 n개 삭제" · "끔"
    updateSimplifyButton(state.ui.drumSimplifyButton, state.options.drumSimplify, state.drumSimplifyCount, "drumSimplifyButton", "tempoCleanEnabledCount");
    const status = state.ui.drumSimplifyButton?.querySelector(".wb9-simplify-status");
    if (status && state.options.drumSimplify) status.textContent = `${t("drumSimplifyShort")} ${status.textContent}`;
  }

  function updateDrumReinterpretButton() {
    const button = state.ui.drumReinterpretButton;
    if (!button) return;
    const on = state.options.drumReinterpret !== false;
    button.replaceChildren(el("span", "wb9-simplify-title", { text: t("drumReinterpretButton") }), el("span", "wb9-simplify-status", { text: t(on ? "drumReinterpretOn" : "drumReinterpretOff") }));
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  }
  // 볼륨 옵션을 적용하면 V0 음이 갖게 될 채널별 볼륨(0 = 그대로 소리 없음). 노트를 다시 배치할 때 이 음들을 소리 나는 음으로 본다.
  window.MobibardPlayerSilentRaise = () => state.options.channels.map(channel => (channel.volumeFixed != null
    ? Math.max(0, Math.min(15, Math.round(Number(channel.volumeFixed) || 0)))
    : Math.max(0, Math.min(15, Math.round(Number(channel.volumeDelta) || 0)))));
  // 배치 결과를 직접 고치지 않았는가(고친 MML은 다시 배치하면 사라지므로 자동으로 다시 배치하지 않는다).
  window.MobibardPlayerSourceUntouched = () => Boolean(state.sourceMml) && state.sourceMml === state.originalMml && !state.manualEdited;
  window.MobibardPlayerDrumStyle = () => (state.options.drumReinterpret !== false ? "mabi" : "raw");

  // 벤드 표현(기본 켬): 피치벤드 · 포르타멘토 · 모노 모드를 슬러로 옮긴다. 페달(서스테인 등)은 옵션과 관계없이 늘 반영한다.
  // 연주 효과는 파일에 그 기록이 있을 때만 쓸 수 있다(없는 효과를 만들어 넣지 않는다).
  // 불러온 파일의 연주 효과 기록(MabiMidi.analyzeMidi의 features): 파일을 여는 쪽이 window.MobibardSetMidiFeatures로 알려 준다.
  let currentMidiFeatures = {};
  const midiFeatures = () => currentMidiFeatures;
  function updateMidiPerformanceButton() {
    updateEffectButton(state.ui.midiPerformanceButton, state.options.midiPerformance !== false, "midiPerformanceRow", "midiPerformanceHint", !midiFeatures().bend);
  }
  window.MobibardPlayerPerformance = () => state.options.midiPerformance !== false;

  // 효과 채널(에코 · 코러스, 기본 적용 안 함): 멜로디를 빈 채널에 다시 깔아 울림 · 두께를 더한다.
  // 연주 효과 버튼: 이름(슬러 · 에코 · 코러스)과 상태(적용 · 적용 안 함)를 버튼 안에 함께 쓴다.
  function updateEffectButton(button, on, nameKey, hintKey, missing = false) {
    if (!button) return;
    button.replaceChildren(
      el("span", "wb9-simplify-title", { text: t(nameKey) }),
      el("span", "wb9-simplify-status", { text: t(missing ? "effectMissing" : on ? "effectOn" : "effectOff") })
    );
    button.classList.toggle("active", on && !missing);
    button.setAttribute("aria-pressed", on && !missing ? "true" : "false");
    button.title = t(hintKey);
    setUnavailableReason(button, missing, `${hintKey}Missing`);
  }
  function updateEffectButtons() {
    const f = midiFeatures();
    updateEffectButton(state.ui.effectEchoButton, state.options.effectEcho === true, "effectEchoRow", "effectEchoHint", !f.reverb);
    updateEffectButton(state.ui.effectChorusButton, state.options.effectChorus === true, "effectChorusRow", "effectChorusHint", !f.chorus);
  }
  window.MobibardSetMidiFeatures = (features) => {
    currentMidiFeatures = features && typeof features === "object" ? features : {};
    updateMidiPerformanceButton();
    updateEffectButtons();
  };
  window.MobibardPlayerEffects = () => ({ echo: state.options.effectEcho === true, chorus: state.options.effectChorus === true });

  function updateTempoCleanButton() {
    updateSimplifyButton(state.ui.tempoCleanButton, state.options.tempo.simplify, state.tempoCleanCount, "tempoCleanShort", "tempoCleanEnabledCount");
    syncVolumeSimplifyControls();
  }

  function createTargetChannelButtons(values, onChange, className = "") {
    const wrap = el("div", `wb9-target-channels ${className}`.trim(), { role: "group", "aria-label": t("channelApply") });
    const buttons = [];
    const disabledHint = el("span", "wb9-target-disabled-hint", { text: t("genreSelectFirstShort"), hidden: true, "aria-hidden": "true" });
    const labels = channelShortLabels();
    const sync = () => buttons.forEach((button, index) => {
      const active = Boolean(values[index]);
      button.classList.toggle("active", active);
      button.classList.toggle("is-inactive", !active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    for (let index = 0; index < PART_SLOT_MAX; index += 1) {
      const button = el("button", `wb9-target-channel wb9-target-channel-${index}`, {
        type: "button",
        text: labels[index],
        "aria-pressed": values[index] ? "true" : "false",
        title: channelLabel(index),
        style: `--wb9-channel-color:var(--part${index})`
      });
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") === "true") return;
        values[index] = !values[index];
        sync();
        onChange(values.slice());
      });
      wrap.append(button);
      buttons.push(button);
    }
    wrap.append(disabledHint);
    wrap._buttons = buttons;
    wrap._disabledHint = disabledHint;
    wrap.sync = sync;
    wrap.setDisabled = (disabled, reasonKey = "unavailableDynamics") => {
      const locked = Boolean(disabled);
      buttons.forEach((button, index) => {
        button.disabled = false;
        setUnavailableReason(button, locked, reasonKey);
        if (!locked) button.title = channelLabel(index);
      });
      setUnavailableReason(wrap, locked, reasonKey);
      wrap.classList.toggle("is-disabled", locked);
      disabledHint.hidden = !locked;
    };
    sync();
    return wrap;
  }

  // 숫자 입력 박스 밖(오른쪽)에 단위(초, %)를 둔다.
  function withOutsideUnit(numberControl) {
    const holder = el("div", "wb9-unit-outside");
    holder.append(numberControl);
    if (numberControl._suffix) holder.append(numberControl._suffix);
    return holder;
  }

  // 노트 > 트랙 하위 탭: 템포 간소화 · 템포 배율 / 드럼 간소화 · 시작 공백 / 페이드 인 · 페이드 아웃
  function buildCommonOptions() {
    const common = el("div", "wb4-common-options wb6-common-options wb7-common-options wb8-common-options wb9-common-options wb16-track-options");
    state.ui.tempoCleanButton = el("button", "wb9-tempo-clean-button", {
      type: "button",
      "aria-pressed": state.options.tempo.simplify ? "true" : "false"
    });
    state.ui.tempoCleanButton.addEventListener("click", () => {
      state.options.tempo.simplify = !state.options.tempo.simplify;
      updateTempoCleanButton();
      queueApply();
    });
    updateTempoCleanButton();
    common.append(optionRow("tempoSimplifyRow", state.ui.tempoCleanButton, "", "wb8-common-tempo-clean wb9-common-tempo-clean wb9-common-simplify"));

    const tempoScale = wb9NumberControl({ min: 50, max: 200, step: 1, value: state.options.tempo.scale, suffix: "%", label: t("tempoScale"), onChange: value => {
      state.options.tempo.scale = value;
      queueApply();
    }});
    state.ui.tempoScaleControl = tempoScale;
    common.append(optionRow("tempoScale", withOutsideUnit(tempoScale), "", "wb6-common-tempo wb8-common-tempo-scale wb9-common-tempo-scale"));

    // 드럼 간소화(정보 칸 자리, 기본 켬): 드럼 채널의 옥타브 코드를 지우고 o2로 고정한다.
    state.ui.drumSimplifyButton = el("button", "wb9-tempo-clean-button wb17-drum-simplify-button wb19-effect-button", {
      type: "button",
      "aria-pressed": state.options.drumSimplify ? "true" : "false"
    });
    state.ui.drumSimplifyButton.addEventListener("click", () => {
      state.options.drumSimplify = !state.options.drumSimplify;
      updateDrumSimplifyButton();
      queueApply();
    });
    updateDrumSimplifyButton();
    // 드럼 재해석(기본 켬): 마비노기식 북 · 심벌의 길이 · 볼륨으로 변환한다. 끄면 MIDI 파일의 길이 · 세기 그대로.
    state.ui.drumReinterpretButton = el("button", "wb9-tempo-clean-button wb17-drum-simplify-button wb19-drum-style-button wb19-effect-button", {
      type: "button"
    });
    state.ui.drumReinterpretButton.addEventListener("click", () => {
      state.options.drumReinterpret = !state.options.drumReinterpret;
      updateDrumReinterpretButton();
      markPlayerEdited();
      scheduleSessionPersist();
      window.MobibardMidiEditor?.reconvert?.();
    });
    updateDrumReinterpretButton();
    state.ui.midiPerformanceButton = el("button", "wb9-tempo-clean-button wb17-drum-simplify-button wb19-effect-button wb19-performance-button", {
      type: "button"
    });
    state.ui.midiPerformanceButton.addEventListener("click", () => {
      if (state.ui.midiPerformanceButton.getAttribute("aria-disabled") === "true") return;
      state.options.midiPerformance = state.options.midiPerformance === false;
      updateMidiPerformanceButton();
      markPlayerEdited();
      scheduleSessionPersist();
      window.MobibardMidiEditor?.reconvert?.();
    });
    updateMidiPerformanceButton();
    const effectButton = (key) => {
      const button = el("button", "wb9-tempo-clean-button wb17-drum-simplify-button wb19-effect-button", { type: "button" });
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") === "true") return;
        state.options[key] = state.options[key] !== true;
        updateEffectButtons();
        markPlayerEdited();
        scheduleSessionPersist();
        window.MobibardMidiEditor?.reconvert?.();
      });
      return button;
    };
    state.ui.effectEchoButton = effectButton("effectEcho");
    state.ui.effectChorusButton = effectButton("effectChorus");
    updateEffectButtons();
    // 드럼 간소화는 소리 › 악기 탭으로 옮겼다. 그 자리에는 병렬 악보(확장 채널, 기본 끔)를 둔다.
    state.ui.parallelScoreButton = el("button", "wb9-tempo-clean-button wb19-parallel-score-button", {
      type: "button",
      "aria-pressed": state.options.parallelScore ? "true" : "false"
    });
    state.ui.parallelScoreButton.addEventListener("click", () => {
      window.MobibardPartSlots?.set?.(!state.options.parallelScore, { reason: "user" });
    });
    syncParallelScoreUi();
    common.append(optionRow("parallelScoreRow", state.ui.parallelScoreButton, "", "wb9-common-simplify wb19-common-parallel-score"));

    const leadingStepper = wb9NumberControl({ min: 0, max: 300, step: 0.25, value: state.options.leading.beats * 0.5, suffix: t("seconds"), label: t("leading"), onChange: value => {
      state.options.leading.beats = Math.round(value * 4) / 2;
      queueApply();
    }});
    state.ui.leadingControl = leadingStepper;
    common.append(optionRow("leading", withOutsideUnit(leadingStepper), "", "wb6-common-leading wb8-common-leading wb9-common-leading"));

    const fadeSecondsDefs = FADE_SECOND_OPTIONS.map(value => [String(value), String(value)]);
    const fadeInSegments = segmented(fadeSecondsDefs, String(normalizeFadeSeconds(state.options.fade?.inSeconds)), value => {
      state.options.fade.inSeconds = normalizeFadeSeconds(value);
      queueApply();
    }, "wb9-fade-segments");
    state.ui.fadeInControl = fadeInSegments;
    common.append(optionRow("fadeInSeconds", fadeInSegments, "", "wb9-common-fade-in"));

    const fadeOutSegments = segmented(fadeSecondsDefs, String(normalizeFadeSeconds(state.options.fade?.outSeconds)), value => {
      state.options.fade.outSeconds = normalizeFadeSeconds(value);
      queueApply();
    }, "wb9-fade-segments");
    state.ui.fadeOutControl = fadeOutSegments;
    common.append(optionRow("fadeOutSeconds", fadeOutSegments, "", "wb9-common-fade-out"));
    common.append(optionRow("trim", buildTrimControl(), "", "wb16-common-trim"));
    return { track: common };
  }

  // 노트 > 트랙 > 자르기: 원본 전체를 가로 피아노롤로 보여 주고 좌우 손잡이로 시작·종료를 정한다.
  function normalizeTrimOption(raw) {
    const start = Math.max(0, Math.round((Number(raw?.startSeconds) || 0) * 10) / 10);
    const endRaw = Number(raw?.endSeconds);
    const end = raw?.endSeconds != null && Number.isFinite(endRaw) && endRaw > start ? Math.round(endRaw * 10) / 10 : null;
    return { startSeconds: start, endSeconds: end };
  }

  function getSourceTimeline() {
    const key = String(state.sourceVersion);
    if (state.trimTimeline?.key === key) return state.trimTimeline;
    let timeline = { notes: [], durationSeconds: 0 };
    try { timeline = window.MabiOptimizer?.getMmlTimeline?.(state.sourceMml, { partCount: partSlots() }) || timeline; } catch (_) {}
    state.trimTimeline = { key, notes: timeline.notes || [], durationSeconds: Number(timeline.durationSeconds) || 0 };
    state.trimCanvasKey = "";
    return state.trimTimeline;
  }

  function currentTrimRange() {
    const duration = Math.max(0.1, getSourceTimeline().durationSeconds);
    const trim = state.trimDrag || normalizeTrimOption(state.options.trim);
    const start = Math.min(trim.startSeconds, Math.max(0, duration - 0.1));
    const end = Math.max(start + 0.1, Math.min(trim.endSeconds ?? duration, duration));
    return { start, end, duration };
  }

  function commitTrim(next) {
    const duration = Math.max(0.1, getSourceTimeline().durationSeconds);
    const start = Math.max(0, Math.min(Number(next.startSeconds) || 0, duration - 0.1));
    let end = next.endSeconds == null ? null : Number(next.endSeconds);
    if (end != null && (!Number.isFinite(end) || end >= duration - 0.05)) end = null;
    if (end != null && end <= start + 0.05) end = Math.min(duration, start + 0.1);
    const normalized = normalizeTrimOption({ startSeconds: start, endSeconds: end });
    state.trimDrag = null;
    const changed = JSON.stringify(normalized) !== JSON.stringify(normalizeTrimOption(state.options.trim));
    state.options.trim = normalized;
    renderTrimControl();
    if (changed) queueApply();
  }

  function drawTrimCanvas() {
    const ui = state.ui.trim;
    if (!ui) return;
    const width = Math.max(1, Math.round(ui.stage.clientWidth));
    const height = Math.max(1, Math.round(ui.stage.clientHeight));
    const timeline = getSourceTimeline();
    const key = `${timeline.key}|${width}x${height}|${document.documentElement.dataset.theme || ""}`;
    if (state.trimCanvasKey === key) return;
    state.trimCanvasKey = key;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    ui.canvas.width = Math.round(width * ratio);
    ui.canvas.height = Math.round(height * ratio);
    const ctx = ui.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const notes = timeline.notes;
    const duration = Math.max(0.1, timeline.durationSeconds);
    if (!notes.length) return;
    let minMidi = 127;
    let maxMidi = 0;
    notes.forEach(note => { minMidi = Math.min(minMidi, note.midi); maxMidi = Math.max(maxMidi, note.midi); });
    minMidi -= 1;
    maxMidi += 1;
    const span = Math.max(12, maxMidi - minMidi);
    const rowHeight = Math.max(1.5, (height - 8) / span);
    const styles = getComputedStyle(document.documentElement);
    const colors = Array.from({ length: PART_SLOT_MAX }, (_, index) => styles.getPropertyValue(`--part${index}`).trim() || "#6b6bd6");
    notes.forEach(note => {
      const x = note.start / duration * width;
      const w = Math.max(1, (note.end - note.start) / duration * width);
      const y = 4 + (maxMidi - note.midi) / span * (height - 8);
      ctx.fillStyle = colors[note.part] || colors[0];
      ctx.globalAlpha = 0.85;
      ctx.fillRect(x, y, w, Math.max(1.5, rowHeight * 0.8));
    });
    ctx.globalAlpha = 1;
  }

  function renderTrimControl() {
    const ui = state.ui.trim;
    if (!ui || !ui.stage.isConnected || ui.stage.offsetWidth === 0) return;
    drawTrimCanvas();
    const { start, end, duration } = currentTrimRange();
    const left = start / duration * 100;
    const right = end / duration * 100;
    ui.shadeLeft.style.width = `${left}%`;
    ui.shadeRight.style.left = `${right}%`;
    ui.shadeRight.style.width = `${Math.max(0, 100 - right)}%`;
    ui.handleLeft.style.left = `${left}%`;
    ui.handleRight.style.left = `${right}%`;
    ui.handleLeft.setAttribute("aria-valuenow", start.toFixed(1));
    ui.handleRight.setAttribute("aria-valuenow", end.toFixed(1));
    ui.startInput.max = duration.toFixed(1);
    ui.endInput.max = duration.toFixed(1);
    if (document.activeElement !== ui.startInput) ui.startInput.value = start.toFixed(1);
    if (document.activeElement !== ui.endInput) ui.endInput.value = end.toFixed(1);
  }

  function scheduleTrimRender() {
    if (state.trimRenderFrame) return;
    state.trimRenderFrame = requestAnimationFrame(() => {
      state.trimRenderFrame = 0;
      renderTrimControl();
    });
  }

  function buildTrimControl() {
    const wrap = el("div", "wb16-trim");
    const stage = el("div", "wb16-trim-stage");
    const canvas = el("canvas", "wb16-trim-canvas", { "aria-hidden": "true" });
    const shadeLeft = el("div", "wb16-trim-shade wb16-trim-shade-left");
    const shadeRight = el("div", "wb16-trim-shade wb16-trim-shade-right");
    const handleLeft = el("div", "wb16-trim-handle wb16-trim-handle-left", { role: "slider", tabindex: "0", "data-wb4-aria": "trimStart", "aria-label": t("trimStart") });
    const handleRight = el("div", "wb16-trim-handle wb16-trim-handle-right", { role: "slider", tabindex: "0", "data-wb4-aria": "trimEnd", "aria-label": t("trimEnd") });
    stage.append(canvas, shadeLeft, shadeRight, handleLeft, handleRight);
    const field = key => {
      const label = el("label", "wb16-trim-field");
      const input = el("input", "wb16-trim-input", { type: "number", min: "0", step: "0.1" });
      label.append(keyedText(key, "wb16-trim-field-name"), input, keyedText("seconds", "wb16-trim-unit"));
      return { label, input };
    };
    const startField = field("trimStart");
    const endField = field("trimEnd");
    const reset = el("button", "wb16-trim-reset", { type: "button", "data-wb4-text": "trimReset", text: t("trimReset") });
    const fields = el("div", "wb16-trim-fields");
    fields.append(reset, startField.label, endField.label);
    wrap.append(stage, fields);
    state.ui.trim = { wrap, stage, canvas, shadeLeft, shadeRight, handleLeft, handleRight, startInput: startField.input, endInput: endField.input };

    let dragging = "";
    const secondsAt = event => {
      const rect = stage.getBoundingClientRect();
      const { duration } = currentTrimRange();
      return Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))) * duration * 10) / 10;
    };
    const move = event => {
      if (!dragging) return;
      const { start, end } = currentTrimRange();
      const seconds = secondsAt(event);
      state.trimDrag = dragging === "start"
        ? { startSeconds: Math.min(seconds, end - 0.1), endSeconds: end }
        : { startSeconds: start, endSeconds: Math.max(seconds, start + 0.1) };
      renderTrimControl();
    };
    stage.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      const { start, end } = currentTrimRange();
      const seconds = secondsAt(event);
      dragging = Math.abs(seconds - start) <= Math.abs(seconds - end) ? "start" : "end";
      state.trimDrag = { startSeconds: start, endSeconds: end };
      stage.setPointerCapture?.(event.pointerId);
      move(event);
      event.preventDefault();
    });
    stage.addEventListener("pointermove", move);
    const finish = () => {
      if (!dragging) return;
      dragging = "";
      if (state.trimDrag) commitTrim(state.trimDrag);
    };
    stage.addEventListener("pointerup", finish);
    stage.addEventListener("pointercancel", finish);
    stage.addEventListener("lostpointercapture", finish);
    window.addEventListener("pointerup", finish);
    const nudge = (which, delta) => {
      const { start, end } = currentTrimRange();
      commitTrim(which === "start"
        ? { startSeconds: Math.max(0, Math.min(end - 0.1, start + delta)), endSeconds: end }
        : { startSeconds: start, endSeconds: Math.max(start + 0.1, end + delta) });
    };
    [[handleLeft, "start"], [handleRight, "end"]].forEach(([handle, which]) => handle.addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      nudge(which, (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 1 : 0.1));
    }));
    startField.input.addEventListener("change", () => {
      const { end } = currentTrimRange();
      commitTrim({ startSeconds: Number(startField.input.value) || 0, endSeconds: end });
    });
    endField.input.addEventListener("change", () => {
      const { start } = currentTrimRange();
      commitTrim({ startSeconds: start, endSeconds: Number(endField.input.value) });
    });
    reset.addEventListener("click", () => commitTrim({ startSeconds: 0, endSeconds: null }));
    window.addEventListener("resize", scheduleTrimRender);
    return wrap;
  }

  // 정보: 불러온 MIDI(또는 MIDI로 변환한 MML)의 악기·드럼 구성 개수. MIDI 변환을 거치지 않은 원본이면 "—".
  function trackInfoFromGroups(groups) {
    if (!Array.isArray(groups) || !groups.length) return null;
    const drums = groups.filter(group => group?.isBeat || group?.isDrumNoteGroup).length;
    return { instruments: groups.length - drums, drums };
  }

  function updateTrackInfo() {
    const node = state.ui.trackInfo;
    if (!node) return;
    const info = state.trackInfo;
    node.textContent = info ? t("trackInfoCounts", [info.instruments, info.drums]) : "—";
  }

  function renderCopyRows() {
    const host = state.ui.copyRows;
    if (!host) return;
    const mainMml = $("mainMml")?.value || "";
    const fullParts = normalizeMainToParts(withoutSilentNotes(mainMml));   // 글자 수도 복사되는 결과 기준
    const parallel = partSlots() > 6;
    host.replaceChildren();

    // 병렬 악보: 한 줄에 A · B 글자 수를 두 줄로 적고, 복사 버튼을 A · B 나란히 단다.
    const fullRow = el("div", `copy-item wb4-copy-item wb8-full-copy-item${parallel ? " is-parallel" : ""}`);
    const meta = el("div", "copy-meta");
    meta.append(
      el("strong", "copy-title", { text: t("copyAll") }),
      copyDetailNode(fullParts, parallel)
    );
    const actions = el("div", "wb8-full-copy-actions");
    const audio = retained.audio;
    const midi = retained.midi;
    const save = retained.save;
    const drive = retained.driveSave;
    const copyButton = retained.copy;
    // 저장: one button + menu (오디오 저장 · MIDI 저장 · 로컬 저장 · Google 저장). The original buttons are
    // moved into the menu once and reused on every re-render so their handlers keep working.
    const menuItems = [audio, midi, save, drive].filter(Boolean);
    for (const item of menuItems) {
      item.removeAttribute("data-i18n");
      item.removeAttribute("data-i18n-title");
      item.className = "";
    }
    // This first layout IIFE is built before the Player application scope exists.
    // Use the layout-local i18n helper here instead of the later app-only i18nText().
    if (audio) {
      audio.textContent = appText("audio.export_ogg", "오디오 저장");
      audio.title = appText("audio.export_ogg_hint", "48 kHz OGG 오디오로 저장");
    }
    if (midi) midi.textContent = appText("file.save_midi", "MIDI 저장");
    if (save) save.textContent = t("saveFile");
    if (drive) drive.textContent = t("saveDrive");
    if (!retained.saveMenu && window.MabiSaveMenu && menuItems.length) {
      retained.saveMenu = window.MabiSaveMenu.create({ label: appText("ui.save", "저장"), buttonClassName: "copy-button wb4-copy-button wb9-save-copy-button" });
      retained.saveMenu.button.id = "saveMenuButton";
    }
    if (retained.saveMenu) {
      retained.saveMenu.addItems(menuItems);
      if (!retained.saveMenu.button.dataset.busy) retained.saveMenu.setLabel(appText("ui.save", "저장"));
      actions.append(retained.saveMenu.wrap);
    } else {
      for (const item of menuItems) { item.className = "copy-button wb4-copy-button wb9-save-copy-button"; actions.append(item); }
    }
    // 이동: 저장 왼쪽의 버튼 하나 + 메뉴(모비비츠 · 모비시어터). 지금 MML을 새 창으로 넘긴다(병렬 악보는 악보 A).
    const rhythmButton = retained.rhythm;
    const theaterButton = retained.theater;
    if (rhythmButton) {
      rhythmButton.className = "";
      rhythmButton.removeAttribute("aria-controls");
      rhythmButton.removeAttribute("aria-haspopup");
      rhythmButton.removeAttribute("data-i18n-title");
      const label = el("span", "", { text: appText("game.mobibeat", "모비비츠") });
      rhythmButton.replaceChildren(label);
      rhythmButton.title = appText("game.open_mobibeat", "현재 MML로 모비비츠 리듬게임 열기");
      rhythmButton.setAttribute("aria-label", rhythmButton.title);
    }
    if (theaterButton) theaterButton.className = "";
    const goItems = [rhythmButton, theaterButton].filter(Boolean);
    if (!retained.goMenu && window.MabiSaveMenu && goItems.length) {
      retained.goMenu = window.MabiSaveMenu.create({ label: appText("ui.go_menu", "이동"), buttonClassName: "copy-button wb4-copy-button wb9-save-copy-button" });
      retained.goMenu.button.id = "goMenuButton";
    }
    if (retained.goMenu) {
      retained.goMenu.addItems(goItems);
      retained.goMenu.setLabel(appText("ui.go_menu", "이동"));
      actions.insertBefore(retained.goMenu.wrap, actions.firstChild);
    } else {
      for (const item of goItems.reverse()) { item.className = "copy-button wb4-copy-button"; actions.insertBefore(item, actions.firstChild); }
    }
    if (copyButton) {
      copyButton.removeAttribute("data-i18n");
      // 병렬 악보면 이 버튼(전체 복사)은 악보 A를 복사한다.
      copyButton.textContent = parallel ? t("copyScore", ["A"]) : t("copy");
      copyButton.className = "copy-button wb4-copy-button";
      actions.append(copyButton);
    }
    if (parallel) {
      actions.append(scoreCopyButton("B", () => scoreMmlFromSlots(withoutSilentNotes($("mainMml")?.value || ""), 1), !fullParts.slice(6).some(Boolean)));
    }
    fullRow.append(meta, actions);
    host.append(fullRow);

    const splitResults = el("div", "split-results wb4-split-results");
    const head = el("div", "results-head wb4-results-head");
    const titleWrap = el("div", "wb4-split-title-wrap");
    titleWrap.append(el("h2", "", { text: t("splitCopy") }));
    const controls = el("div", "wb4-split-controls");
    const limitLabel = el("label", "wb4-split-control");
    limitLabel.append(keyedText("splitLimit"));
    const limitInput = el("input", "wb4-split-limit", { type: "number", min: 200, max: 5000, step: 50, value: state.options.split.maxChars });
    limitInput.addEventListener("change", () => {
      state.options.split.maxChars = Math.max(200, Math.min(5000, Math.round(Number(limitInput.value) || 2400)));
      invalidateCopySplitPlan();
      markPlayerEdited();
      scheduleCopyRowsRender();
      refreshScoreSplitMarkerPresentation();
    });
    limitLabel.append(limitInput);
    const searchLabel = el("label", "wb4-split-control");
    searchLabel.append(keyedText("splitSearch"));
    const searchSelect = selectControl([["50", "50%"], ["60", "60%"], ["70", "70%"], ["80", "80%"], ["90", "90%"]], String(state.options.split.searchPercent), value => {
      state.options.split.searchPercent = Number(value);
      invalidateCopySplitPlan();
      markPlayerEdited();
      scheduleCopyRowsRender();
      refreshScoreSplitMarkerPresentation();
    }, "wb4-split-search");
    searchSelect.id = "splitSearchPercent";
    searchLabel.append(searchSelect);
    controls.append(limitLabel, searchLabel);
    const pages = splitPagesForCopy(mainMml);
    const summary = el("span", "results-summary", { text: pages.length > 1 ? (parallel ? t("splitPagesPerScore", [pages.length]) : t("splitPages", [pages.length])) : t("splitNoNeed") });
    titleWrap.append(summary);
    head.append(titleWrap, controls);
    splitResults.append(head);
    if (pages.length > 1) {
      const copyButtons = el("div", "copy-buttons wb4-copy-buttons");
      pages.forEach((page, pageIndex) => {
        if (parallel) {
          // 악보 A · B를 같은 시각에서 나눴으므로 한 줄에 A · B 복사 버튼을 나란히 둔다.
          const pageParts = Array.isArray(page.parts) && page.parts.length ? page.parts.slice(0, PART_SLOT_MAX) : normalizeMainToPartsAll(page.mml);
          const buttons = ["A", "B"].map((letter, scoreIndex) => scoreCopyButton(letter, () => scoreMmlFromSlots(page.mml, scoreIndex), !pageParts.slice(scoreIndex * 6, scoreIndex * 6 + 6).some(Boolean)));
          const item = renderCopyItem(t("splitPage", [page.index || pageIndex + 1]), copyDetailNode(pageParts, true), buttons);
          item.classList.add("is-parallel");
          copyButtons.append(item);
          return;
        }
        const parts = Array.isArray(page.parts) && page.parts.length ? page.parts.slice(0, 6) : normalizeMainToParts(page.mml);
        while (parts.length < 6) parts.push("");
        const button = el("button", "copy-button wb4-copy-button", { type: "button", text: t("copy") });
        button.addEventListener("click", async () => {
          if (await confirmPendingExport("copy")) void copyText(page.mml);
        });
        copyButtons.append(renderCopyItem(t("splitPage", [page.index || pageIndex + 1]), copyDetailNode(parts, false), button));
      });
      splitResults.append(copyButtons);
    }
    host.append(splitResults);
  }

  function scheduleMidiAutoApply() {
    clearTimeout(state.midiAutoTimer);
    state.midiAutoTimer = window.setTimeout(() => {
      state.midiAutoTimer = 0;
      refreshInstrumentDirtyState();
    }, 0);
  }

  function showNoteTrackTab() {
    state.activeFeatureByTab = { ...state.activeFeatureByTab, note: "track" };
    state.activeOptionFeature = "track";
    activateWorkspaceTab("note");
  }

  function activateWorkspaceTab(name) {
    const next = normalizeWorkspaceTabName(name);
    state.activeWorkspaceTab = next;
    if (state.ui.featureTabBar) state.ui.featureTabBar.hidden = !isChannelWorkspaceTab(next);
    if (isChannelWorkspaceTab(next)) {
      const group = OPTION_FEATURE_GROUPS[next];
      const remembered = state.activeFeatureByTab?.[next];
      if (name === "instrument") state.activeOptionFeature = "instrument";
      else if (group.includes(remembered)) state.activeOptionFeature = remembered;
      else if (!group.includes(state.activeOptionFeature)) state.activeOptionFeature = group[0];
    }
    state.ui.workspaceTabs?.forEach(button => {
      const active = button.dataset.workspaceTab === next;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    });
    const panelKey = isChannelWorkspaceTab(next) ? "channel" : next;
    Object.entries(state.ui.workspacePanels || {}).forEach(([key, panel]) => { if (key !== "copy") panel.hidden = key !== panelKey; });
    if (next === "code") syncChannelCodeEditor();
    if (isChannelWorkspaceTab(next)) {
      activateOptionFeature(state.activeOptionFeature);
      scheduleOptionMetricsUpdate();
    }
    state.copyDirty = true;
    scheduleCopyRowsRender();
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    scheduleSessionPersist();
  }

  function activateChannelView(index) {
    const numeric = Number(index);
    const next = numeric === -2 && isParallelScoreView() ? -2 : numeric < 0 ? -1 : Math.max(0, Math.min(PART_SLOT_MAX - 1, Number.isFinite(numeric) ? numeric : 0));
    state.activeChannelView = next;
    if (next >= 0) state.activeChannel = next;
    updateRevertButton();
    [state.ui.workspaceBlock, state.ui.overviewBlock, state.ui.workspacePanels?.code]
      .filter(Boolean)
      .forEach(node => node.setAttribute("data-active-channel", String(next)));
    state.ui.channelTabGroups?.forEach(group => group.forEach(button => {
      const value = Number(button.dataset.channelIndex);
      const active = value === next;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    }));
    if (state.activeWorkspaceTab === "code") syncChannelCodeEditor();
    scheduleChannelCountsUpdate();
    window.dispatchEvent(new Event("resize"));
    scheduleSessionPersist();
  }

  // 맨앞 무음 설정에 넘길 옵션: MIDI 원곡이면 원곡 첫 음 위치까지만 걷고(배정 안 된 악기 앞을 자르지 않음),
  // MML 원본이거나 트랙 설정에서 앞을 잘랐으면 지금처럼 첫 음 앞 무음을 모두 걷는다.
  function leadingSilenceOptions(beats) {
    const opts = { partCount: partSlots(), beats };
    const lead = state.sourceMeta?.leadBeats == null ? NaN : Number(state.sourceMeta.leadBeats);
    const trim = normalizeTrimOption(state.options.trim);
    if (Number.isFinite(lead) && lead >= 0 && !(trim.startSeconds > 0)) opts.trimBeats = lead;
    return opts;
  }

  function receiveSourceBaseline(detail = {}) {
    const nextSource = String(detail.mml || "");
    const startsNewSource = detail.newSource === true;
    const preserveEditedSession = !startsNewSource && Boolean(state.instrumentDirty && state.sessionHasUserEdit);
    if (!preserveEditedSession) {
      state.sessionHasUserEdit = false;
      clearTimeout(state.sessionSaveTimer);
      state.sessionSaveTimer = 0;
    }
    state.trimTimeline = null;
    scheduleTrimRender();
    if (startsNewSource) {
      resetSubmenuStateForNewSource();
      if (!detail.fromMidiConvert) {
        state.trackInfo = null;
        updateTrackInfo();
      }
    }
    // 악보 두 장(채널 7~12에 내용)짜리 원본을 새로 열면 병렬 악보를 켠다.
    if (startsNewSource && normalizeMainToPartsAll(nextSource).slice(6).some(Boolean)) window.MobibardPartSlots?.set?.(true, { reason: "source" });
    state.sourceMml = nextSource;
    state.originalMml = nextSource;
    freeEditDirty = false;
    clearTimeout(freeEditTimer);
    state.sourceMeta = {
      name: detail.name || "",
      sourceType: detail.sourceType || "",
      sourceLabel: detail.sourceLabel || "",
      // MIDI 변환: 원곡에서 가장 먼저 나는 음(배정 안 된 악기 포함)의 박 위치. 맨앞 무음은 여기까지만 걷는다.
      leadBeats: Number.isFinite(detail.leadBeats) ? detail.leadBeats : null
    };
    if (detail.name) setSourceName(detail.name);
    state.manualEdited = false;
    state.sourceVersion += 1;
    state.lastApplySignature = "";
    state.tempoCleanCount = 0;
    state.volumeSimplifyCount = 0;
    syncChannelDraftFromApplied();
    state.metricsCache = { sourceVersion: -1, restInput: "", rest: new Map(), volumeSource: "", volume: [], noteStatsSource: "", noteStats: [], tempoInput: "", tempoResult: null };
    resetPipelineCache();
    clearPendingPlaybackPreview();
    applyFromSource({ force: true });
    if (startsNewSource) {
      activateChannelView(0);
      showNoteTrackTab();
    }
    scheduleChannelCountsUpdate();
    scheduleOptionMetricsUpdate();
    if (preserveEditedSession) scheduleSessionPersist();
    updateRevertButton();
    refreshSourceEditor({ force: true });
  }

  function writeResultMml(mml) {
    const mainMml = $("mainMml");
    if (!mainMml) return false;
    const next = String(mml || "");
    const changed = mainMml.value !== next;
    state.lastResultMml = next;
    state.manualEdited = false;
    if (state.ui.manualBadge) state.ui.manualBadge.hidden = true;
    if (changed) {
      // 프로그램 적용 결과가 곡의 길이를 유지해도 MML 문자 수와 슬라이스 경계는
      // 달라질 수 있다. 수동 입력과 동일하게 분할 계획/표시 캐시를 폐기한다.
      invalidateCopySplitPlan();
      state.applying = true;
      mainMml.dataset.playerUiApply = "1";
      mainMml.value = next;
      mainMml.dispatchEvent(new Event("input", { bubbles: true }));
      delete mainMml.dataset.playerUiApply;
      state.applying = false;
      refreshScoreSplitMarkerPresentation();
    }
    if (changed) {
      scheduleCopyRowsRender();
      scheduleChannelCountsUpdate();
    }
    scheduleOptionMetricsUpdate();
    return changed;
  }


  buildShell();
  document.documentElement.removeAttribute("data-player-ui-booting");
  convertDialogs();
  installTutorial();
  installGlobalHandling();
  installFreeEditHandlers();
  updateLocalText();
  window.setTimeout(() => syncChannelCodeEditor(), 0);

  // Make the markup's built-in MML a real source immediately. Previously the text
  // was visible before sourceMml was initialized (and could remain uninitialized
  // whenever a restorable session existed), so channel/volume/rest/octave/etc.
  // controls could appear to do nothing on the first-visit sample.
  const initialSampleMml = $("mainMml")?.value || "";
  if (initialSampleMml.trim()) {
    receiveSourceBaseline({ mml: initialSampleMml, name: "Sample MML", sourceType: "mml", sourceLabel: "MML" });
  }

  Promise.resolve(window.MobibardI18n?.ready).then(async () => {
    updateLocalText();
    await loadSessionRestorePrompt();
  });

  window.MobibardPlayerLayout = Object.freeze({
    get sourceMml() { return state.sourceMml; },
    get originalMml() { return state.originalMml || state.sourceMml; },
    get options() { return JSON.parse(JSON.stringify(state.options)); },
    get activeChannel() { return state.activeChannel; },
    applyFromSource,
    activateChannel,
    activateWorkspaceTab,
    getScoreSplitMarkers,
    getCodeScoreSplitMarkers,
    showToast
  });
})();

/* ===== Player application ===== */
window.MobibardStartPlayerApp = function MobibardStartPlayerApp() {
  if (window.__MOBIBARD_PLAYER_APP_STARTED__) return;
  window.__MOBIBARD_PLAYER_APP_STARTED__ = true;
  "use strict";

  const DEFAULT_SOUND_BANK_FILE_NAME = String(window.MOBIBARD_DEFAULT_SF3_NAME || "MobiBard_Instruments.sf3");
  const PART_LABEL_KEYS = ["part.melody", "part.harmony1", "part.harmony2", "part.harmony3", "part.harmony4", "part.harmony5"];
  // 병렬 악보: 채널 7~12(악보 B)는 같은 이름 앞에 B를 붙인다.
  const PART_SLOT_MAX = 12;
  const partSlots = () => window.MobibardPartSlots?.count?.() || 6;
  const PART_LABELS = new Proxy(PART_LABEL_KEYS, {
    get(target, property, receiver) {
      if (typeof property === "string" && /^\d+$/.test(property)) {
        const index = Number(property);
        const base = i18nText(target[index % 6]);
        return index >= 6 ? i18nText("part.score_b", [base]) : base;
      }
      return Reflect.get(target, property, receiver);
    }
  });
  const PREF_PREFIX = "mobibard.player.";
  const DEFAULT_PART_PRESET_KEY = "0:0";
  const MOBIBEATS_URL = new URL("../mobibeats/", window.location.href).href;
  const MOBIBEATS_TARGET_ORIGIN = window.location.origin === "null" ? "*" : window.location.origin;
  const DEFAULT_MIDI_SOUND_PRESET_KEY = "midi.recent_sounds";
  const USER_SOUND_PRESET_VALUE_PREFIX = "user:";
  const PART_PREVIEW_MELODY_INTERVALS = [0, 2, 4, 7, 9, 7, 4, 0];
  const PART_PREVIEW_DRUM_NOTES = [36, 42, 38, 42, 36, 46, 38, 42];
  const OVERLAP_MERGE_OPTIONS = [
    // 노트 길이 보호: 최소(all) = 앞 노트를 마음껏 자름, 절반(half), 최대(none) = 자르지 않음. 저장 값 이름은 그대로.
    { value: "auto", labelKey: "ui.auto", tipKey: "midi.protect_auto_tip" },
    { value: "all", labelKey: "midi.protect_min", tipKey: "midi.protect_min_tip" },
    { value: "half", labelKey: "ui.half", tipKey: "midi.protect_half_tip" },
    { value: "none", labelKey: "midi.protect_max", tipKey: "midi.protect_max_tip" }
  ];
  // 노트 탭의 채널별 양자화(64/32/16). MML 채널 순서대로 6칸.
  function normalizeChannelQuantizeList(list) {
    const source = Array.isArray(list) ? list : [];
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => {
      const n = Number(source[index]);
      return n === 16 || n === 32 ? n : 64;
    });
  }
  const AUTO_SLUR_TYPES = ["phrase", "bow", "run", "resolve", "ornament", "arpeggio", "motif"];
  function normalizeChannelSlurList(list) {
    const source = Array.isArray(list) ? list : [];
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => AUTO_SLUR_TYPES.filter(id => Array.isArray(source[index]) && source[index].includes(id)));
  }
  // 슬러 탐색 시간(채널별 초). 화면 쪽 값과 같은 규칙으로 0.1~2초, 기본 0.5초.
  function normalizeChannelSlurWindowList(list) {
    return Array.from({ length: PART_SLOT_MAX }, (_, index) => {
      const value = Array.isArray(list) ? list[index] : null;
      const raw = Number(value);
      if (value == null || value === "" || !Number.isFinite(raw)) return 0.5;
      return Math.max(0.1, Math.min(2, Math.round(raw * 10) / 10));
    });
  }
  function baseQuantizeOf(list) {
    return normalizeChannelQuantizeList(list).includes(64) ? 64 : 32;
  }
  const MIDI_INSTRUMENT_CATEGORY_ORDER = ["keyboard", "strings", "winds", "vocal", "other", "drums"];
  // 악기 목록 묶음: 드럼은 북(Skin) · 심벌즈(Metal) · 기타(Other) 세 묶음으로 따로 보여 준다.
  const MIDI_INSTRUMENT_SECTION_ORDER = ["keyboard", "strings", "winds", "vocal", "other", "drums-skin", "drums-metal", "drums-other"];
  const MIDI_INSTRUMENT_CATEGORY_LABEL_KEYS = {
    keyboard: "ui.keyboards",
    strings: "ui.strings",
    winds: "ui.winds",
    vocal: "midi.vocal_instruments",
    other: "midi.other_instruments",
    drums: "midi.drums",
    "drums-skin": "midi.drums_skin",
    "drums-metal": "midi.drums_metal",
    "drums-other": "midi.drums_other"
  };
  const GOOGLE_CONFIG = window.MOBIBARD_GOOGLE_CONFIG || {};
  const GOOGLE_DRIVE_SCOPE = [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/drive.appdata"
  ].join(" ");
  const GOOGLE_DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
  const GOOGLE_DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
  const GOOGLE_SETTINGS_FILE_NAME = "mobibard-player-settings.json";
  const GOOGLE_SETTINGS_APP_NAME = "mabinogi-mml-player";
  const GOOGLE_MML_FOLDER_NAME = "MML_Mobibard";
  const GOOGLE_DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
  const GOOGLE_DRIVE_SHORTCUT_MIME = "application/vnd.google-apps.shortcut";
  const GOOGLE_DOCS_DOCUMENT_MIME = "application/vnd.google-apps.document";
  const GOOGLE_DRIVE_TEXT_EXPORT_MIME = "text/plain";
  const GOOGLE_AUTO_RECONNECT_PREF = "googleAutoReconnect";
  const GOOGLE_TOKEN_CACHE_PREF = "googleTokenCache";
  const MIDI_CONVERT_CACHE_PREF = "midiConvertLastSettings";
  const MIDI_CONVERT_CACHE_VERSION = 2;
  const SOUND_BANK_SELECTION_PREF = "soundBankSelectionMeta";
  const GOOGLE_SOUND_BANK_FILE_NAME = "mobibard-player-soundbank-cache.bin";
  const GOOGLE_SOUND_BANK_MIME = "application/octet-stream";
  const GOOGLE_LOCAL_ONLY_PREFS = new Set([
    GOOGLE_AUTO_RECONNECT_PREF,
    GOOGLE_TOKEN_CACHE_PREF,
    MIDI_CONVERT_CACHE_PREF,
    SOUND_BANK_SELECTION_PREF
  ]);
  const GUEST_AVATAR_URL = "../assets/icons/guest-user.svg?v=5.1.0&rev=20260818-205217";
  const MMI_IMPORT_MAX_CHANNELS = PART_SLOT_MAX;   // 7번째부터는 악보 B(병렬 악보)로 들어간다
  const MMI_IMPORT_MAX_DETECTED_PARTS = 96;
  const AUDIO_AI_EXTENSIONS = ["wav", "wave", "mp3", "ogg", "oga", "opus", "m4a", "aac", "flac", "webm", "aif", "aiff", "mp4", "m4v", "mov", "ogv", "3gp", "mkv"];
  const SOURCE_FILE_EXTENSIONS = new Set(["txt", "mmi", "mml", ...AUDIO_AI_EXTENSIONS, ...(window.MabiMusicFormats?.inputExtensions?.() || window.MabiMusicFormats?.supportedExtensions?.() || [])]);
  // MIDI/KAR + MML are core Player workflows and remain eagerly loaded.
  // Other source-format converters are loaded only when a matching file is actually opened.
  const FORMAT_RUNTIME_REVISION = "20261215-fx5";
  const FORMAT_RUNTIME_SCRIPTS = Object.freeze({
    notation: "../plugins/formats/notation/notation-utils.js",
    consoleGm: "../plugins/formats/console-gm-normalizer.js",
    xsf: "../plugins/formats/xsf/xsf-container.js",
    playstation: "../plugins/formats/playstation/playstation-sequence.js",
    akao: "../plugins/formats/playstation/akao-sequence.js",
    nintendo: "../plugins/formats/nintendo/nintendo-sequence.js",
    musicxml: "../plugins/formats/musicxml/musicxml-to-midi.js",
    finaleMus: "../plugins/formats/finale/finale-mus-to-midi.js",
    finaleMusx: "../plugins/formats/finale/finale-musx-to-midi.js",
    mnx: "../plugins/formats/mnx/mnx-to-midi.js",
    musescore: "../plugins/formats/musescore/musescore-to-midi.js",
    gp3: "../plugins/formats/guitarpro/vendor/guitarpro-parser/gp3-browser.js",
    gp5: "../plugins/formats/guitarpro/vendor/parse-gp5/index.js",
    guitarpro: "../plugins/formats/guitarpro/guitarpro-local.js",
    vocal: "../plugins/formats/vocal/vocal-format-parsers.js",
    legacyPc: "../plugins/formats/legacy-pc/legacy-pc-sequence.js",
    tracker: "../plugins/formats/tracker/tracker-sequence.js",
    segaSaturn: "../plugins/formats/sega/sega-saturn-sequence.js",
    segaLogged: "../plugins/formats/sega/sega-logged-sequence.js"
  });
  const FORMAT_RUNTIME_BY_ID = Object.freeze({
    "midi": [],
    "playstation-sequence": ["consoleGm", "playstation"],
    "nintendo-sequence": ["consoleGm", "nintendo"],
    "playstation-xsf": ["consoleGm", "xsf", "playstation", "akao"],
    "nintendo-xsf": ["consoleGm", "xsf", "nintendo"],
    "musicxml": ["notation", "musicxml"],
    "finale-mus": ["notation", "finaleMus"],
    "finale-musx": ["notation", "finaleMusx"],
    "mnx": ["notation", "mnx"],
    "musescore": ["notation", "musescore"],
    "gp3": ["notation", "gp3", "guitarpro"],
    "gp5": ["notation", "gp5", "guitarpro"],
    "vsq": ["vocal"],
    "vsqx": ["vocal"],
    "vpr": ["vocal"],
    "ust": ["vocal"],
    "ustx": ["vocal"],
    "svp": ["vocal"],
    "s5p": ["vocal"],
    "ccs": ["vocal"],
    "xmi": ["legacyPc"],
    "hmp": ["legacyPc"],
    "hmi": ["legacyPc"],
    "tracker-module": ["tracker"],
    "sega-saturn-sequence": ["segaSaturn"],
    "sega-megadrive-xgm": ["segaSaturn"],
    "sega-vgm": ["segaLogged"],
    "sega-gym": ["segaLogged"],
    "s98": ["segaLogged"]
  });
  const formatRuntimeScriptPromises = new Map();

  function loadPlayerRuntimeScript(path) {
    const raw = String(path || "");
    if (!raw) return Promise.resolve();
    const url = new URL(raw, window.location.href);
    url.searchParams.set("v", "5.1.0");
    url.searchParams.set("rev", FORMAT_RUNTIME_REVISION);
    const key = url.href;
    if (formatRuntimeScriptPromises.has(key)) return formatRuntimeScriptPromises.get(key);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = key;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(i18nText("format.module_load_failed", [raw])));
      document.head.appendChild(script);
    }).catch(error => {
      formatRuntimeScriptPromises.delete(key);
      throw error;
    });
    formatRuntimeScriptPromises.set(key, promise);
    return promise;
  }

  async function loadFormatRuntimeKeys(keys) {
    // Dependencies are intentionally loaded in order because several converters
    // capture helper globals (notation/console GM) during script evaluation.
    for (const key of Array.from(new Set(keys || []))) {
      const path = FORMAT_RUNTIME_SCRIPTS[key];
      if (path) await loadPlayerRuntimeScript(path);
    }
  }

  function resolveSourceFormatForLazyLoad(fileName, mimeType = "", bytes = null) {
    const core = window.MabiMusicFormats;
    if (!core) return { format: null, generic: false };
    const uploadedName = String(fileName || "");
    let generic = Boolean(core.isGenericContainer?.(uploadedName, mimeType));
    let format = generic ? null : core.findFormat?.(uploadedName, mimeType, bytes);
    if (bytes != null) {
      try {
        const macBinary = window.MabiUtils?.inspectMacBinary?.(bytes);
        const internalName = String(macBinary?.fileName || "").trim();
        if (internalName) {
          const internalFormat = core.findFormat?.(internalName, "", macBinary?.data || bytes);
          if (internalFormat) {
            format = internalFormat;
            generic = false;
          }
        }
      } catch (_) {}
    }
    return { format, generic };
  }

  async function ensureMusicFormatRuntime(fileName, mimeType = "", bytes = null) {
    const { format, generic } = resolveSourceFormatForLazyLoad(fileName, mimeType, bytes);
    if (format?.id) {
      await loadFormatRuntimeKeys(FORMAT_RUNTIME_BY_ID[format.id] || []);
      return;
    }
    if (!generic) return;
    // A generic MacBinary/BIN container can hide any supported source type.
    // Load all non-core converters only in this exceptional case so detection remains complete.
    const allKeys = Object.values(FORMAT_RUNTIME_BY_ID).flat();
    await loadFormatRuntimeKeys(allKeys);
  }
  const HEADER_SHORTCUT_LINKS = new Set([
    "https://bitmidi.com/",
    "https://www.classicalarchives.com/midi.html",
    "https://ichigos.com/",
    "https://josh.agarrado.net/music/anime/index.php",
    "http://www.midiex.net/",
    "http://www.midisite.co.uk/",
    "https://musescore.com/",
    "https://www.vgmusic.com/",
    "https://www.zophar.net/"
  ]);
  const ACTIVE_CODE_LOOKAHEAD_SEC = 0.012;
  const ACTIVE_CODE_RELEASE_SEC = 0.026;
  const PIANO_ROLL_MIN_KEY_SPAN = 24;
  // 피아노롤의 음정 좌표는 12반음을 동일 폭으로 배치한다.
  // 아래 피아노 건반만 이 균등한 음정 중심에 맞춰 흰/검은 건반 모양으로 그린다.
  const PIANO_ROLL_NOTE_WIDTH_RATIO = 0.86;
  const PIANO_BLACK_KEY_HEIGHT_RATIO = 0.62;
  const PIANO_BLACK_KEY_WIDTH_IN_PITCH_LANES = 1.06;
  const PIANO_ROLL_FALL_WINDOW_COLLAPSED = 1.8;
  const PIANO_ROLL_FALL_WINDOW_EXPANDED = 4.6;
  const PIANO_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const PIANO_BLACK_KEY_PITCHES = new Set([1, 3, 6, 8, 10]);


  const { shortError, clampInt, formatTime } = window.MabiUtils;
  const { midiToMml: sharedMidiToMml, analyzeMidi, buildMidiInstrumentPreview, buildMidiFilePreview } = window.MabiMidi;
  // 메뉴얼(이전 악기 선택) 모드의 변환 경로: 채널별로 고른 악기 파트를 고음/자동/저음 규칙으로 배치한다.
  const midiToMml = (bytes, fileName, options = {}) => sharedMidiToMml(bytes, fileName, {
    ...options,
    ignoreSingle64thOverlap: true,
  });
  const { parseMabinogiMml: parseSharedMabinogiMml, splitMmlParts, splitMmlPartsDetailed, parseMmlPart, buildSchedule, composeMml, analyzeIrregularMmlLengths, normalizeIrregularMmlLengths } = window.MabiMml;
  const parseMabinogiMml = (text) => parseSharedMabinogiMml(text, { maxParts: PART_SLOT_MAX, padToParts: partSlots() });
  const { optimizeMml, addLeadingSilenceMml } = window.MabiOptimizer;
  const { parseSoundBank, loadEmbeddedSoundBank, prepareNotes, prepareDrumNotes, schedulePreparedNotes } = window.MabiSoundBank;

  const $ = (id) => document.getElementById(id);

  const { showToast } = window.MobibardPlayerLayout;

  function inlinePrompt(message, defaultValue = "", options = {}) {
    const handler = window.MobibardInlineUi?.prompt;
    return typeof handler === "function"
      ? handler(message, defaultValue, options)
      : Promise.resolve(null);
  }

  function inlineConfirm(message, options = {}) {
    const handler = window.MobibardInlineUi?.confirm;
    return typeof handler === "function"
      ? handler(message, options)
      : Promise.resolve(false);
  }


  function openFilePickerInput(input) {
    if (!input || input.disabled) return;
    const groupedPicker = window.MabiSupportedFilesUi?.openFileInput;
    if (typeof groupedPicker === "function") {
      void groupedPicker(input);
      return;
    }
    input.click();
  }

  const midiFile = $("midiFile");
  const midiLoadBtn = $("midiLoadBtn");
  const midiSiteLinks = $("midiSiteLinks");
  const sf2File = $("sf2File");
  const soundName = $("soundName");
  const soundFontLoadBtn = $("soundFontLoadBtn");
  const soundFontResetBtn = $("soundFontResetBtn");
  const languageSelect = $("languageSelect");
  const googleLoginBtn = $("googleLoginBtn");
  const googleDriveLoadBtn = $("googleDriveLoadBtn");
  const googleDriveSaveBtn = $("googleDriveSaveBtn");
  const accountMenuButton = $("accountMenuButton");
  const accountMenu = $("accountMenu");
  const accountAvatarImg = $("accountAvatarImg");
  const accountMenuName = $("accountMenuName");
  const accountMenuEmail = $("accountMenuEmail");
  const googleDriveSaveDialog = $("googleDriveSaveDialog");
  const googleDriveSaveFolderNameText = $("googleDriveSaveFolderNameText");
  const googleDriveSaveFolderBtn = $("googleDriveSaveFolderBtn");
  const googleDriveSaveFileName = $("googleDriveSaveFileName");
  const googleDriveSaveStatus = $("googleDriveSaveStatus");
  const googleDriveSaveCancel = $("googleDriveSaveCancel");
  const googleDriveSaveApply = $("googleDriveSaveApply");
  const mmiImportDialog = $("mmiImportDialog");
  const mmiImportTitle = $("mmiImportTitle");
  const mmiImportSummary = $("mmiImportSummary");
  const mmiFullPreviewBtn = $("mmiFullPreviewBtn");
  const mmiAllPreviewBtn = $("mmiAllPreviewBtn");
  const mmiChannelList = $("mmiChannelList");
  const mmiImportStatus = $("mmiImportStatus");
  const mmiImportClear = $("mmiImportClear");
  const mmiImportReloadFile = $("mmiImportReloadFile");
  const mmiImportGoogleDriveLoad = $("mmiImportGoogleDriveLoad");
  const mmiImportCancel = $("mmiImportCancel");
  const mmiImportApply = $("mmiImportApply");
  const codeHelpBtn = $("codeHelpBtn");
  const codeHelpDialog = $("codeHelpDialog");
  const codeHelpClose = $("codeHelpClose");
  const playToggleBtn = $("playToggleBtn");
  const rewindBtn = $("rewindBtn");
  const loopPlayback = $("loopPlayback");
  const speedControlButton = $("speedControlButton");
  const speedControlPopover = $("speedControlPopover");
  const speedResetBtn = $("speedResetBtn");
  const speedSlider = $("speedSlider");
  const speedValue = $("speedValue");
  const volumeControlButton = $("volumeControlButton");
  const volumeControlIcon = $("volumeControlIcon");
  const volumeControlPopover = $("volumeControlPopover");
  const muteControlButton = $("muteControlButton");
  const muteControlPopover = $("muteControlPopover");
  const volumeResetBtn = $("volumeResetBtn");
  const volumeSlider = $("volumeSlider");
  const volumeValue = $("volumeValue");
  const progressSlider = $("progressSlider");
  const tempoMarkerLayer = $("tempoMarkerLayer");
  const timelineActivityCanvas = $("timelineActivityCanvas");
  const tempoEditDialog = $("tempoEditDialog");
  const tempoEditForm = $("tempoEditForm");
  const tempoEditContext = $("tempoEditContext");
  const tempoEditBpm = $("tempoEditBpm");
  const tempoEditApply = $("tempoEditApply");
  const tempoEditCancel = $("tempoEditCancel");
  const tempoEditRecalc = $("tempoEditRecalc");
  const pianoRoll = $("pianoRoll");
  const pianoRollCanvas = $("pianoRollCanvas");
  const pianoRollEmpty = $("pianoRollEmpty");
  const pianoRollRangeLabel = $("pianoRollRangeLabel");
  const pianoRollToggleLabel = $("pianoRollToggleLabel");
  const playInfo = $("playInfo");
  const copyBtn = $("copyBtn");
  const theaterBtn = $("theaterBtn");
  const audioSaveBtn = $("audioSaveBtn");
  const midiSaveBtn = $("midiSaveBtn");
  const pasteBtn = $("pasteBtn");
  const pasteMmlDialog = $("pasteMmlDialog");
  const pasteMmlForm = $("pasteMmlForm");
  const pasteMmlText = $("pasteMmlText");
  const pasteMmlStatus = $("pasteMmlStatus");
  const pasteMmlApply = $("pasteMmlApply");
  const pasteMmlCancel = $("pasteMmlCancel");
  const saveBtn = $("saveBtn");
  const rhythmGameBtn = $("rhythmGameBtn");
  const simpleVersionBtn = $("simpleVersionBtn");
  const rhythmGameLayer = $("rhythmGameLayer");
  const rhythmGameClose = $("rhythmGameClose");
  const rhythmGameFrame = $("rhythmGameFrame");
  const rhythmGameStatus = $("rhythmGameStatus");
  const rhythmGameLoading = $("rhythmGameLoading");
  const rhythmGameLoadingText = $("rhythmGameLoadingText");
  const midiConvertDialog = $("midiConvertDialog");
  const midiConvertTitle = $("midiConvertTitle");
  const midiConvertSummary = $("midiConvertSummary");
  const midiRecommendDialog = $("midiRecommendDialog");
  // unclassified: 미분류 악기(일반 악기의 미분류 분류 + Drums (Other))를 추천에 넣을지. 기본은 제외.
  const midiRecommendOptions = { total: 6, totalB: 6, mainCount: 3, cymbal: 0, drum: 0, unclassified: 0 };
  const midiChannelList = $("midiChannelList");
  const midiRoleList = $("midiRoleList");
  const midiInstrumentPanelTitle = $("midiInstrumentPanelTitle");
  const midiConvertReloadFile = $("midiConvertReloadFile");
  const midiConvertGoogleDriveLoad = $("midiConvertGoogleDriveLoad");
  const midiConvertApply = $("midiConvertApply");
  const midiConvertCancel = $("midiConvertCancel");
  const themeToggleBtn = $("themeToggleBtn");
  const themeModeText = $("themeModeText");
  const charCount = $("charCount");
  const partSoundBtn = $("partSoundBtn");
  const partSoundDialog = $("partSoundDialog");
  const partSoundRows = $("partSoundRows");
  const partSoundCancel = $("partSoundCancel");
  const partSoundApply = $("partSoundApply");
  const partSoundPresetSelect = $("partSoundPresetSelect");
  const partSoundPresetSave = $("partSoundPresetSave");
  const partSoundPresetDelete = $("partSoundPresetDelete");
  const playbackChannelButtons = Array.from(document.querySelectorAll("[data-playback-channel-index]"));
  const mainMml = $("mainMml");
  const mainMmlHighlight = $("mainMmlHighlight");
  const partTexts = Array.from({ length: PART_SLOT_MAX }, (_, i) => $(`part${i}`));
  const partMmlHighlights = Array.from({ length: PART_SLOT_MAX }, (_, i) => $(`part${i}Highlight`));
  const tabs = Array.from(document.querySelectorAll(".tab-btn"));
  const panels = Array.from(document.querySelectorAll(".mml-panel"));

  let audioCtx = null;
  let masterGain = null;
  let spatialRoom = null;
  let spatialEngine = null;
  let spatialEngineCtx = null;
  let partPlaybackGains = [];
  let soundFont = null;
  let defaultSoundFont = null;
  let sf2Name = DEFAULT_SOUND_BANK_FILE_NAME;
  let soundFontIsDefault = true;
  let activeSources = [];
  let activeTimers = [];
  let preparedNotes = [];
  let preparedPlaybackPrefixMaxEnd = [];
  let playbackScheduleCursor = 0;
  let scheduledNoteIds = new Set();
  let schedulerTimer = 0;
  const PLAY_START_DELAY = 0.03;
  const SCHEDULE_AHEAD_SEC = 1.6;
  const SCHEDULE_INTERVAL_MS = 80;
  let isPlaying = false;
  let playbackSpeed = 1;
  let scheduleCache = null;
  let scheduleCacheVersion = 0;
  let timelineActivityIntervalsVersion = -1;
  let timelineActivityIntervals = Array.from({ length: PART_SLOT_MAX }, () => []);
  let timelineActivityRenderSignature = "";
  let timelineActivityResizeObserver = null;
  let timelineActivityRefreshRaf = 0;
  let currentOffset = 0;
  let pianoRollExpanded = false;
  let pianoRollKeyMin = 48;
  let pianoRollKeyMax = 72;
  let pianoRollLastRenderBucket = -1;
  let pianoRollLastDataSignature = "";
  let pianoRollVisibleCacheSignature = "";
  let pianoRollVisibleCache = [];
  let pianoRollRefreshRaf = 0;
  let pianoRollRefreshSettleTimer = 0;
  let pianoRollResizeObserver = null;
  let pianoRollHoveredTempoMarker = null;
  let pianoRollHoveredSplitMarker = null;
  let selectedTempoMarker = null;
  let tempoEditResumePlayback = false;
  let tempoEditResumeOffset = 0;
  let tempoEditSuppressCloseResume = false;
  let playContextStart = 0;
  let playOffsetStart = 0;
  let playbackAutoGainScale = 1;
  let rafId = 0;
  let syncing = false;
  let copyTimer = 0;
  let activeTabName = "main";
  let isSeeking = false;
  let seekRestartTimer = 0;
  let seekPreviewTimer = 0;
  let seekPreviewToken = 0;
  let seekPreviewLastBucket = -1;
  let seekPreviewSources = [];
  let pendingMidiImport = null;
  let pendingMidiSettings = null;
  let pendingMidiStartsNewSource = false;
  const midiInstrumentSectionOpenState = new Map();
  let midiPreviewSources = [];
  let midiPreviewTimer = 0;
  let midiInstrumentPreviewButton = null;
  let midiInstrumentPreviewGroupId = "";
  let midiInstrumentPreviewToken = 0;
  let midiChannelPreviewButton = null;
  let midiChannelPreviewButtonText = "";
  let midiConvertBusy = false;
  let midiLastAppliedSignature = "";
  let midiAppliedSettingsSnapshot = null;
  let midiConvertQueued = false;
  let midiConvertQueuedReason = "";
  let midiAppliedSilentRaise = "null";
  let midiConvertRequestTimer = 0;
  let splitPreviewButton = null;
  let splitPreviewButtonText = "";
  let partPresetKeys = Array.from({ length: PART_SLOT_MAX }, () => DEFAULT_PART_PRESET_KEY);
  // 악기 탭 draft를 미리 재생할 때만 쓰는 채널 음색(적용하거나 취소하면 비운다).
  let previewPartPresetKeys = null;
  let draftPartPresetKeys = null;
  // 채널별 "자동": 켜진 채널은 불러온 파일에 맞춘 자동 소리를 따르고, 끈 채널은 직접 고른 소리를 지킨다.
  const PART_PRESET_AUTO_VALUE = "auto";
  let partPresetAuto = Array.from({ length: PART_SLOT_MAX }, () => true);
  let draftPartPresetAuto = null;
  let draftSoundPresetBaseId = "";
  let midiPartPresetKeys = null;
  let midiPartPresetName = defaultMidiSoundPresetLabel();
  let userSoundPresets = [];
  let partMuteStates = Array.from({ length: PART_SLOT_MAX }, () => false);
  let googleTokenClient = null;
  let googleAccessToken = "";
  let googleTokenExpiresAt = 0;
  let googleTokenExpiryTimer = 0;
  let googlePickerLoaded = false;
  let googleSettingsFileId = "";
  let googleSoundBankFileId = "";
  let googleSoundBankSyncQueue = Promise.resolve();
  let googleSettingsApplying = false;
  let googleSettingsSaveTimer = 0;
  let googleSettingsSaving = false;
  let googleDriveMmlFileName = "";
  let googleDriveMmlFolderId = "";
  let googleDriveSaveFolderId = "";
  let googleDriveSaveFolderName = "";
  let googleUserProfile = null;
  let googleUserProfileToken = "";
  let googleUserProfilePromise = null;
  let suggestedMmlSaveFileName = "";
  let pendingMmiImport = null;
  let activePlaybackCodeSignature = "";
  let activePlaybackScanBucket = -1;
  let activePlaybackScanSignature = "";
  let activePlaybackMainRanges = [];
  let activePlaybackPartRanges = Array.from({ length: PART_SLOT_MAX }, () => []);
  let scheduleTemporalIndexVersion = -1;
  let scheduleNoteTemporalIndex = null;
  let scheduleRestTemporalIndex = null;
  let pianoRollTemporalIndex = null;
  let pianoRollRangeCache = { min: 48, max: 71 };
  let pianoRollTempoMapCacheVersion = -1;
  let pianoRollTempoMapCache = [];
  let editorContentVersion = 0;
  let editorAnalysisCache = {
    source: "",
    parts: null,
    parsed: null,
    schedule: null,
    volumeCounts: null
  };
  let mainHighlightRenderSignature = "";
  let partHighlightRenderSignatures = Array.from({ length: PART_SLOT_MAX }, () => "");
  const googlePickerSuspendedCloseDialogs = new WeakSet();
  let googlePickerLayerWatchTimer = 0;
  let googlePickerLayerObserver = null;
  let rhythmGameFrameReady = false;
  let rhythmGamePendingPayload = null;
  let rhythmGameLoadTimer = 0;
  let rhythmGamePayloadPending = false;
  let playbackSourceOverride = "";
  let playbackSourceOverrideLabel = "";
  let playbackAnalysisCache = { source: "", schedule: null };
  let originalMidiImport = null;
  let originalMidiPreviewCache = null;
  let playbackMidiOriginalOverride = false;

  async function runPlayerUiBeforeAction(action) {
    const hook = window.MobibardBeforeExport;
    if (typeof hook !== "function") return true;
    try {
      return (await hook(String(action || "export"))) !== false;
    } catch (error) {
      console.warn("[Mobibard] before-export hook failed", error);
      return false;
    }
  }

  async function runPlayerUiBeforePlay() {
    const hook = window.MobibardBeforePlay;
    if (typeof hook !== "function") return true;
    try {
      return (await hook()) !== false;
    } catch (error) {
      console.warn("[Mobibard] before-play hook failed", error);
      return false;
    }
  }

  function notifyPlayerUiSourceBaseline(text, meta = {}) {
    const mml = normalizeMmlForDisplay(String(text || ""));
    try {
      window.dispatchEvent(new CustomEvent("mobibard:source-baseline", {
        detail: {
          mml,
          name: String(meta?.name || ""),
          sourceType: String(meta?.sourceType || ""),
          sourceLabel: String(meta?.sourceLabel || ""),
          newSource: meta?.newSource === true,
          fromMidiConvert: meta?.fromMidiConvert === true,
          instrumentTargets: Array.isArray(meta?.instrumentTargets) ? meta.instrumentTargets : [],
          leadBeats: meta?.leadBeats != null && Number.isFinite(Number(meta.leadBeats)) ? Number(meta.leadBeats) : null
        }
      }));
    } catch (_) {}
  }

  function handlePlayerUiPreviewSource(event) {
    const detail = event?.detail || {};
    const active = Boolean(detail.active);
    const nextSource = active ? normalizeMmlForDisplay(String(detail.mml || "")) : "";
    const nextLabel = active ? String(detail.label || "") : "";
    if (!active) previewPartPresetKeys = null;
    if (nextSource === playbackSourceOverride && nextLabel === playbackSourceOverrideLabel) return;

    const wasPlaying = Boolean(isPlaying);
    stopPlayback(false);
    playbackSourceOverride = nextSource;
    playbackSourceOverrideLabel = nextLabel;
    playbackAnalysisCache = { source: "", schedule: null };
    currentOffset = 0;
    clearPlaybackCodeHighlight();
    rebuildSchedulePreviewSilently();
    try {
      window.dispatchEvent(new CustomEvent("mobibard:preview-source-changed", {
        detail: { active: Boolean(playbackSourceOverride), label: playbackSourceOverrideLabel }
      }));
    } catch (_) {}
    if (wasPlaying) setTimeout(() => void playFromCurrent(), 20);
  }

  window.addEventListener("mobibard:preview-source", handlePlayerUiPreviewSource);

  // Channel-option Apply can replace the MML while playback is already running.
  // The editor/schedule cache is refreshed by the textarea input event, but the
  // already prepared SoundFont notes keep their old gain/volume until playback is
  // restarted.  Rebuild immediately and resume from the same position so an
  // applied volume change is audible as soon as Apply is pressed.
  window.addEventListener("mobibard:options-applied", event => {
    if (!event?.detail?.changed) return;
    const wasPlaying = Boolean(isPlaying);
    const resumeOffset = wasPlaying ? getCurrentPlaybackOffset() : Math.max(0, Number(currentOffset) || 0);
    if (wasPlaying) stopPlayback(false);
    currentOffset = resumeOffset;
    cancelScheduledEditorDerivedRefresh();
    rebuildSchedulePreviewSilently();
    if (wasPlaying) {
      window.setTimeout(() => { void playFromCurrent(); }, 0);
    }
  });


  function dispatchPlayerUiOriginalAvailability() {
    try {
      window.dispatchEvent(new CustomEvent("mobibard:original-preview-availability", {
        detail: { available: Boolean(originalMidiImport?.bytes) }
      }));
    } catch (_) {}
  }

  function dispatchPlayerUiOriginalState(active = playbackMidiOriginalOverride) {
    try {
      window.dispatchEvent(new CustomEvent("mobibard:original-preview-state", {
        detail: { active: Boolean(active), available: Boolean(originalMidiImport?.bytes) }
      }));
    } catch (_) {}
  }

  function setPlayerUiOriginalMidiImport(importData = null) {
    originalMidiImport = importData?.bytes ? importData : null;
    originalMidiPreviewCache = null;
    if (!originalMidiImport && playbackMidiOriginalOverride) {
      playbackMidiOriginalOverride = false;
      currentOffset = 0;
      rebuildSchedulePreviewSilently();
      dispatchPlayerUiOriginalState(false);
    }
    dispatchPlayerUiOriginalAvailability();
  }

  function getPlayerUiOriginalMidiSchedule() {
    if (originalMidiPreviewCache) return originalMidiPreviewCache;
    if (!originalMidiImport?.bytes) return null;
    const preview = buildMidiFilePreview(originalMidiImport.bytes, { maxSeconds: 900, tailSeconds: 1.0, performance: window.MobibardPlayerPerformance?.() !== false });
    const notes = Array.isArray(preview?.notes) ? preview.notes : [];
    const duration = Math.max(
      Number(preview?.duration) || 0,
      notes.reduce((max, note) => Math.max(max, Number(note?.start) + Number(note?.durationSec || 0)), 0)
    );
    originalMidiPreviewCache = {
      notes,
      rests: [],
      duration,
      tempoMarkers: Array.isArray(preview?.tempoMarkers) ? preview.tempoMarkers : [],
      tempoMap: Array.isArray(preview?.tempoMap) && preview.tempoMap.length
        ? preview.tempoMap
        : [{ beat: 0, time: 0, bpm: 120, part: -1, explicit: false }],
      summary: i18nText("mml.estimated_length", [formatTime(duration)])
    };
    return originalMidiPreviewCache;
  }

  function handlePlayerUiOriginalMidiPreview(event) {
    const requested = Boolean(event?.detail?.active) && Boolean(originalMidiImport?.bytes);
    if (requested === playbackMidiOriginalOverride) {
      dispatchPlayerUiOriginalState(requested);
      return;
    }
    const wasPlaying = Boolean(isPlaying);
    stopMidiPreview();
    stopPlayback(false);
    try {
      if (requested && !getPlayerUiOriginalMidiSchedule()) throw new Error(i18nText("midi.err_no_preview_notes"));
      playbackMidiOriginalOverride = requested;
      playbackSourceOverride = "";
      playbackSourceOverrideLabel = "";
      playbackAnalysisCache = { source: "", schedule: null };
      currentOffset = 0;
      clearPlaybackCodeHighlight();
      rebuildSchedulePreviewSilently();
      dispatchPlayerUiOriginalState(requested);
      if (wasPlaying) setTimeout(() => void playFromCurrent(), 20);
    } catch (err) {
      playbackMidiOriginalOverride = false;
      currentOffset = 0;
      rebuildSchedulePreviewSilently();
      dispatchPlayerUiOriginalState(false);
      showToast([i18nText("midi.preview_fail_title", [getMidiImportSourceLabel(originalMidiImport)]), shortError(err)].filter(Boolean).join(": "), "error");
    }
  }

  window.addEventListener("mobibard:original-midi-preview", handlePlayerUiOriginalMidiPreview);
  // 병렬 악보 켬/끔: 채널 칸 수를 맞추고, MIDI 원본이면 악보 A · B 설정으로 다시 정리한다.
  window.addEventListener("mobibard:part-slots-changed", event => {
    const reason = event?.detail?.reason || "";
    document.body.classList.toggle("parallel-score", partSlots() > 6);
    if (!partSlots() || partSlots() <= 6) {
      const active = /^part(\d+)$/.exec(activeTabName || "");
      if (active && Number(active[1]) >= 6) selectTab("main");
    }
    invalidateEditorDerivedState();
    try { renderPartSoundRows(); } catch (_) {}
    updatePartMuteControl();
    invalidatePartMuteVisualState();
    if (pendingMidiImport && pendingMidiSettings) {
      try { renderMidiRoleList(); } catch (_) {}
      try { renderActiveMidiInstrumentList(); } catch (_) {}
      // 사용자가 12채널을 켜고 끄면 늘 다시 정리한다(MML에서 만든 원본도 A · B로 나눈다. 예전에는 MML 원본이면 B가 템포만 남고 비었다).
      if (reason === "user") {
        // 메뉴얼(직접 배정): 악보 B 채널(7~12)에 배정된 악기가 하나도 없으면 B가 비므로, 추천 선택을 A · B 12채널 기준으로 다시 한다.
        const manual = normalizeArrangeSettings(pendingMidiSettings.arrange).manual;
        const bEmpty = partSlots() > 6 && (pendingMidiSettings.channels || []).slice(6, 12)
          .every(channel => !(channel?.selectedInstrumentGroups?.size));
        if (manual && bEmpty && pendingMidiImport.bytes) applyMidiRecommendation();
        // 추천은 배정만 바꾸고 "적용"을 기다리므로, 12채널 켬/끔에서는 바로 변환까지 한다.
        requestMidiConvert({ force: true });
      }
    }
  });
  window.addEventListener("mobibard:set-midi-quantize", event => {
    if (!pendingMidiSettings) return;
    const channels = normalizeChannelQuantizeList(Array.isArray(event?.detail?.channels)
      ? event.detail.channels
      : Array(PART_SLOT_MAX).fill(Number(event?.detail?.division) === 32 ? 32 : 64));
    const division = baseQuantizeOf(channels);
    const before = normalizeChannelQuantizeList(pendingMidiSettings.channelQuantize);
    if (Number(pendingMidiSettings.quantizeDivision) === division && before.join() === channels.join()) {
      updateMidiQuantizeToggle();
      return;
    }
    stopMidiPreview();
    pendingMidiSettings.quantizeDivision = division;
    pendingMidiSettings.channelQuantize = channels;
    updateMidiQuantizeToggle();
    const changedIndex = channels.findIndex((value, index) => value !== before[index]);
    showToast(i18nText("midi.quantize_changed", [channels[Math.max(0, changedIndex)]]), "info");
    // 양자화는 악기 설정의 변경 사항이 아니다. 현재 확정된 악기 구성을 유지한 채
    // 새 그리드로 즉시 다시 계산한다.
    requestMidiConvert({ reason: "quantize" });
  });
  window.addEventListener("mobibard:set-midi-slur", event => {
    if (!pendingMidiSettings) return;
    const channels = normalizeChannelSlurList(event?.detail?.channels);
    const windows = Array.isArray(event?.detail?.windows) ? normalizeChannelSlurWindowList(event.detail.windows) : normalizeChannelSlurWindowList(pendingMidiSettings.channelSlurWindow);
    const typesSame = JSON.stringify(channels) === JSON.stringify(normalizeChannelSlurList(pendingMidiSettings.channelSlur));
    if (typesSame && windows.join() === normalizeChannelSlurWindowList(pendingMidiSettings.channelSlurWindow).join()) return;
    // MML 계열 원본(가상 MIDI)은 원래 &를 그대로 두고 화면 쪽 슬러 규칙 단계에서 탐색 시간만 적용한다(다시 변환하면 원래 슬러가 사라진다).
    if (typesSame && pendingMidiImport?.fromMml) {
      pendingMidiSettings.channelSlurWindow = windows;
      return;
    }
    stopMidiPreview();
    pendingMidiSettings.channelSlur = channels;
    pendingMidiSettings.channelSlurWindow = windows;
    updateMidiQuantizeToggle();
    // 슬러도 양자화처럼 악기 구성은 그대로 두고 즉시 다시 계산한다.
    requestMidiConvert({ reason: "quantize" });
  });
  window.addEventListener("mobibard:request-midi-convert", () => requestMidiConvert());

  void init();

  async function init() {
    try { await window.MobibardI18n?.ready; } catch (_) {}
    loadThemePref();
    loadPlaybackPrefs();
    loadPianoRollPrefs();
    loadPartSoundPrefs();
    loadMidiPartSoundPresetPrefs();
    loadPartPresetAutoPrefs();
    loadUserSoundPresetPrefs();
    loadPartMutePrefs();
    loadGoogleDriveFolderPrefs();
    restoreGoogleTokenCache();
    midiLoadBtn.addEventListener("click", () => openSourceFilePicker());
    midiSiteLinks?.addEventListener("change", openHeaderShortcutLink);
    midiFile.addEventListener("change", () => void loadSourceFile());
    installSourceFileDropHandlers();
    languageSelect?.addEventListener("change", () => void handleLanguageChange());
    accountMenuButton?.addEventListener("click", toggleAccountMenu);
    document.addEventListener("pointerdown", handleAccountMenuOutsidePointer);
    document.addEventListener("keydown", handleAccountMenuKeydown);
    document.addEventListener("pointerdown", handleControlPopoverOutsidePointer);
    document.addEventListener("keydown", handleControlPopoverKeydown);
    window.addEventListener("mobibard:localechange", handleLocaleChange);
    updateSimpleVersionLink();
    if (accountAvatarImg) {
      accountAvatarImg.addEventListener("error", () => {
        const current = accountAvatarImg.getAttribute("src") || "";
        if (!current.endsWith(GUEST_AVATAR_URL)) accountAvatarImg.src = GUEST_AVATAR_URL;
      });
    }
    googleLoginBtn?.addEventListener("click", () => void handleGoogleLoginButton());
    googleDriveLoadBtn?.addEventListener("click", () => void openGoogleDrivePicker());
    googleDriveSaveBtn?.addEventListener("click", async () => {
      if (await runPlayerUiBeforeAction("save")) void saveMmlToGoogleDrive();
    });
    codeHelpBtn?.addEventListener("click", () => openCodeHelpDialog());
    codeHelpClose?.addEventListener("click", () => codeHelpDialog?.close());
    mmiFullPreviewBtn?.addEventListener("click", () => void toggleMmiSelectedPreview());
    mmiAllPreviewBtn?.addEventListener("click", () => void toggleMmiAllPreview());
    mmiImportClear?.addEventListener("click", () => clearMmiImportSelection());
    mmiImportReloadFile?.addEventListener("click", () => openSourceFilePicker());
    mmiImportGoogleDriveLoad?.addEventListener("click", () => void openGoogleDrivePicker());
    mmiImportCancel?.addEventListener("click", () => closeMmiImportDialog(null));
    mmiImportApply?.addEventListener("click", () => applyMmiImportDialog());
    mmiImportDialog?.addEventListener("cancel", (event) => {
      event.preventDefault();
      stopMidiPreview();
      closeMmiImportDialog(null);
    });
    mmiImportDialog?.addEventListener("close", () => {
      stopMidiPreview();
      if (googlePickerSuspendedCloseDialogs.has(mmiImportDialog)) {
        googlePickerSuspendedCloseDialogs.delete(mmiImportDialog);
        return;
      }
      if (pendingMmiImport) resolveMmiImportDialog(null);
    });
    sf2File?.addEventListener("change", () => { if (sf2File.files?.[0]) void loadUserSf2(); });
    soundFontLoadBtn?.addEventListener("click", openSf2Picker);
    soundFontResetBtn?.addEventListener("click", () => void restoreDefaultSoundFont());
    playToggleBtn.addEventListener("click", async () => {
      if (isPlaying) { stopPlayback(false); return; }
      if (await runPlayerUiBeforePlay()) void playFromCurrent();
    });
    rewindBtn.addEventListener("click", () => void rewindToStart());
    loopPlayback?.addEventListener("change", () => writePref("loop", loopPlayback.checked ? "1" : "0"));
    speedControlButton?.addEventListener("click", () => toggleControlPopover(speedControlButton, speedControlPopover));
    volumeControlButton?.addEventListener("click", () => toggleControlPopover(volumeControlButton, volumeControlPopover));
    muteControlButton?.addEventListener("click", () => toggleControlPopover(muteControlButton, muteControlPopover));
    speedResetBtn?.addEventListener("click", resetPlaybackSpeed);
    volumeResetBtn?.addEventListener("click", resetOutputVolume);
    speedSlider?.addEventListener("input", applyPlaybackSpeed);
    speedSlider?.addEventListener("change", applyPlaybackSpeed);
    volumeSlider?.addEventListener("input", applyOutputVolume);
    progressSlider.addEventListener("pointerdown", () => {
      isSeeking = true;
      seekPreviewLastBucket = -1;
      stopSeekPreviewAudio();
    });
    progressSlider.addEventListener("pointerup", () => { isSeeking = false; handleSeekInput(true); });
    progressSlider.addEventListener("pointercancel", () => { isSeeking = false; handleSeekInput(true); });
    progressSlider.addEventListener("touchend", () => { isSeeking = false; handleSeekInput(true); }, { passive: true });
    progressSlider.addEventListener("input", () => handleSeekInput(false));
    progressSlider.addEventListener("change", () => handleSeekInput(true));
    tempoMarkerLayer?.addEventListener("click", handleTempoMarkerLayerClick);
    tempoEditApply?.addEventListener("click", applyTempoEditFromDialog);
    tempoEditForm?.addEventListener("submit", event => { event.preventDefault(); applyTempoEditFromDialog(); });
    tempoEditCancel?.addEventListener("click", () => tempoEditDialog?.close());
    tempoEditBpm?.addEventListener("change", normalizeTempoEditBpmInput);
    tempoEditBpm?.addEventListener("blur", normalizeTempoEditBpmInput);
    tempoEditBpm?.addEventListener("input", syncTempoEditApplyState);
    tempoEditDialog?.addEventListener("close", () => {
      selectedTempoMarker = null;
      if (!tempoEditSuppressCloseResume) resumePlaybackAfterTempoEdit();
    });
    pianoRoll?.addEventListener("click", handlePianoRollClick);
    pianoRoll?.addEventListener("pointermove", handlePianoRollPointerMove);
    pianoRoll?.addEventListener("pointerleave", clearPianoRollTempoHover);
    pianoRoll?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        togglePianoRoll();
      }
    });
    installPianoRollRefreshHooks();
    installTimelineActivityRefreshHooks();
    // v2 가로 피아노롤(js/horizontal-roll.js)이 재생 상태·노트·템포·MIDI 악기를 읽고 재생 위치를 옮기는 통로.
    window.__mobibardV2Bridge = Object.freeze({
      getNotes: () => getVisiblePianoRollNotes(),
      getTemporalIndex: () => { getVisiblePianoRollNotes(); return pianoRollTemporalIndex; },
      temporalWindow,
      getVersion: () => scheduleCacheVersion,
      getDuration: () => getPianoRollRenderDuration(),
      getCurrent: () => (isPlaying ? getCurrentPlaybackOffset() : currentOffset),
      isPlaying: () => Boolean(isPlaying),
      getColors: () => buildPianoRollCanvasColors(),
      getTempoMap: () => getPianoRollTempoMap(),
      beatToSeconds: pianoRollBeatToSeconds,
      secondsToBeat: pianoRollSecondsToBeat,
      getTempoMarkers: () => (Array.isArray(scheduleCache?.tempoMarkers) ? scheduleCache.tempoMarkers : []),
      isOverride: () => Boolean(playbackSourceOverride || playbackMidiOriginalOverride),
      getSplitMarkers: () => {
        if (playbackSourceOverride || playbackMidiOriginalOverride) return [];
        try { return getScoreSplitMarkers() || []; } catch (_) { return []; }
      },
      editTempo: marker => {
        if (playbackSourceOverride || playbackMidiOriginalOverride || !marker) return;
        void openTempoEditDialog(marker);
      },
      addTempo: (beat, time, bpm) => {
        if (playbackSourceOverride || playbackMidiOriginalOverride) return;
        void openTempoEditDialog({ insert: true, beat: Number(beat) || 0, time: Number(time) || 0, bpm: Number(bpm) || 120, part: -1 });
      },
      deleteTempo: marker => {
        if (playbackSourceOverride || playbackMidiOriginalOverride || !marker || !((Number(marker.beat) || 0) > 1e-6)) return;
        applyTempoStructureEdit("delete", Number(marker.beat) || 0, 0, marker.time);
      },
      beginSeek() {
        isSeeking = true;
        seekPreviewLastBucket = -1;
        stopSeekPreviewAudio();
      },
      seek(seconds, commit) {
        const max = Math.max(0, Number(progressSlider.max) || 0);
        progressSlider.value = String(Math.max(0, Math.min(max, Number(seconds) || 0)));
        if (commit) isSeeking = false;
        handleSeekInput(Boolean(commit));
      },
      getMidiImport: () => pendingMidiImport || null,
      getMidiGroups: () => (Array.isArray(pendingMidiSettings?.groups) ? pendingMidiSettings.groups : []),
      getIncludedGroupIds: () => { try { return getMidiIncludedGroupIds(); } catch (_) { return []; } },
      previewInstrument: (groupId, fromSeconds, button) => previewMidiInstrument(groupId, button || null, "", { fromSeconds }),
      // 드럼 채널 종류: 북 "skin" · 심벌즈 "metal" · 드럼 세트 "any" · 드럼이 아니면 ""
      getDrumPartKinds: () => {
        const keys = normalizePresetKeyArray(partPresetKeys);
        return getDrumSimplifyPartMask().map((on, index) => !on ? "" : /^0:12(?!\d)/.test(keys[index]) ? "skin" : /^0:13(?!\d)/.test(keys[index]) ? "metal" : "any");
      },
      partLabel: index => PART_LABELS[index],
      text: (key, args) => i18nText(key, args)
    });
    window.dispatchEvent(new CustomEvent("mobibard:v2-bridge-ready"));

    // 스페이스: 팝업(대화상자·메뉴)이 열려 있지 않으면 포커스와 상관없이 재생/중단.
    // document 캡처 단계에서 받는다(공간 사운드 창은 window 캡처에서 먼저 처리하고 전파를 멈춘다).
    function isAnyPopupOpen() {
      return [...document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"]')].some(el => {
        if (el.tagName === "DIALOG") return el.open;
        if (el.hidden || el.closest("[hidden]") || el.classList.contains("sr-mini-mode")) return false;
        if (!el.getClientRects().length) return false;
        const style = getComputedStyle(el);
        return style.visibility !== "hidden" && style.display !== "none";
      });
    }
    document.addEventListener("keydown", event => {
      if (event.code !== "Space" && event.key !== " ") return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      if (isAnyPopupOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const button = document.getElementById("playToggleBtn");
      if (button && !button.disabled) button.click();
    }, true);
    copyBtn.addEventListener("click", async () => {
      if (!(await runPlayerUiBeforeAction("copy"))) return;
      void copyVisibleMml();
    });
    // 지금 MML과 채널 악기를 모비시어터 새 창으로 넘긴다(팝업 차단을 피하려고 클릭 안에서 바로 연다).
    theaterBtn?.addEventListener("click", () => {
      let payload;
      try {
        payload = buildRhythmGamePayload();
      } catch (err) {
        showToast(shortError(err), "error");
        return;
      }
      const fallbackTitle = i18nText("mml.title");
      const win = window.MobibardTheaterLink?.open({
        kind: "mml",
        title: payload.title === fallbackTitle ? "" : payload.title,
        mml: payload.mml,
        instruments: payload.instruments
      });
      if (!win) { showToast(i18nText("ui.popup_blocked"), "error"); return; }
      stopPlayback(true);
    });
    pasteBtn.addEventListener("click", () => void openPasteMmlDialog());
    pasteMmlCancel?.addEventListener("click", () => pasteMmlDialog?.close());
    pasteMmlApply?.addEventListener("click", event => {
      event.preventDefault();
      void applyPasteMmlDialog();
    });
    pasteMmlForm?.addEventListener("submit", event => {
      event.preventDefault();
      void applyPasteMmlDialog();
    });
    pasteMmlDialog?.addEventListener("close", () => {
      if (pasteMmlStatus) pasteMmlStatus.textContent = "";
    });
    audioSaveBtn?.addEventListener("click", async () => {
      if (await runPlayerUiBeforeAction("audio")) void exportCurrentMmlAudioOgg();
    });
    saveBtn.addEventListener("click", async () => {
      if (await runPlayerUiBeforeAction("save")) void saveVisibleMml();
    });
    midiSaveBtn?.addEventListener("click", async () => {
      if (await runPlayerUiBeforeAction("save")) void saveMidiFile();
    });
    rhythmGameBtn?.addEventListener("click", () => {
      openMobiBeatsWindow();
    });
    rhythmGameClose?.addEventListener("click", closeRhythmGameLayer);
    rhythmGameFrame?.addEventListener("load", handleRhythmGameFrameLoad);
    window.addEventListener("message", handleRhythmGameMessage);
    partSoundBtn?.addEventListener("click", () => void openPartSoundDialog());
    initSpatialRoom();
    partSoundCancel?.addEventListener("click", () => partSoundDialog?.close());
    partSoundApply?.addEventListener("click", () => applyPartSoundDialog());
    partSoundPresetSelect?.addEventListener("change", () => applyPartSoundPresetToDraft(partSoundPresetSelect.value));
    partSoundPresetSave?.addEventListener("click", () => void saveDraftSoundPreset());
    partSoundPresetDelete?.addEventListener("click", () => void deleteSelectedSoundPreset());
    for (const button of playbackChannelButtons) {
      button.addEventListener("click", () => {
        const index = clampInt(Number(button.dataset.playbackChannelIndex), 0, PART_SLOT_MAX - 1);
        const next = partMuteStates.slice();
        next[index] = !next[index];
        applyPartMuteStates(next);
      });
    }
    for (const button of document.querySelectorAll("[data-playback-all]")) {
      button.addEventListener("click", () => {
        const start = Number(button.dataset.playbackAll) * 6;
        const next = partMuteStates.slice();
        const mute = next.slice(start, start + 6).every(muted => !muted);
        next.fill(mute, start, start + 6);
        applyPartMuteStates(next);
      });
    }
    $("midiRecommendCancelBtn")?.addEventListener("click", () => midiRecommendDialog?.close());
    $("midiRecommendOkBtn")?.addEventListener("click", applyMidiRecommendation);
    midiRecommendDialog?.querySelectorAll("[data-midi-recommend] button").forEach(button => {
      button.addEventListener("click", () => {
        if (button.disabled) return;
        midiRecommendOptions[button.parentElement.dataset.midiRecommend] = Number(button.dataset.value);
        syncMidiRecommendDialog();
      });
    });
    midiConvertReloadFile?.addEventListener("click", () => { if (!midiConvertBusy) openSourceFilePicker(); });
    midiConvertGoogleDriveLoad?.addEventListener("click", () => { if (!midiConvertBusy) void openGoogleDrivePicker(); });
    midiConvertApply?.addEventListener("click", () => requestMidiConvert({ force: true }));
    midiConvertCancel?.addEventListener("click", () => {
      if (midiConvertBusy) return;
      stopMidiPreview();
      if (midiAppliedSettingsSnapshot) {
        pendingMidiSettings = cloneMidiPendingSettings(midiAppliedSettingsSnapshot);
        updateMidiConvertSummary();
        updateMidiQuantizeToggle();
        renderMidiRoleList();
        renderActiveMidiInstrumentList();
        updateMidiRoleControls();
        try { window.dispatchEvent(new CustomEvent("mobibard:midi-settings-cancelled")); } catch (_) {}
        return;
      }
      pendingMidiImport = null;
      pendingMidiSettings = null;
      midiConvertDialog?.close();
    });
    midiConvertDialog?.addEventListener("cancel", (event) => {
      if (midiConvertBusy) event.preventDefault();
    });
    midiConvertDialog?.addEventListener("close", () => {
      stopMidiPreview();
      if (!midiConvertBusy) setMidiConvertBusy(false);
      if (midiChannelList) {
        midiChannelList.style.height = "";
        midiChannelList.style.minHeight = "";
        midiChannelList.style.maxHeight = "";
      }
    });
    window.addEventListener("resize", () => {
      if (midiConvertDialog?.open) scheduleMidiInstrumentListHeightSync();
      requestPianoRollRefresh(true);
    });
    window.addEventListener("mobibard:score-split-markers-changed", () => {
      mainHighlightRenderSignature = "";
      partHighlightRenderSignatures = Array.from({ length: PART_SLOT_MAX }, () => "");
      updateVisibleHighlight();
      requestPianoRollRefresh(true);
    });
    partSoundDialog?.addEventListener("close", () => { stopMidiPreview(); revertLivePartSounds(); });
    themeToggleBtn?.addEventListener("click", toggleTheme);
    mainMml.addEventListener("paste", handleEditorMmlPaste);
    mainMml.addEventListener("input", () => {
      const generatedByPlayerUi = mainMml.dataset.playerUiApply === "1";
      if (!generatedByPlayerUi) normalizeTextareaCommands(mainMml);
      syncPartsFromMain({ generatedByPlayerUi });
    });
    mainMml.addEventListener("scroll", syncHighlightScroll);
    mainMmlHighlight?.addEventListener("click", handleCodeScoreSplitMarkerClick);
    mainMmlHighlight?.addEventListener("keydown", handleCodeScoreSplitMarkerKeydown);
    partMmlHighlights.forEach(highlight => {
      highlight?.addEventListener("click", handleCodeScoreSplitMarkerClick);
      highlight?.addEventListener("keydown", handleCodeScoreSplitMarkerKeydown);
    });
    partTexts.forEach((t, i) => {
      t.addEventListener("paste", handleEditorMmlPaste);
      t.addEventListener("input", () => {
        normalizeTextareaCommands(t);
        syncMainFromParts();
      });
      t.addEventListener("scroll", () => syncPartHighlightScroll(i));
    });
    tabs.forEach(btn => btn.addEventListener("click", () => selectTab(btn.dataset.tab)));
    // 이전 MML 편집 초안 캐시는 더 이상 사용하지 않는다.
    // MIDI/파일 불러오기 설정 캐시(midiConvertLastSettings)는 별도 키이므로 유지한다.
    try { localStorage.removeItem(PREF_PREFIX + "mmlDraft"); } catch (_) {}
    await migrateLegacySoundBankToStack();
    normalizeTextareaCommands(mainMml);
    syncPartsFromMain();
    applyPlaybackSpeed(false);
    applyOutputVolume();
    updateSoundFontUi();
    updateSoundPresetControls();
    updatePartMuteControl();
    updateGoogleDriveControls();
    scheduleGoogleAutoReconnect();
    updateCharCount();
    rebuildSchedulePreviewSilently();
    requestPianoRollRefresh(true);
  }

  function updateSimpleVersionLink(language = "") {
    if (!simpleVersionBtn) return;
    const requested = window.MobibardI18n?.normalizeLanguage(language || languageSelect?.value || document.documentElement.lang) || "en";
    try {
      const url = new URL("../simple/index.html", window.location.href);
      url.searchParams.set("lang", requested);
      simpleVersionBtn.href = url.href;
    } catch (_) {
      simpleVersionBtn.href = `../simple/index.html?lang=${encodeURIComponent(requested)}`;
    }
  }

  async function handleLanguageChange() {
    if (!languageSelect) return;
    const requested = window.MobibardI18n?.normalizeLanguage(languageSelect.value) || "en";
    writePref("language", requested);
    const applied = await window.MobibardI18n?.setLanguage(requested, { persist: false, source: "user" });
    updateSimpleVersionLink(applied || requested);
  }

  function i18nText(key, values = []) {
    return window.MobibardI18n?.t?.(key, values) || String(key);
  }

  function defaultMidiSoundPresetLabel() {
    return i18nText(DEFAULT_MIDI_SOUND_PRESET_KEY);
  }

  function setAccountMenuOpen(open) {
    if (!accountMenu || !accountMenuButton) return;
    const next = Boolean(open);
    if (next) closeAllControlPopovers();
    accountMenu.hidden = !next;
    accountMenuButton.setAttribute("aria-expanded", next ? "true" : "false");
    if (next) {
      updateAccountUi();
      if (isGoogleConnected()) void loadGoogleUserProfile();
    }
  }

  function toggleAccountMenu() {
    setAccountMenuOpen(Boolean(accountMenu?.hidden));
  }

  function handleAccountMenuOutsidePointer(event) {
    if (accountMenu?.hidden) return;
    if (event?.target?.closest?.(".account-menu-wrap")) return;
    setAccountMenuOpen(false);
  }

  function handleAccountMenuKeydown(event) {
    if (event?.key !== "Escape" || accountMenu?.hidden) return;
    event.preventDefault();
    setAccountMenuOpen(false);
    accountMenuButton?.focus();
  }

  function getControlPopoverPairs() {
    return [
      [speedControlButton, speedControlPopover],
      [volumeControlButton, volumeControlPopover],
      [muteControlButton, muteControlPopover]
    ].filter(([button, popover]) => button && popover);
  }

  function closeAllControlPopovers(exceptPopover = null) {
    for (const [button, popover] of getControlPopoverPairs()) {
      if (popover === exceptPopover) continue;
      popover.hidden = true;
      button.setAttribute("aria-expanded", "false");
    }
  }

  function positionControlPopover(popover) {
    if (!popover || popover.hidden) return;
    const viewportPadding = 8;
    popover.classList.remove("place-below");
    popover.style.removeProperty("--popover-shift-x");

    let rect = popover.getBoundingClientRect();
    if (rect.top < viewportPadding) {
      popover.classList.add("place-below");
      rect = popover.getBoundingClientRect();
    }

    let shiftX = 0;
    if (rect.left < viewportPadding) shiftX = viewportPadding - rect.left;
    if (rect.right > window.innerWidth - viewportPadding) {
      shiftX += window.innerWidth - viewportPadding - rect.right;
    }
    if (shiftX) popover.style.setProperty("--popover-shift-x", `${Math.round(shiftX)}px`);
  }

  function setControlPopoverOpen(button, popover, open) {
    if (!button || !popover) return;
    const next = Boolean(open);
    if (next) {
      setAccountMenuOpen(false);
      closeAllControlPopovers(popover);
    }
    popover.hidden = !next;
    button.setAttribute("aria-expanded", next ? "true" : "false");
    if (next) {
      requestAnimationFrame(() => {
        positionControlPopover(popover);
        popover.querySelector('a[href], input, button, [tabindex]:not([tabindex="-1"])')?.focus({ preventScroll: true });
      });
    } else {
      popover.classList.remove("place-below");
      popover.style.removeProperty("--popover-shift-x");
    }
  }

  function toggleControlPopover(button, popover) {
    setControlPopoverOpen(button, popover, Boolean(popover?.hidden));
  }

  function handleControlPopoverOutsidePointer(event) {
    if (event?.target?.closest?.(".compact-control-wrap")) return;
    closeAllControlPopovers();
  }

  function handleControlPopoverKeydown(event) {
    if (event?.key !== "Escape") return;
    const openPair = getControlPopoverPairs().find(([, popover]) => !popover.hidden);
    if (!openPair) return;
    event.preventDefault();
    closeAllControlPopovers();
    openPair[0]?.focus();
  }

  function handleLocaleChange(event) {
    updateSimpleVersionLink(event?.detail?.language || "");
    applyTheme(document.documentElement.dataset.theme, false);
    updateAccountUi();
    updateGoogleDriveControls();
    updatePlayButton();
    applyPlaybackSpeed(false);
    applyOutputVolume();
    updatePartMuteControl();
    updateSoundFontUi();
    updateSoundPresetControls();
    if (mmiImportDialog?.open) updateMmiImportSelectionState();
    if (pianoRollEmpty && !pianoRollEmpty.hidden && pianoRollRangeLabel) {
      pianoRollRangeLabel.textContent = i18nText("roll.title");
    }
    if (midiConvertDialog?.open) refreshMidiConvertLocale();
  }

  function openHeaderShortcutLink() {
    if (!midiSiteLinks) return;
    const url = midiSiteLinks.value;
    midiSiteLinks.value = "";
    if (!url || !HEADER_SHORTCUT_LINKS.has(url)) return;

    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (opened) {
      try { opened.opener = null; } catch (_) {}
    }
  }

  function trackScoreCopy(scope) {
    const event = { name: "score_copy", params: { page: "player", copy_scope: String(scope || "all") } };
    try {
      const analytics = window.MobibardAnalytics;
      if (analytics && typeof analytics.logEvent === "function") {
        analytics.logEvent(event.name, event.params);
      } else {
        const queueKey = "__MOBIBARD_ANALYTICS_QUEUE__";
        const queue = Array.isArray(window[queueKey]) ? window[queueKey] : (window[queueKey] = []);
        queue.push(event);
        if (queue.length > 100) queue.splice(0, queue.length - 100);
      }
    } catch (_) {}
  }

  function loadPlaybackPrefs() {
    const savedVolumeText = readPref("volume");
    if (savedVolumeText != null && savedVolumeText !== "") {
      const savedVolume = Number(savedVolumeText);
      if (Number.isFinite(savedVolume)) volumeSlider.value = String(Math.max(0, Math.min(150, Math.round(savedVolume))));
    }

    const savedSpeedText = readPref("speed");
    if (savedSpeedText != null && savedSpeedText !== "") {
      const savedSpeed = Number(savedSpeedText);
      if (Number.isFinite(savedSpeed)) speedSlider.value = String(Math.max(0.75, Math.min(1.5, savedSpeed)));
    }

    const savedLoop = readPref("loop");
    if (loopPlayback && savedLoop != null) loopPlayback.checked = savedLoop === "1";
  }


  function defaultPartPresetKeys() {
    return Array.from({ length: PART_SLOT_MAX }, () => DEFAULT_PART_PRESET_KEY);
  }

  function normalizePresetKeyArray(input, fallback = DEFAULT_PART_PRESET_KEY) {
    const source = Array.isArray(input) ? input : [];
    return Array.from({ length: PART_SLOT_MAX }, (_, i) => sanitizePresetKey(source[i] || fallback));
  }

  function normalizePresetAutoArray(input, fallback = true) {
    const source = Array.isArray(input) ? input : [];
    return Array.from({ length: PART_SLOT_MAX }, (_, i) => (typeof source[i] === "boolean" ? source[i] : fallback));
  }

  // 자동인 채널의 소리를 지금의 자동 소리로 바꿔 넣는다.
  function resolveAutoPresetKeys(keys, autoFlags) {
    const out = normalizePresetKeyArray(keys);
    const flags = normalizePresetAutoArray(autoFlags);
    const auto = getAutoPartPresetKeys();
    return out.map((key, i) => (flags[i] ? auto[i] : key));
  }

  function loadPartPresetAutoPrefs() {
    const saved = readPref("partPresetAuto");
    let flags = null;
    if (saved) {
      try {
        const arr = JSON.parse(saved);
        if (Array.isArray(arr)) flags = normalizePresetAutoArray(arr);
      } catch (_) {}
    }
    // 이전 버전: 채널 전체가 자동 소리와 같으면 모두 자동, 아니면 모두 직접 고름으로 옮긴다.
    if (!flags) flags = normalizePresetAutoArray([], samePresetKeys(partPresetKeys, getAutoPartPresetKeys()));
    partPresetAuto = flags;
    const resolved = resolveAutoPresetKeys(partPresetKeys, partPresetAuto);
    if (!samePresetKeys(resolved, partPresetKeys)) {
      partPresetKeys = resolved;
      notifyPartInstrumentsChanged();
    }
  }

  function savePartPresetAutoPrefs() {
    partPresetAuto = normalizePresetAutoArray(partPresetAuto);
    writePref("partPresetAuto", JSON.stringify(partPresetAuto));
  }

  function samePresetKeys(a, b) {
    const aa = normalizePresetKeyArray(a);
    const bb = normalizePresetKeyArray(b);
    return aa.every((key, i) => key === bb[i]);
  }

  function loadPartSoundPrefs() {
    const saved = readPref("partPresetKeys");
    if (!saved) return;
    try {
      const arr = JSON.parse(saved);
      if (!Array.isArray(arr)) return;
      partPresetKeys = normalizePresetKeyArray(arr);
    } catch (_) {
      partPresetKeys = defaultPartPresetKeys();
    }    notifyPartInstrumentsChanged();
  }

  function savePartSoundPrefs() {
    partPresetKeys = normalizePresetKeyArray(partPresetKeys);
    writePref("partPresetKeys", JSON.stringify(partPresetKeys));
    notifyPartInstrumentsChanged();
  }

  // 채널 악기가 바뀌었음을 옵션 쪽(위 구역)에 알린다. 한 번에 여러 번 바뀌어도 한 번만 알린다.
  let partInstrumentsNotifyPending = false;
  function notifyPartInstrumentsChanged() {
    if (partInstrumentsNotifyPending) return;
    partInstrumentsNotifyPending = true;
    setTimeout(() => {
      partInstrumentsNotifyPending = false;
      try { window.dispatchEvent(new CustomEvent("mobibard:part-instruments-changed")); } catch (_) {}
    }, 0);
  }

  // 드럼 간소화 대상 파트(0~5): 채널 악기가 드럼(뱅크 128) 또는 기본 음색의 마비노기 북(12) · 심벌즈(13)이면 대상.
  // 단, MIDI 수동 배정에서 드럼 그룹과 일반 악기 그룹을 섞어 고른 채널은 빼낸다.
  function getDrumSimplifyPartMask() {
    const keys = normalizePresetKeyArray(partPresetKeys);
    const mobibard = soundFontUsesMobibardMapping();
    const mixed = [false, false, false, false, false, false];
    const snapshot = midiAppliedSettingsSnapshot;
    if (pendingMidiImport && snapshot && normalizeArrangeSettings(snapshot.arrange).manual) {
      const groupMap = new Map((snapshot.groups || []).map(group => [String(group.id), group]));
      const isDrumGroup = group => Boolean(group?.isBeat || group?.isDrumNoteGroup || Number.isInteger(group?.drumMidi));
      getMidiExportChannelConfigs(snapshot).slice(0, 6).forEach((channel, index) => {
        const selected = (channel.selectedInstrumentGroups || []).map(id => groupMap.get(String(id))).filter(Boolean);
        const drums = selected.filter(isDrumGroup).length;
        mixed[index] = drums > 0 && drums < selected.length;
      });
    }
    return keys.map((key, index) => {
      if (mixed[index]) return false;
      const m = /^(\d+):(\d+)/.exec(String(key || ""));
      if (!m) return false;
      const bank = Number(m[1]), program = Number(m[2]);
      return bank === 128 || (mobibard && bank === 0 && (program === 12 || program === 13));
    });
  }
  window.MobibardPlayerDrumParts = getDrumSimplifyPartMask;

  // 음계 바꾸기에서 빼는 채널: 드럼 소리를 쓰는 채널 + 드럼 노트가 배정된 채널.
  // 채널 악기를 다른 소리로 바꿨거나 메뉴얼에서 일반 악기와 섞었어도, 드럼 노트가 하나라도 들어가면 뺀다.
  window.MobibardPlayerScaleSkipParts = (pending = false) => {
    const settings = pending ? pendingMidiSettings : midiAppliedSettingsSnapshot;
    const mask = pending ? new Array(PART_SLOT_MAX).fill(false) : Array.from({ length: PART_SLOT_MAX }, (_, index) => Boolean(getDrumSimplifyPartMask()[index]));
    if (!pendingMidiImport || !settings) return mask;
    const arrange = normalizeArrangeSettings(settings.arrange);
    if (arrange.manual) {
      const groupMap = new Map((settings.groups || []).map(group => [String(group.id), group]));
      getMidiExportChannelConfigs(settings).forEach((channel, position) => {
        const drum = (channel.selectedInstrumentGroups || []).some(id => {
          const group = groupMap.get(String(id));
          return Boolean(group?.isBeat || group?.isDrumNoteGroup || Number.isInteger(group?.drumMidi));
        });
        if (drum) mask[position] = true;
      });
      return mask;
    }
    [arrange, ...(isParallelScore() ? [arrangeBOf(settings)] : [])].forEach((score, scoreIndex) => {
      arrangeActiveRows(score).forEach((id, index) => { if (ARRANGE_DRUM_IDS.includes(id)) mask[scoreIndex * 6 + score.mainCount + index] = true; });
    });
    return mask;
  };

  function loadMidiPartSoundPresetPrefs() {
    const saved = readPref("midiPartPresetKeys");
    if (!saved) return;
    try {
      const arr = JSON.parse(saved);
      if (!Array.isArray(arr)) return;
      midiPartPresetKeys = normalizePresetKeyArray(arr);
      midiPartPresetName = readPref("midiPartPresetName") || defaultMidiSoundPresetLabel();
    } catch (_) {
      midiPartPresetKeys = null;
      midiPartPresetName = defaultMidiSoundPresetLabel();
    }
  }

  function saveMidiPartSoundPresetPrefs() {
    if (!Array.isArray(midiPartPresetKeys)) return;
    midiPartPresetKeys = normalizePresetKeyArray(midiPartPresetKeys);
    writePref("midiPartPresetKeys", JSON.stringify(midiPartPresetKeys));
    writePref("midiPartPresetName", midiPartPresetName || defaultMidiSoundPresetLabel());
  }

  function loadPianoRollPrefs() {
    pianoRollExpanded = readPref("pianoRollExpanded") === "1";
    applyPianoRollExpandedState(false);
  }

  function togglePianoRoll() {
    pianoRollExpanded = !pianoRollExpanded;
    applyPianoRollExpandedState(true);
    requestPianoRollRefresh(true);
  }

  function handlePianoRollClick(event) {
    const toggleControl = event?.target?.closest?.(".piano-roll-corner");
    if (toggleControl && pianoRoll?.contains(toggleControl)) {
      event.preventDefault();
      event.stopPropagation();
      togglePianoRoll();
      return;
    }

    const splitMarker = findPianoRollSplitMarkerAtEvent(event);
    if (splitMarker) {
      event.preventDefault();
      event.stopPropagation();
      navigateToScoreSplitMarker(splitMarker, { openCode: true });
      return;
    }

    // 템포 가로선은 순수 표시 요소다. 왼쪽의 T숫자 라벨만 편집 버튼으로 동작한다.
    const marker = findPianoRollTempoMarkerAtEvent(event);
    if (marker) {
      event.preventDefault();
      event.stopPropagation();
      openTempoEditDialog(marker);
      return;
    }
    togglePianoRoll();
  }

  function handlePianoRollPointerMove(event) {
    const toggleControl = event?.target?.closest?.(".piano-roll-corner");
    const splitMarker = toggleControl ? null : findPianoRollSplitMarkerAtEvent(event);
    const tempoMarker = (toggleControl || splitMarker) ? null : findPianoRollTempoMarkerAtEvent(event);
    if (splitMarker === pianoRollHoveredSplitMarker && tempoMarker === pianoRollHoveredTempoMarker) return;
    pianoRollHoveredSplitMarker = splitMarker;
    pianoRollHoveredTempoMarker = tempoMarker;
    pianoRoll?.classList.toggle("split-label-hover", Boolean(splitMarker));
    pianoRoll?.classList.toggle("tempo-label-hover", Boolean(tempoMarker));
    requestPianoRollRefresh(false);
  }

  function clearPianoRollTempoHover() {
    if (!pianoRollHoveredTempoMarker && !pianoRollHoveredSplitMarker) return;
    pianoRollHoveredTempoMarker = null;
    pianoRollHoveredSplitMarker = null;
    pianoRoll?.classList.remove("tempo-label-hover", "split-label-hover");
    requestPianoRollRefresh(false);
  }

  function findPianoRollSplitMarkerAtEvent(event) {
    if (playbackSourceOverride || playbackMidiOriginalOverride) return null;
    const stage = pianoRoll?.querySelector?.(".piano-roll-stage");
    const markers = getScoreSplitMarkers();
    if (!stage || !markers.length) return null;

    const rect = stage.getBoundingClientRect();
    const x = Number(event?.clientX) - rect.left;
    const y = Number(event?.clientY) - rect.top;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > rect.width || y < 0 || y > rect.height) return null;

    const keyHeight = Math.min(getPianoRollKeyHeight(), Math.max(18, rect.height * 0.72));
    const fallAreaHeight = Math.max(12, rect.height - keyHeight);
    if (y > fallAreaHeight + 7) return null;

    const duration = scheduleCache?.duration || Number(progressSlider?.max) || 0;
    const current = Math.max(0, Math.min(duration || Infinity, Number(currentOffset) || 0));
    const fallWindow = pianoRollExpanded ? PIANO_ROLL_FALL_WINDOW_EXPANDED : PIANO_ROLL_FALL_WINDOW_COLLAPSED;
    const pxPerSec = fallAreaHeight / fallWindow;
    const visibleEnd = current + fallWindow;

    for (const marker of markers) {
      const time = Math.max(0, Number(marker?.time) || 0);
      if (time < current - 0.03 || time > visibleEnd + 0.03) continue;
      const rawY = fallAreaHeight - ((time - current) * pxPerSec);
      if (rawY < -1 || rawY > fallAreaHeight + 1) continue;
      const lineY = Math.max(0.5, Math.min(fallAreaHeight - 0.5, Math.round(rawY) + 0.5));
      const label = String(marker?.label || `S${marker?.id || 1}`);
      const labelWidth = measurePianoRollSplitLabelWidth(label);
      const labelHeight = 17;
      const labelX = Math.max(4, rect.width - labelWidth - 5);
      const labelY = Math.max(2, Math.min(fallAreaHeight - labelHeight - 2, lineY - labelHeight - 2));
      const labelHit = x >= labelX - 4 && x <= labelX + labelWidth + 4 && y >= labelY - 4 && y <= labelY + labelHeight + 4;
      if (labelHit) return marker;
    }
    return null;
  }

  function findPianoRollTempoMarkerAtEvent(event) {
    const stage = pianoRoll?.querySelector?.(".piano-roll-stage");
    const markers = Array.isArray(scheduleCache?.tempoMarkers) ? scheduleCache.tempoMarkers : [];
    if (!stage || !markers.length) return null;

    const rect = stage.getBoundingClientRect();
    const x = Number(event?.clientX) - rect.left;
    const y = Number(event?.clientY) - rect.top;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > rect.width || y < 0 || y > rect.height) return null;

    const keyHeight = Math.min(getPianoRollKeyHeight(), Math.max(18, rect.height * 0.72));
    const fallAreaHeight = Math.max(12, rect.height - keyHeight);
    if (y > fallAreaHeight + 7) return null;

    const duration = scheduleCache?.duration || Number(progressSlider?.max) || 0;
    const current = Math.max(0, Math.min(duration || Infinity, Number(currentOffset) || 0));
    const fallWindow = pianoRollExpanded ? PIANO_ROLL_FALL_WINDOW_EXPANDED : PIANO_ROLL_FALL_WINDOW_COLLAPSED;
    const pxPerSec = fallAreaHeight / fallWindow;
    const visibleEnd = current + fallWindow;
    let best = null;
    let bestDistance = Infinity;

    for (const marker of markers) {
      const time = Math.max(0, Number(marker?.time) || 0);
      if (time < current - 0.03 || time > visibleEnd + 0.03) continue;
      const rawY = fallAreaHeight - ((time - current) * pxPerSec);
      if (rawY < -1 || rawY > fallAreaHeight + 1) continue;
      const lineY = Math.max(0.5, Math.min(fallAreaHeight - 0.5, Math.round(rawY) + 0.5));
      const bpm = Math.max(1, Math.round(Number(marker?.bpm) || 120));
      const labelWidth = measurePianoRollTempoLabelWidth(bpm);
      const labelHeight = 17;
      const labelX = 5;
      const labelY = Math.max(2, Math.min(fallAreaHeight - labelHeight - 2, lineY - labelHeight - 2));
      const labelHit = x >= labelX - 3 && x <= labelX + labelWidth + 3 && y >= labelY - 3 && y <= labelY + labelHeight + 3;
      if (labelHit && 0 < bestDistance) {
        best = marker;
        bestDistance = 0;
      }
    }
    return best;
  }


  function measurePianoRollTempoLabelWidth(bpm) {
    const fallback = Math.max(31, 7 * String(`T${bpm}`).length + 12);
    if (!(pianoRollCanvas instanceof HTMLCanvasElement)) return fallback;
    const ctx = pianoRollCanvas.getContext("2d");
    if (!ctx) return fallback;
    ctx.save();
    ctx.font = `950 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const width = Math.ceil(ctx.measureText(`T${bpm}`).width) + 12;
    ctx.restore();
    return Math.max(31, width);
  }

  function applyPianoRollExpandedState(persist) {
    if (!pianoRoll) return;
    pianoRoll.classList.toggle("expanded", pianoRollExpanded);
    pianoRoll.setAttribute("aria-expanded", pianoRollExpanded ? "true" : "false");
    pianoRoll.setAttribute("aria-label", pianoRollExpanded ? i18nText("roll.collapse") : i18nText("roll.expand"));
    pianoRoll.title = pianoRollExpanded ? i18nText("roll.collapse_help") : i18nText("roll.expand_help");
    if (pianoRollToggleLabel) pianoRollToggleLabel.textContent = pianoRollExpanded ? i18nText("ui.collapse") : i18nText("ui.expand");
    if (persist) writePref("pianoRollExpanded", pianoRollExpanded ? "1" : "0");
  }

  function getPianoRollRenderDuration() {
    return scheduleCache?.duration || Number(progressSlider?.max) || 0;
  }

  function requestPianoRollRefresh(settle = false) {
    if (!pianoRoll || !pianoRollCanvas) return;

    const run = () => updatePianoRoll(currentOffset, getPianoRollRenderDuration(), true);
    const raf = typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame.bind(window)
      : (callback) => window.setTimeout(callback, 16);
    const caf = typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function"
      ? window.cancelAnimationFrame.bind(window)
      : window.clearTimeout.bind(window);

    if (pianoRollRefreshRaf) caf(pianoRollRefreshRaf);
    pianoRollRefreshRaf = raf(() => {
      pianoRollRefreshRaf = 0;
      run();
      // 레이아웃 계산 직후 한 번 더 그려서 접힘/펼침 직후 캔버스 비율이 늘어나 보이는 현상을 줄인다.
      raf(run);
    });

    if (settle) {
      clearTimeout(pianoRollRefreshSettleTimer);
      pianoRollRefreshSettleTimer = setTimeout(run, 240);
    }
  }

  function installPianoRollRefreshHooks() {
    const stage = pianoRoll?.querySelector(".piano-roll-stage");
    if (!stage) return;

    if (typeof ResizeObserver === "function") {
      try { pianoRollResizeObserver?.disconnect?.(); } catch (_) {}
      let lastWidth = -1;
      let lastHeight = -1;
      pianoRollResizeObserver = new ResizeObserver((entries) => {
        const rect = entries?.[0]?.contentRect;
        const width = Math.round((rect?.width || stage.clientWidth || 0) * 10);
        const height = Math.round((rect?.height || stage.clientHeight || 0) * 10);
        if (width === lastWidth && height === lastHeight) return;
        lastWidth = width;
        lastHeight = height;
        requestPianoRollRefresh(false);
      });
      pianoRollResizeObserver.observe(stage);
    }

    stage.addEventListener("transitionend", (event) => {
      if (!event || event.propertyName === "height" || event.propertyName === "all") {
        requestPianoRollRefresh(false);
      }
    });

    if (document.readyState === "complete") {
      requestPianoRollRefresh(true);
    } else {
      window.addEventListener("load", () => requestPianoRollRefresh(true), { once: true });
    }
  }

  function loadPartMutePrefs() {
    const saved = readPref("playbackChannelAudibleV8");
    if (!saved) {
      partMuteStates = Array.from({ length: PART_SLOT_MAX }, () => false);
      return;
    }
    try {
      const audible = JSON.parse(saved);
      if (!Array.isArray(audible)) throw new Error("invalid preference");
      // 저장값에 없는 채널(예: 병렬 악보 B 채널 7~12)은 들리는 상태로 시작한다.
      partMuteStates = Array.from({ length: PART_SLOT_MAX }, (_, i) => audible[i] === false);
    } catch (_) {
      partMuteStates = Array.from({ length: PART_SLOT_MAX }, () => false);
    }
  }

  function savePartMutePrefs() {
    partMuteStates = Array.from({ length: PART_SLOT_MAX }, (_, i) => Boolean(partMuteStates[i]));
    writePref("playbackChannelAudibleV8", JSON.stringify(partMuteStates.map(muted => !muted)));
  }

  function loadThemePref() {
    const savedTheme = readPref("theme");
    applyTheme(savedTheme === "dark" ? "dark" : "light", false);
  }

  function toggleTheme() {
    const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    applyTheme(current === "dark" ? "light" : "dark", true);
  }

  function applyTheme(theme, persist = true) {
    const resolved = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = resolved;
    if (themeToggleBtn) {
      const toggleLabel = i18nText("theme.toggle");
      themeToggleBtn.dataset.currentTheme = resolved;
      delete themeToggleBtn.dataset.targetTheme;
      themeToggleBtn.setAttribute("aria-pressed", resolved === "dark" ? "true" : "false");
      themeToggleBtn.setAttribute("aria-label", toggleLabel);
      themeToggleBtn.title = toggleLabel;
      if (themeModeText) themeModeText.textContent = toggleLabel;
    }
    if (persist) writePref("theme", resolved);
    pianoRollLastDataSignature = "";
    requestTimelineActivityRefresh(true);
    updatePianoRoll(currentOffset, scheduleCache?.duration || Number(progressSlider?.max) || 0, true);
  }

  function readPref(name) {
    try { return localStorage.getItem(PREF_PREFIX + name); }
    catch (_) { return null; }
  }

  function writePref(name, value) {
    try { localStorage.setItem(PREF_PREFIX + name, String(value)); }
    catch (_) {}
    scheduleGoogleSettingsSave();
  }

  function writeLocalPrefOnly(name, value) {
    try { localStorage.setItem(PREF_PREFIX + name, String(value)); }
    catch (_) {}
  }

  function removeLocalPrefOnly(name) {
    try { localStorage.removeItem(PREF_PREFIX + name); }
    catch (_) {}
  }

  function readLocalJsonPref(name) {
    const raw = readPref(name);
    if (!raw) return null;
    try { return JSON.parse(raw); }
    catch (_) { return null; }
  }

  function writeLocalJsonPref(name, value) {
    try { writeLocalPrefOnly(name, JSON.stringify(value)); return true; }
    catch (_) { return false; }
  }

  function shouldGoogleAutoReconnect() {
    return readPref(GOOGLE_AUTO_RECONNECT_PREF) === "1";
  }

  function setGoogleAutoReconnect(enabled) {
    writeLocalPrefOnly(GOOGLE_AUTO_RECONNECT_PREF, enabled ? "1" : "0");
  }

  function googleClientId() {
    return String(GOOGLE_CONFIG.clientId || GOOGLE_CONFIG.clientID || GOOGLE_CONFIG.CLIENT_ID || "").trim();
  }

  function googleApiKey() {
    return String(GOOGLE_CONFIG.apiKey || GOOGLE_CONFIG.API_KEY || "").trim();
  }

  function googleAppId() {
    return String(GOOGLE_CONFIG.appId || GOOGLE_CONFIG.APP_ID || "").trim();
  }

  function isGoogleConnected() {
    return Boolean(googleAccessToken) && Date.now() < googleTokenExpiresAt - 30000;
  }

  function clearGoogleTokenExpiryTimer() {
    if (googleTokenExpiryTimer) {
      window.clearTimeout(googleTokenExpiryTimer);
      googleTokenExpiryTimer = 0;
    }
  }

  function scheduleGoogleTokenExpiryRefresh() {
    clearGoogleTokenExpiryTimer();
    if (!googleAccessToken || !Number.isFinite(googleTokenExpiresAt) || !googleTokenExpiresAt) return;
    const delay = Math.max(0, googleTokenExpiresAt - Date.now() - 30000);
    googleTokenExpiryTimer = window.setTimeout(() => {
      if (!isGoogleConnected()) {
        clearGoogleTokenState(true);
        updateGoogleDriveControls(i18nText("ui.login_required"));
      } else {
        updateGoogleDriveControls();
        scheduleGoogleTokenExpiryRefresh();
      }
    }, delay + 250);
  }

  function clearGoogleTokenCache() {
    removeLocalPrefOnly(GOOGLE_TOKEN_CACHE_PREF);
  }

  function currentRhythmGameTitle() {
    const name = String(googleDriveMmlFileName || suggestedMmlSaveFileName || "")
      .replace(/\.(txt|mml|mid|midi|kar|xmi|hmp|hmi|mod|s3m|xm|it|seq|xgm|vgm|vgz|gym|s98|mus|musx|mnx(?:\.json)?|mscz|mscx|musicxml|xml|mxl|mmi|gp3|gp4|gp5|gpx|gp|tab|vsq|vsqx|vpr|ust|ustx|svp|s5p|ccs)$/i, "")
      .replace(/[_-]+/g, " ")
      .trim();
    return name || i18nText("mml.title");
  }

  function buildRhythmGamePayload() {
    normalizeTextareaCommands(mainMml);
    // 병렬 악보: 모비시어터 · 모비비츠는 6채널까지라 악보 A만 넘긴다.
    const parallelA = partSlots() > 6 && typeof window.MobibardScoreMml === "function";
    const mml = parallelA
      ? normalizeMmlForCopy(window.MobibardScoreMml(mainMml?.value || "", 0))
      : normalizeMmlForDisplay(mainMml?.value || "");
    const parsed = parseSharedMabinogiMml(mml, { maxParts: 6, padToParts: 6 });
    const activeChannelCount = (parsed.parts || []).filter(part =>
      (part.notes || []).some(note => Number(note.volume ?? 8) > 0)
    ).length;
    if (!activeChannelCount) throw new Error(i18nText("game.no_channel"));

    return {
      title: currentRhythmGameTitle(),
      mml,
      instruments: normalizePresetKeyArray(partPresetKeys).slice(0, 6),
      channelCount: activeChannelCount
    };
  }

  function setRhythmGameLoading(message, mode = "loading") {
    if (rhythmGameLoadingText) rhythmGameLoadingText.textContent = message;
    if (rhythmGameLoading) {
      rhythmGameLoading.hidden = false;
      rhythmGameLoading.dataset.mode = mode;
    }
    if (rhythmGameStatus) rhythmGameStatus.textContent = message;
  }

  function hideRhythmGameLoading(message = i18nText("game.ready")) {
    if (rhythmGameLoading) rhythmGameLoading.hidden = true;
    if (rhythmGameStatus) rhythmGameStatus.textContent = message;
  }

  function clearRhythmGameLoadTimer() {
    if (!rhythmGameLoadTimer) return;
    window.clearTimeout(rhythmGameLoadTimer);
    rhythmGameLoadTimer = 0;
  }

  function startRhythmGameLoadTimer(stage = "ready_timeout") {
    clearRhythmGameLoadTimer();
    rhythmGameLoadTimer = window.setTimeout(() => {
      if (rhythmGameLayer?.hidden) return;
      const timedOut = stage === "ready_timeout"
        ? !rhythmGameFrameReady
        : rhythmGameFrameReady && rhythmGamePayloadPending;
      if (!timedOut) return;

      rhythmGamePayloadPending = false;
      const message = stage === "payload_timeout"
        ? i18nText("game.send_fail")
        : i18nText("game.load_fail");
      setRhythmGameLoading(message, "error");
    }, 10000);
  }

  function sendRhythmGamePayload() {
    if (!rhythmGameFrameReady || !rhythmGamePendingPayload || !rhythmGameFrame?.contentWindow) return;
    setRhythmGameLoading(i18nText("mml.send_inst"));
    rhythmGamePayloadPending = true;
    rhythmGameFrame.contentWindow.postMessage({
      type: "MML_RHYTHM_LOAD",
      payload: rhythmGamePendingPayload
    }, MOBIBEATS_TARGET_ORIGIN);
    startRhythmGameLoadTimer("payload_timeout");
  }

  // 모비비츠를 새 창으로 열고 지금 MML과 채널 악기를 넘긴다(plugins/common/mobibeats-link.js).
  function openMobiBeatsWindow() {
    let payload;
    try {
      payload = buildRhythmGamePayload();
    } catch (err) {
      showToast([i18nText("game.open_fail"), shortError(err)].filter(Boolean).join(": "), "error");
      return;
    }
    const fallbackTitle = i18nText("mml.title");
    const win = window.MobibardBeatsLink?.open({
      title: payload.title === fallbackTitle ? "" : payload.title,
      mml: payload.mml,
      instruments: payload.instruments,
      sourceLabel: "MML"
    });
    if (!win) { showToast(i18nText("ui.popup_blocked"), "error"); return; }
    stopPlayback(true);
    stopMidiPreview();
  }

  function openRhythmGameLayer() {
    if (!rhythmGameLayer || !rhythmGameFrame) return;
    try {
      rhythmGamePendingPayload = buildRhythmGamePayload();
    } catch (err) {
      showToast([i18nText("game.open_fail"), shortError(err)].filter(Boolean).join(": "), "error");
      return;
    }

    const currentUrl = String(rhythmGameFrame.getAttribute("src") || "");

    stopPlayback(true);
    stopMidiPreview();
    rhythmGameLayer.hidden = false;
    rhythmGameLayer.setAttribute("aria-hidden", "false");
    document.body.classList.add("rhythm-game-open");
    setRhythmGameLoading(i18nText("game.loading"));

    if (!rhythmGameFrameReady || currentUrl === "about:blank") {
      rhythmGameFrameReady = false;
      rhythmGameFrame.src = MOBIBEATS_URL;
      startRhythmGameLoadTimer();
    } else {
      sendRhythmGamePayload();
    }
    requestAnimationFrame(() => rhythmGameClose?.focus());
  }

  function closeRhythmGameLayer() {
    if (!rhythmGameLayer || rhythmGameLayer.hidden) return;
    try { rhythmGameFrame?.contentWindow?.MobiBeats?.pause?.(); } catch (_) {}
    clearRhythmGameLoadTimer();
    rhythmGamePayloadPending = false;
    rhythmGamePendingPayload = null;
    rhythmGameLayer.hidden = true;
    rhythmGameLayer.setAttribute("aria-hidden", "true");
    document.body.classList.remove("rhythm-game-open");
    if (rhythmGameStatus) rhythmGameStatus.textContent = i18nText("game.preparing");
    rhythmGameBtn?.focus();
  }

  function handleRhythmGameFrameLoad() {
    if (!rhythmGameFrame) return;
    const loadedUrl = String(rhythmGameFrame.getAttribute("src") || "");
    if (!loadedUrl || loadedUrl === "about:blank" || rhythmGameFrameReady) return;
    if (!rhythmGameLayer?.hidden) {
      setRhythmGameLoading(i18nText("game.wait_ready"));
      startRhythmGameLoadTimer();
    }
  }

  function isTrustedRhythmGameMessage(event) {
    if (!rhythmGameFrame?.contentWindow || event.source !== rhythmGameFrame.contentWindow) return false;
    if (window.location.origin === "null") return event.origin === "null";
    return event.origin === window.location.origin;
  }

  function handleRhythmGameMessage(event) {
    if (!isTrustedRhythmGameMessage(event)) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;

    if (data.type === "MML_RHYTHM_READY") {
      rhythmGameFrameReady = true;
      clearRhythmGameLoadTimer();
      if (!rhythmGameLayer?.hidden && rhythmGamePendingPayload) sendRhythmGamePayload();
      return;
    }

    if (data.type === "MML_RHYTHM_LOADED") {
      clearRhythmGameLoadTimer();
      rhythmGamePayloadPending = false;
      hideRhythmGameLoading(i18nText("game.ready"));
      try { rhythmGameFrame.contentWindow.focus(); } catch (_) {}
      return;
    }

    if (data.type === "MML_RHYTHM_ERROR") {
      clearRhythmGameLoadTimer();
      rhythmGamePayloadPending = false;
      const message = String(data.message || data.payload?.message || i18nText("game.data_fail"));
      setRhythmGameLoading(message, "error");
      return;
    }

    if (data.type === "MML_RHYTHM_CLOSE") {
      closeRhythmGameLayer();
    }
  }

  function saveGoogleTokenCache(response = {}) {
    if (!googleAccessToken || !Number.isFinite(googleTokenExpiresAt) || Date.now() >= googleTokenExpiresAt - 30000) {
      clearGoogleTokenCache();
      return;
    }
    const payload = {
      accessToken: googleAccessToken,
      expiresAt: googleTokenExpiresAt,
      cachedAt: Date.now(),
      scope: String(response.scope || GOOGLE_DRIVE_SCOPE)
    };
    try {
      writeLocalPrefOnly(GOOGLE_TOKEN_CACHE_PREF, JSON.stringify(payload));
      scheduleGoogleTokenExpiryRefresh();
    } catch (_) {
      clearGoogleTokenCache();
    }
  }

  function restoreGoogleTokenCache() {
    if (isGoogleConnected()) return true;
    const raw = readPref(GOOGLE_TOKEN_CACHE_PREF);
    if (!raw) return false;
    try {
      const data = JSON.parse(raw);
      const token = String(data?.accessToken || data?.access_token || "");
      const expiresAt = Number(data?.expiresAt || data?.expires_at || 0);
      if (!token || !Number.isFinite(expiresAt) || Date.now() >= expiresAt - 30000) {
        clearGoogleTokenCache();
        return false;
      }
      googleAccessToken = token;
      googleTokenExpiresAt = expiresAt;
      scheduleGoogleTokenExpiryRefresh();
      void loadGoogleUserProfile();
      return true;
    } catch (_) {
      clearGoogleTokenCache();
      return false;
    }
  }

  function clearGoogleTokenState(clearCache = false) {
    googleAccessToken = "";
    googleTokenExpiresAt = 0;
    clearGoogleTokenExpiryTimer();
    clearTimeout(googleSettingsSaveTimer);
    clearGoogleUserProfile();
    if (clearCache) clearGoogleTokenCache();
  }

  function resetGoogleSessionState(clearCache = false) {
    clearGoogleTokenState(clearCache);
    googleDriveMmlFileName = "";
    googleDriveMmlFolderId = "";
  }


  function clearGoogleUserProfile(refresh = true) {
    googleUserProfile = null;
    googleUserProfileToken = "";
    googleUserProfilePromise = null;
    if (refresh) updateAccountUi();
  }

  function updateAccountUi() {
    const connected = isGoogleConnected();
    const profile = connected && googleUserProfile ? googleUserProfile : {};
    const displayName = connected
      ? (String(profile.displayName || "").trim() || i18nText("account.user"))
      : i18nText("account.guest");
    const email = connected ? String(profile.emailAddress || "").trim() : "";
    const photo = connected ? String(profile.photoLink || "").trim() : "";

    if (accountMenuName) accountMenuName.textContent = displayName;
    if (accountMenuEmail) {
      accountMenuEmail.textContent = email;
      accountMenuEmail.hidden = !email;
    }
    if (accountAvatarImg) {
      const target = photo || GUEST_AVATAR_URL;
      if (accountAvatarImg.getAttribute("src") !== target) accountAvatarImg.src = target;
      accountAvatarImg.alt = "";
    }
    if (accountMenuButton) {
      accountMenuButton.dataset.connected = connected ? "true" : "false";
      accountMenuButton.setAttribute("aria-label", connected ? displayName : i18nText("account.menu"));
      accountMenuButton.title = connected ? displayName : i18nText("account.menu");
    }
  }

  async function loadGoogleUserProfile(force = false) {
    if (!isGoogleConnected()) {
      clearGoogleUserProfile();
      return null;
    }
    const token = googleAccessToken;
    if (!force && googleUserProfileToken === token && googleUserProfile) {
      updateAccountUi();
      return googleUserProfile;
    }
    if (!force && googleUserProfilePromise && googleUserProfileToken === token) {
      return googleUserProfilePromise;
    }

    googleUserProfileToken = token;
    googleUserProfilePromise = (async () => {
      try {
        const fields = encodeURIComponent("user(displayName,emailAddress,photoLink)");
        const response = await fetch(`${GOOGLE_DRIVE_API_BASE}/about?fields=${fields}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!response.ok) throw new Error(`Google profile HTTP ${response.status}`);
        const data = await response.json();
        if (googleAccessToken !== token) return null;
        const user = data?.user || {};
        googleUserProfile = {
          displayName: String(user.displayName || ""),
          emailAddress: String(user.emailAddress || ""),
          photoLink: String(user.photoLink || "")
        };
      } catch (_) {
        if (googleAccessToken === token) googleUserProfile = {};
      } finally {
        if (googleAccessToken === token) updateAccountUi();
        if (googleUserProfileToken === token) googleUserProfilePromise = null;
      }
      return googleUserProfile;
    })();
    return googleUserProfilePromise;
  }

  function updateGoogleDriveControls(message = "") {
    const hasClient = Boolean(googleClientId());
    const hasPickerKey = Boolean(googleApiKey());
    const connected = isGoogleConnected();
    if (googleLoginBtn) {
      googleLoginBtn.disabled = !hasClient;
      const googleLoginLabel = googleLoginBtn.querySelector(".google-login-label");
      const labelText = i18nText(connected ? "auth.logout" : "auth.login");
      if (googleLoginLabel) {
        googleLoginLabel.textContent = labelText;
      } else {
        googleLoginBtn.textContent = labelText;
      }
      googleLoginBtn.setAttribute("aria-label", i18nText(connected ? "google.logout" : "google.login"));
      googleLoginBtn.title = hasClient
        ? i18nText(connected ? "google.logout_help" : "google.connect_help")
        : i18nText("msg.enter_oauth");
    }
    const googleDriveLoadTitle = !hasClient
      ? i18nText("msg.enter_oauth")
      : !connected
        ? i18nText("google.connect_help")
        : !hasPickerKey
          ? i18nText("drive.select_files")
          : i18nText("drive.select_gdocs");
    if (googleDriveLoadBtn) {
      googleDriveLoadBtn.disabled = false;
      googleDriveLoadBtn.title = googleDriveLoadTitle;
    }
    if (mmiImportGoogleDriveLoad) {
      mmiImportGoogleDriveLoad.disabled = false;
      mmiImportGoogleDriveLoad.title = googleDriveLoadTitle;
    }
    if (midiConvertGoogleDriveLoad) {
      midiConvertGoogleDriveLoad.disabled = Boolean(midiConvertBusy);
      midiConvertGoogleDriveLoad.title = midiConvertBusy ? i18nText("drive.fail_load") : googleDriveLoadTitle;
    }
    if (googleDriveSaveBtn) {
      googleDriveSaveBtn.disabled = false;
      googleDriveSaveBtn.title = !hasClient
        ? i18nText("msg.enter_oauth")
        : !connected
          ? i18nText("google.connect_help")
          : i18nText("drive.save_done_mml");
    }
    if (message) showToast(message, "info");
    updateAccountUi();
    if (connected && googleUserProfileToken !== googleAccessToken) void loadGoogleUserProfile();
  }

  function openCodeHelpDialog() {
    if (codeHelpDialog?.showModal) {
      codeHelpDialog.showModal();
    } else {
      showToast([i18nText("edit.help"), i18nText("err.code_help")].filter(Boolean).join(": "), "error");
    }
  }

  const googleExternalScriptPromises = new Map();

  function loadGoogleExternalScript(src) {
    const url = String(src || "");
    if (!url) return Promise.resolve();
    if (googleExternalScriptPromises.has(url)) return googleExternalScriptPromises.get(url);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(i18nText("google.api_load_failed", [url])));
      document.head.appendChild(script);
    }).catch(error => {
      googleExternalScriptPromises.delete(url);
      throw error;
    });
    googleExternalScriptPromises.set(url, promise);
    return promise;
  }

  function waitForGoogleGlobal(test, label, timeoutMs = 10000) {
    if (test()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = window.setInterval(() => {
        if (test()) {
          window.clearInterval(timer);
          resolve();
        } else if (Date.now() - started > timeoutMs) {
          window.clearInterval(timer);
          reject(new Error(i18nText("err.lib_load", [label])));
        }
      }, 80);
    });
  }

  async function ensureGoogleIdentityLoaded() {
    if (!window.google?.accounts?.oauth2) {
      await loadGoogleExternalScript("https://accounts.google.com/gsi/client");
    }
    await waitForGoogleGlobal(() => Boolean(window.google?.accounts?.oauth2), i18nText("google.login_title"));
  }

  async function ensureGooglePickerLoaded() {
    if (!window.gapi?.load) {
      await loadGoogleExternalScript("https://apis.google.com/js/api.js");
    }
    await waitForGoogleGlobal(() => Boolean(window.gapi?.load), "Google Picker");
    if (googlePickerLoaded && window.google?.picker) return;
    await new Promise((resolve, reject) => {
      try {
        window.gapi.load("picker", {
          callback: () => { googlePickerLoaded = true; resolve(); },
          onerror: () => reject(new Error(i18nText("google.picker_fail"))),
          timeout: 10000,
          ontimeout: () => reject(new Error(i18nText("google.picker_timeout")))
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  function googleLoginRequiredError() {
    return new Error(i18nText("google.session_expired"));
  }

  function requireGoogleAccessToken() {
    if (isGoogleConnected() || restoreGoogleTokenCache()) return googleAccessToken;
    clearGoogleTokenState(true);
    updateGoogleDriveControls(i18nText("ui.login_required"));
    throw googleLoginRequiredError();
  }

  async function requestGoogleAccessTokenInteractive() {
    if (isGoogleConnected() || restoreGoogleTokenCache()) return googleAccessToken;
    const clientId = googleClientId();
    if (!clientId) throw new Error(i18nText("google.client_id_missing"));
    await ensureGoogleIdentityLoaded();
    return new Promise((resolve, reject) => {
      try {
        if (!googleTokenClient) {
          googleTokenClient = window.google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: GOOGLE_DRIVE_SCOPE,
            include_granted_scopes: true,
            callback: () => {}
          });
        }
        googleTokenClient.callback = (response) => {
          if (!response || response.error) {
            reject(new Error(response?.error_description || response?.error || i18nText("google.login_fail")));
            return;
          }
          googleAccessToken = String(response.access_token || "");
          const expiresIn = Math.max(60, Number(response.expires_in) || 3600);
          googleTokenExpiresAt = Date.now() + expiresIn * 1000;
              setGoogleAutoReconnect(true);
          saveGoogleTokenCache(response);
          void loadGoogleUserProfile(true);
          updateGoogleDriveControls();
          resolve(googleAccessToken);
        };
        googleTokenClient.requestAccessToken({ prompt: "select_account" });
      } catch (err) {
        reject(err);
      }
    });
  }

  async function ensureGoogleSessionForDriveAction() {
    if (isGoogleConnected() || restoreGoogleTokenCache()) return googleAccessToken;
    updateGoogleDriveControls(i18nText("google.login_wait"));
    await requestGoogleAccessTokenInteractive();
    setGoogleAutoReconnect(true);
    const appliedDriveSettings = await loadGoogleSettingsOrFallbackLocal();
    updateGoogleDriveControls(appliedDriveSettings ? i18nText("google.cfg_applied") : i18nText("cfg.local"));
    return googleAccessToken;
  }

  function scheduleGoogleAutoReconnect() {
    if (!shouldGoogleAutoReconnect() || !googleClientId()) return;
    if (restoreGoogleTokenCache()) {
      updateGoogleDriveControls(i18nText("google.restored"));
      window.setTimeout(() => void applyGoogleSettingsAfterSessionRestore(i18nText("google.restored")), 100);
      return;
    }
    updateGoogleDriveControls(i18nText("ui.login_required"));
  }

  async function applyGoogleSettingsAfterSessionRestore(fallbackMessage = i18nText("google.restored")) {
    if (!isGoogleConnected()) return;
    const appliedDriveSettings = await loadGoogleSettingsOrFallbackLocal();
    updateGoogleDriveControls(appliedDriveSettings ? i18nText("google.cfg_applied") : fallbackMessage);
  }

  async function handleGoogleLoginButton() {
    if (isGoogleConnected()) {
      setGoogleAutoReconnect(false);
      resetGoogleSessionState(true);
      updateGoogleDriveControls();
      showToast(i18nText("google.logout_done"), "info");
      return;
    }
    try {
      updateGoogleDriveControls();
      showToast(i18nText("google.login_wait"), "info");
      await requestGoogleAccessTokenInteractive();
      setGoogleAutoReconnect(true);
      const appliedDriveSettings = await loadGoogleSettingsOrFallbackLocal();
      updateGoogleDriveControls();
      showToast(appliedDriveSettings ? i18nText("google.cfg_applied") : i18nText("google.connected"), "success");
    } catch (err) {
      resetGoogleSessionState(true);
      updateGoogleDriveControls();
      showToast(`${i18nText("google.login_fail_short")}: ${shortError(err)}`, "error");
    }
  }

  function driveQueryString(text) {
    return String(text || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  }

  function appendGoogleDriveParams(url, params = {}) {
    const query = Object.entries(params)
      .filter(([, value]) => value != null && value !== "")
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join("&");
    if (!query) return url;
    return `${url}${url.includes("?") ? "&" : "?"}${query}`;
  }

  function googleDriveSupportsAllDrivesParams(extra = {}) {
    return { supportsAllDrives: "true", ...extra };
  }

  function googleDriveListParams(extra = {}) {
    return { supportsAllDrives: "true", includeItemsFromAllDrives: "true", ...extra };
  }

  function isGoogleDriveNotFoundError(err) {
    return /(?:^|\b)(?:404|notFound|File not found)(?:\b|:)/i.test(String(err?.message || err || ""));
  }

  function clearRememberedGoogleDriveSaveFolder() {
    googleDriveSaveFolderId = "";
    googleDriveSaveFolderName = "";
    removeLocalPrefOnly("googleDriveSaveFolderId");
    removeLocalPrefOnly("googleDriveSaveFolderName");
    scheduleGoogleSettingsSave();
  }

  function isGoogleDriveNativeEditorMime(mimeType = "") {
    const type = String(mimeType || "").toLowerCase();
    return type.startsWith("application/vnd.google-apps.")
      && type !== GOOGLE_DRIVE_FOLDER_MIME
      && type !== GOOGLE_DRIVE_SHORTCUT_MIME;
  }

  function isGoogleDocsDocumentMime(mimeType = "") {
    return String(mimeType || "").toLowerCase() === GOOGLE_DOCS_DOCUMENT_MIME;
  }

  async function googleDriveFetch(url, options = {}, retry = true) {
    const token = requireGoogleAccessToken();
    const headers = new Headers(options.headers || {});
    headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(url, { ...options, headers });
    if (response.status === 401 && retry) {
      clearGoogleTokenState(true);
        updateGoogleDriveControls(i18nText("ui.login_required"));
      throw googleLoginRequiredError();
    }
    return response;
  }

  async function googleDriveJson(url, options = {}) {
    const response = await googleDriveFetch(url, options);
    if (!response.ok) throw new Error(await googleDriveErrorMessage(response));
    return response.json();
  }

  async function googleDriveErrorMessage(response) {
    try {
      const data = await response.json();
      return data?.error?.message || `${response.status} ${response.statusText}`;
    } catch (_) {
      try { return await response.text() || `${response.status} ${response.statusText}`; }
      catch (__) { return `${response.status} ${response.statusText}`; }
    }
  }

  function createMultipartBody(metadata, content, contentType) {
    const boundary = `mobibard_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    const body = new Blob([
      `--${boundary}\r\n`,
      "Content-Type: application/json; charset=UTF-8\r\n\r\n",
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\n`,
      `Content-Type: ${contentType}\r\n\r\n`,
      content,
      `\r\n--${boundary}--`
    ], { type: `multipart/related; boundary=${boundary}` });
    return { body, contentType: `multipart/related; boundary=${boundary}` };
  }

  async function uploadGoogleDriveTextFile({ fileId = "", name, text, parents = null, mimeType = "text/plain" }) {
    const metadata = { name, mimeType };
    if (parents && !fileId) metadata.parents = parents;
    const multipart = createMultipartBody(metadata, text, `${mimeType}; charset=UTF-8`);
    const encodedId = encodeURIComponent(fileId);
    const baseUrl = fileId
      ? `${GOOGLE_DRIVE_UPLOAD_BASE}/files/${encodedId}`
      : `${GOOGLE_DRIVE_UPLOAD_BASE}/files`;
    const url = appendGoogleDriveParams(baseUrl, googleDriveSupportsAllDrivesParams({
      uploadType: "multipart",
      fields: "id,name,modifiedTime,webViewLink,parents"
    }));
    const method = fileId ? "PATCH" : "POST";
    return googleDriveJson(url, {
      method,
      headers: { "Content-Type": multipart.contentType },
      body: multipart.body
    });
  }

  async function uploadGoogleDriveBinaryFile({ fileId = "", name, bytes, parents = null, mimeType = GOOGLE_SOUND_BANK_MIME }) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    const metadata = { name, mimeType };
    if (parents && !fileId) metadata.parents = parents;
    const encodedId = encodeURIComponent(fileId);
    const baseUrl = fileId
      ? `${GOOGLE_DRIVE_UPLOAD_BASE}/files/${encodedId}`
      : `${GOOGLE_DRIVE_UPLOAD_BASE}/files`;
    const initUrl = appendGoogleDriveParams(baseUrl, googleDriveSupportsAllDrivesParams({
      uploadType: "resumable",
      fields: "id,name,modifiedTime,size,mimeType,parents"
    }));
    const method = fileId ? "PATCH" : "POST";
    const initResponse = await googleDriveFetch(initUrl, {
      method,
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(view.byteLength)
      },
      body: JSON.stringify(metadata)
    });
    if (!initResponse.ok) throw new Error(await googleDriveErrorMessage(initResponse));
    const sessionUrl = initResponse.headers.get("Location");
    if (!sessionUrl) throw new Error("Google Drive did not return an upload session URL.");
    const uploadResponse = await googleDriveFetch(sessionUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: new Blob([view], { type: mimeType })
    });
    if (!uploadResponse.ok) throw new Error(await googleDriveErrorMessage(uploadResponse));
    return uploadResponse.json();
  }

  async function findGoogleSoundBankCacheFile() {
    const q = encodeURIComponent(`name = '${driveQueryString(GOOGLE_SOUND_BANK_FILE_NAME)}' and trashed = false`);
    const url = `${GOOGLE_DRIVE_API_BASE}/files?spaces=appDataFolder&pageSize=1&q=${q}&fields=files(id,name,modifiedTime,size,mimeType)`;
    const data = await googleDriveJson(url);
    return Array.isArray(data.files) && data.files.length ? data.files[0] : null;
  }

  async function downloadGoogleDriveBinary(fileId) {
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, googleDriveSupportsAllDrivesParams({ alt: "media" }));
    const response = await googleDriveFetch(url);
    if (!response.ok) throw new Error(await googleDriveErrorMessage(response));
    return new Uint8Array(await response.arrayBuffer());
  }

  async function deleteGoogleDriveFile(fileId) {
    if (!fileId) return false;
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, googleDriveSupportsAllDrivesParams());
    const response = await googleDriveFetch(url, { method: "DELETE" });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(await googleDriveErrorMessage(response));
    return true;
  }

  async function findGoogleMmlFolder() {
    const q = `name = '${driveQueryString(GOOGLE_MML_FOLDER_NAME)}' and mimeType = '${GOOGLE_DRIVE_FOLDER_MIME}' and trashed = false`;
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files`, googleDriveListParams({
      spaces: "drive",
      corpora: "allDrives",
      pageSize: "1",
      q,
      fields: "files(id,name,mimeType,modifiedTime,webViewLink,capabilities,driveId)"
    }));
    const data = await googleDriveJson(url);
    return Array.isArray(data.files) && data.files.length ? data.files[0] : null;
  }

  async function createGoogleMmlFolder() {
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files`, googleDriveSupportsAllDrivesParams({
      fields: "id,name,mimeType,modifiedTime,webViewLink,capabilities,driveId"
    }));
    return googleDriveJson(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: GOOGLE_MML_FOLDER_NAME,
        mimeType: GOOGLE_DRIVE_FOLDER_MIME,
        parents: ["root"]
      })
    });
  }

  async function ensureGoogleMmlFolder() {
    if (googleDriveMmlFolderId) {
      try {
        const cached = await validateGoogleDriveFolder(googleDriveMmlFolderId, { requireWritable: true });
        googleDriveMmlFolderId = cached.id;
        return googleDriveMmlFolderId;
      } catch (err) {
        if (!isGoogleDriveNotFoundError(err)) throw err;
        googleDriveMmlFolderId = "";
      }
    }
    const existing = await findGoogleMmlFolder();
    if (existing?.id) {
      try {
        const folder = await validateGoogleDriveFolder(existing.id, { requireWritable: true });
        googleDriveMmlFolderId = folder.id || existing.id;
        return googleDriveMmlFolderId;
      } catch (_) {
        googleDriveMmlFolderId = "";
      }
    }
    const created = await createGoogleMmlFolder();
    if (!created?.id) throw new Error(i18nText("drive.folder_create_fail", [GOOGLE_MML_FOLDER_NAME]));
    googleDriveMmlFolderId = created.id;
    return googleDriveMmlFolderId;
  }

  function loadGoogleDriveFolderPrefs() {
    googleDriveSaveFolderId = String(readPref("googleDriveSaveFolderId") || "").trim();
    googleDriveSaveFolderName = String(readPref("googleDriveSaveFolderName") || "").trim();
  }

  function rememberGoogleDriveSaveFolder(id, name) {
    googleDriveSaveFolderId = String(id || "").trim();
    googleDriveSaveFolderName = String(name || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (googleDriveSaveFolderId) writePref("googleDriveSaveFolderId", googleDriveSaveFolderId);
    if (googleDriveSaveFolderName) writePref("googleDriveSaveFolderName", googleDriveSaveFolderName);
  }

  async function validateGoogleDriveFolder(folderId, { requireWritable = false } = {}) {
    const id = String(folderId || "").trim();
    if (!id) throw new Error(i18nText("drive.folder_required"));
    const meta = await getGoogleDriveFileMeta(id, "id,name,mimeType,trashed,capabilities,driveId,shortcutDetails");
    let folder = meta;
    if (folder?.mimeType === GOOGLE_DRIVE_SHORTCUT_MIME && folder.shortcutDetails?.targetId) {
      folder = await getGoogleDriveFileMeta(folder.shortcutDetails.targetId, "id,name,mimeType,trashed,capabilities,driveId");
    }
    if (!folder?.id) throw new Error(i18nText("drive.folder_not_found"));
    if (folder.trashed) throw new Error(i18nText("drive.folder_trashed", [folder.name || i18nText("drive.selected_dir")]));
    if (folder.mimeType !== GOOGLE_DRIVE_FOLDER_MIME) throw new Error(i18nText("drive.not_folder"));
    if (requireWritable && folder.capabilities && folder.capabilities.canAddChildren === false) {
      throw new Error(i18nText("drive.folder_no_permission", [folder.name || i18nText("drive.selected_dir")]));
    }
    return {
      id: folder.id,
      name: folder.name || GOOGLE_MML_FOLDER_NAME,
      driveId: folder.driveId || "",
      capabilities: folder.capabilities || null
    };
  }

  async function resolveGoogleDriveSaveFolder(folderId, folderName) {
    try {
      const folder = await validateGoogleDriveFolder(folderId, { requireWritable: true });
      rememberGoogleDriveSaveFolder(folder.id, folder.name || folderName || GOOGLE_MML_FOLDER_NAME);
      return folder;
    } catch (err) {
      if (!isGoogleDriveNotFoundError(err)) throw err;
      clearRememberedGoogleDriveSaveFolder();
      googleDriveMmlFolderId = "";
      const fallbackId = await ensureGoogleMmlFolder();
      const fallback = await validateGoogleDriveFolder(fallbackId, { requireWritable: true });
      rememberGoogleDriveSaveFolder(fallback.id, fallback.name || GOOGLE_MML_FOLDER_NAME);
      return fallback;
    }
  }

  async function pickGoogleDriveSaveFolder() {
    requireGoogleAccessToken();
    if (!googleApiKey()) throw new Error(i18nText("google.api_key_missing"));
    showToast(i18nText("drive.folder_checking", [GOOGLE_MML_FOLDER_NAME]), "info");
    const defaultFolderId = await ensureGoogleMmlFolder();
    await ensureGooglePickerLoaded();

    return new Promise((resolve, reject) => {
      try {
        const picker = window.google?.picker;
        if (!picker) throw new Error(i18nText("google.picker_load_fail"));
        const viewId = picker.ViewId.FOLDERS || picker.ViewId.DOCS;
        const view = new picker.DocsView(viewId);
        try { view.setIncludeFolders(true); } catch (_) {}
        try { view.setSelectFolderEnabled(true); } catch (_) {}
        try { view.setMimeTypes(GOOGLE_DRIVE_FOLDER_MIME); } catch (_) {}
        try { if (defaultFolderId && typeof view.setParent === "function") view.setParent(defaultFolderId); } catch (_) {}

        const folderHint = googleDriveSaveFolderName
          ? i18nText("drive.current_selection", [googleDriveSaveFolderName])
          : i18nText("drive.default_folder", [GOOGLE_MML_FOLDER_NAME]);
        const builder = new picker.PickerBuilder()
          .setDeveloperKey(googleApiKey())
          .setOAuthToken(googleAccessToken)
          .setTitle(i18nText("drive.select_location_title", [folderHint]))
          .addView(view)
          .setCallback((data) => {
            const action = data?.[picker.Response.ACTION];
            if (action === picker.Action.CANCEL) {
              stopGooglePickerLayerWatch();
              resolve(null);
              return;
            }
            if (action !== picker.Action.PICKED) {
              forceGooglePickerLayer();
              return;
            }
            stopGooglePickerLayerWatch();
            const doc = data[picker.Response.DOCUMENTS]?.[0];
            const id = doc?.[picker.Document.ID] || "";
            const name = doc?.[picker.Document.NAME] || i18nText("drive.selected_dir");
            const mimeType = doc?.[picker.Document.MIME_TYPE] || "";
            if (!id) {
              resolve(null);
              return;
            }
            if (mimeType && mimeType !== GOOGLE_DRIVE_FOLDER_MIME) {
              showToast([i18nText("drive.save_loc"), i18nText("drive.select_folder_only")].filter(Boolean).join(": "), "info");
              resolve(null);
              return;
            }
            resolve({ id, name });
          });
        const appId = googleAppId();
        if (appId) builder.setAppId(appId);
        builder.build().setVisible(true);
        startGooglePickerLayerWatch();
        requestAnimationFrame(() => {
          forceGooglePickerLayer();
          window.setTimeout(forceGooglePickerLayer, 80);
          window.setTimeout(forceGooglePickerLayer, 240);
        });
      } catch (err) {
        stopGooglePickerLayerWatch();
        reject(err);
      }
    });
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function buildGoogleDriveDefaultMmlFileName() {
    const d = new Date();
    const stamp = [
      pad2(d.getFullYear() % 100),
      pad2(d.getMonth() + 1),
      pad2(d.getDate()),
      pad2(d.getHours()),
      pad2(d.getMinutes()),
      pad2(d.getSeconds())
    ].join("");
    return `mml_${stamp}.txt`;
  }

  function sourceNameToTxtFileName(name) {
    const cleaned = String(name == null ? "" : name)
      .replace(/\.mmlproj\.json$/i, ".mmlproj")
      .replace(/\.[^.\\/]*$/, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned ? `${cleaned}.txt` : "";
  }

  function rememberSuggestedMmlSaveFileName(name) {
    const suggested = sourceNameToTxtFileName(name);
    suggestedMmlSaveFileName = suggested ? normalizeGoogleDriveTxtFileName(suggested) : "";
  }

  function clearSuggestedMmlSaveFileName() {
    suggestedMmlSaveFileName = "";
  }

  function defaultMmlSaveFileName() {
    return suggestedMmlSaveFileName || buildGoogleDriveDefaultMmlFileName();
  }

  function defaultGoogleDriveSaveFileName() {
    return defaultMmlSaveFileName();
  }

  function defaultLocalSaveFileName() {
    return defaultMmlSaveFileName();
  }

  // 로컬 · 구글 저장 파일 이름: Editor 프로젝트(.mmlproj.json)
  function normalizeProjectSaveFileName(name) {
    const fileName = window.MabiEditorProject?.fileName;
    const fallback = String(buildGoogleDriveDefaultMmlFileName()).replace(/\.txt$/i, "");
    return typeof fileName === "function" ? fileName(name, fallback) : normalizeGoogleDriveTxtFileName(name);
  }

  function normalizeGoogleDriveTxtFileName(name) {
    const text = String(name == null ? "" : name).replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim();
    const base = text || buildGoogleDriveDefaultMmlFileName();
    return /\.txt$/i.test(base) ? base : `${base}.txt`;
  }

  async function findGoogleDriveTextFileInFolder(folderId, name) {
    if (!folderId || !name) return null;
    const q = `'${driveQueryString(folderId)}' in parents and name = '${driveQueryString(name)}' and trashed = false`;
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files`, googleDriveListParams({
      spaces: "drive",
      corpora: "allDrives",
      pageSize: "10",
      q,
      fields: "files(id,name,mimeType,modifiedTime,webViewLink,parents,driveId)"
    }));
    const data = await googleDriveJson(url);
    return Array.isArray(data.files) && data.files.length ? data.files[0] : null;
  }

  function openGoogleDriveSaveDialog({ defaultFolderId, defaultFolderName, defaultFileName, onCommit = null }) {
    const initialFolder = {
      id: defaultFolderId || googleDriveSaveFolderId || googleDriveMmlFolderId,
      name: defaultFolderName || googleDriveSaveFolderName || GOOGLE_MML_FOLDER_NAME
    };
    const initialName = normalizeProjectSaveFileName(defaultFileName || buildGoogleDriveDefaultMmlFileName());

    if (!googleDriveSaveDialog?.showModal || !googleDriveSaveFileName) {
      return inlinePrompt(
        i18nText("drive.save_name_prompt", [initialFolder.name]),
        initialName,
        { title: i18nText("drive.save"), confirmText: i18nText("ui.save") }
      ).then((entered) => entered == null ? null : ({
        folderId: initialFolder.id,
        folderName: initialFolder.name,
        fileName: normalizeProjectSaveFileName(entered)
      }));
    }

    let selectedFolder = { ...initialFolder };
    let settled = false;
    let pauseCloseResolve = false;
    let saving = false;

    const updateFolderLabel = () => {
      if (googleDriveSaveFolderNameText) googleDriveSaveFolderNameText.textContent = selectedFolder.name || GOOGLE_MML_FOLDER_NAME;
    };
    const focusFileName = () => {
      requestAnimationFrame(() => {
        try {
          googleDriveSaveFileName.focus();
          const dot = googleDriveSaveFileName.value.toLowerCase().lastIndexOf(".mmlproj");
          googleDriveSaveFileName.setSelectionRange(0, dot > 0 ? dot : googleDriveSaveFileName.value.length);
        } catch (_) {}
      });
    };
    const reopenSaveDialog = () => {
      if (settled || googleDriveSaveDialog.open) return;
      try {
        googleDriveSaveDialog.showModal();
        focusFileName();
      } catch (_) {}
    };
    const setSaveBusy = (busy, message = "") => {
      saving = busy;
      if (googleDriveSaveApply) {
        googleDriveSaveApply.disabled = busy;
        googleDriveSaveApply.textContent = busy ? i18nText("st.saving") : i18nText("ui.save");
      }
      if (googleDriveSaveCancel) googleDriveSaveCancel.disabled = busy;
      if (googleDriveSaveFolderBtn) googleDriveSaveFolderBtn.disabled = busy;
      if (googleDriveSaveFileName) googleDriveSaveFileName.disabled = busy;
      if (googleDriveSaveStatus) googleDriveSaveStatus.textContent = message || "";
    };

    return new Promise((resolve) => {
      const cleanup = () => {
        googleDriveSaveCancel?.removeEventListener("click", onCancel);
        googleDriveSaveApply?.removeEventListener("click", onSave);
        googleDriveSaveFolderBtn?.removeEventListener("click", onPickFolder);
        googleDriveSaveDialog.removeEventListener("cancel", onCancelEvent);
        googleDriveSaveDialog.removeEventListener("close", onClose);
        setSaveBusy(false);
      };
      const finish = (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };
      const closeDialog = () => {
        try { googleDriveSaveDialog.close(); } catch (_) {}
      };
      const onCancel = () => {
        if (saving) return;
        finish(null);
        closeDialog();
      };
      const onCancelEvent = (event) => {
        event.preventDefault();
        onCancel();
      };
      const onClose = () => {
        if (pauseCloseResolve) return;
        if (!settled) finish(null);
      };
      const onSave = async () => {
        if (saving) return;
        const fileName = normalizeProjectSaveFileName(googleDriveSaveFileName.value);
        googleDriveSaveFileName.value = fileName;
        setSaveBusy(true, i18nText("drive.duplicate_check"));
        try {
          const preparedFolder = await resolveGoogleDriveSaveFolder(
            selectedFolder.id || googleDriveMmlFolderId || await ensureGoogleMmlFolder(),
            selectedFolder.name || GOOGLE_MML_FOLDER_NAME
          );
          const folderId = preparedFolder.id;
          const folderName = preparedFolder.name || selectedFolder.name || GOOGLE_MML_FOLDER_NAME;
          selectedFolder = { id: folderId, name: folderName };
          updateFolderLabel();
          const existing = await findGoogleDriveTextFileInFolder(folderId, fileName);
          if (existing?.id) {
            const overwrite = await inlineConfirm(
              i18nText("drive.file_exists_confirm", [folderName, fileName]),
              { title: i18nText("drive.save"), confirmText: i18nText("ui.save") }
            );
            if (!overwrite) {
              setSaveBusy(false);
              focusFileName();
              return;
            }
          }
          const target = {
            folderId,
            folderName,
            fileName,
            overwriteFileId: existing?.id || ""
          };
          if (typeof onCommit === "function") {
            setSaveBusy(true, i18nText("drive.saving_wait"));
            const result = await onCommit(target);
            const savedName = result?.fileName || result?.name || fileName;
            const action = result?.createsNewFile === false ? i18nText("drive.overwritten") : i18nText("drive.saved");
            showToast([i18nText("drive.save_done"), i18nText("drive.save_result", [folderName, savedName, action])].filter(Boolean).join(": "), "info");
            finish(result || target);
            closeDialog();
            return;
          }
          finish(target);
          closeDialog();
        } catch (err) {
          setSaveBusy(false);
          showToast([i18nText("drive.save_fail"), shortError(err)].filter(Boolean).join(": "), "error");
          reopenSaveDialog();
        }
      };
      const onPickFolder = async () => {
        if (saving) return;
        const savedName = googleDriveSaveFileName.value;
        pauseCloseResolve = true;
        closeDialog();
        await new Promise((resolveFrame) => requestAnimationFrame(resolveFrame));
        try {
          const picked = await pickGoogleDriveSaveFolder();
          if (picked) {
            selectedFolder = { id: picked.id, name: picked.name || i18nText("drive.selected_dir") };
            rememberGoogleDriveSaveFolder(selectedFolder.id, selectedFolder.name);
          }
        } catch (err) {
          showToast([i18nText("drive.folder_select_fail"), shortError(err)].filter(Boolean).join(": "), "error");
        } finally {
          googleDriveSaveFileName.value = savedName;
          updateFolderLabel();
          pauseCloseResolve = false;
          reopenSaveDialog();
        }
      };

      updateFolderLabel();
      googleDriveSaveFileName.value = initialName;
      googleDriveSaveCancel?.addEventListener("click", onCancel);
      googleDriveSaveApply?.addEventListener("click", onSave);
      googleDriveSaveFolderBtn?.addEventListener("click", onPickFolder);
      googleDriveSaveDialog.addEventListener("cancel", onCancelEvent);
      googleDriveSaveDialog.addEventListener("close", onClose);
      googleDriveSaveDialog.showModal();
      focusFileName();
    });
  }

  function soundBankSelectionTime(meta) {
    const time = Date.parse(String(meta?.updatedAt || ""));
    return Number.isFinite(time) ? time : 0;
  }

  function normalizeGoogleSoundBankMeta(value) {
    const normalized = normalizeSoundBankSelectionMeta(value);
    if (!normalized) return null;
    return {
      ...normalized,
      fileId: normalized.mode === "custom" ? String(value?.fileId || "").trim().slice(0, 200) : ""
    };
  }

  function buildGoogleSoundBankSettingsMeta() {
    const local = readSoundBankSelectionMeta() || newDefaultSoundBankSelectionMeta("");
    return {
      ...local,
      fileId: local.mode === "custom" ? String(googleSoundBankFileId || "") : ""
    };
  }

  async function uploadSoundBankBytesToGoogle(bytes) {
    if (!googleSoundBankFileId) {
      const existing = await findGoogleSoundBankCacheFile();
      googleSoundBankFileId = existing?.id || "";
    }
    let saved;
    try {
      saved = await uploadGoogleDriveBinaryFile({
        fileId: googleSoundBankFileId,
        name: GOOGLE_SOUND_BANK_FILE_NAME,
        bytes,
        parents: googleSoundBankFileId ? null : ["appDataFolder"],
        mimeType: GOOGLE_SOUND_BANK_MIME
      });
    } catch (err) {
      if (!googleSoundBankFileId || !isGoogleDriveNotFoundError(err)) throw err;
      googleSoundBankFileId = "";
      saved = await uploadGoogleDriveBinaryFile({
        fileId: "",
        name: GOOGLE_SOUND_BANK_FILE_NAME,
        bytes,
        parents: ["appDataFolder"],
        mimeType: GOOGLE_SOUND_BANK_MIME
      });
    }
    googleSoundBankFileId = saved?.id || googleSoundBankFileId;
    return saved;
  }

  async function removeGoogleSoundBankCacheFile(fileId = "") {
    let targetId = String(fileId || googleSoundBankFileId || "").trim();
    if (!targetId) {
      try { targetId = String((await findGoogleSoundBankCacheFile())?.id || ""); } catch (_) {}
    }
    if (targetId) {
      try { await deleteGoogleDriveFile(targetId); }
      catch (err) { if (!isGoogleDriveNotFoundError(err)) throw err; }
    }
    googleSoundBankFileId = "";
  }

  function queueGoogleSoundBankSync(task) {
    const run = googleSoundBankSyncQueue
      .catch(() => false)
      .then(() => task());
    googleSoundBankSyncQueue = run;
    return run;
  }

  async function syncManualSoundBankSelectionToGoogle(bytes) {
    if (!isGoogleConnected()) return false;
    return queueGoogleSoundBankSync(async () => {
      try {
        await uploadSoundBankBytesToGoogle(bytes);
        await saveGoogleSettingsNow(true);
        return true;
      } catch (err) {
        console.warn("[Mobibard] Failed to cache sound bank in Google Drive.", err);
        return false;
      }
    });
  }

  async function syncDefaultSoundBankSelectionToGoogle(meta) {
    if (!isGoogleConnected()) return false;
    return queueGoogleSoundBankSync(async () => {
      try {
        await removeGoogleSoundBankCacheFile();
        if (meta) writeSoundBankSelectionMeta(meta);
        await saveGoogleSettingsNow(true);
        return true;
      } catch (err) {
        console.warn("[Mobibard] Failed to clear Google sound-bank cache.", err);
        return false;
      }
    });
  }

  async function applyGoogleCustomSoundBank(bytes, cloudMeta) {
    const meta = normalizeGoogleSoundBankMeta(cloudMeta);
    if (!meta || meta.mode !== "custom") throw new Error("Invalid Google sound-bank metadata.");
    if (meta.size > 0 && bytes.byteLength !== meta.size) {
      throw new Error(`Cached sound-bank size mismatch (${bytes.byteLength}/${meta.size}).`);
    }
    if (meta.sha256) {
      const actual = await sha256Hex(bytes);
      if (actual && actual !== meta.sha256) throw new Error("Cached sound-bank SHA-256 mismatch.");
    }
    const parsed = await parseSoundBank(bytes);
    window.MabiSoundBank?.restoreForcedCompat?.(parsed, meta.name, bytes.byteLength);
    stopPlayback(false);
    stopMidiPreview();
    soundFont = parsed;
    soundFontIsDefault = false;
    sf2Name = meta.name || "SoundBank";
    const api = soundBankCacheApi();
    if (api?.putActive) {
      try {
        await api.putActive({
          bytes,
          name: sf2Name,
          mimeType: meta.mimeType || GOOGLE_SOUND_BANK_MIME,
          extension: meta.extension || soundBankExtension(sf2Name),
          sha256: meta.sha256,
          updatedAt: meta.updatedAt
        });
      } catch (err) {
        console.warn("[Mobibard] Local sound-bank cache write failed after Google restore.", err);
      }
    }
    writeSoundBankSelectionMeta(meta);
    updateSoundFontUi();
    if (partSoundDialog?.open) {
      draftPartPresetKeys = normalizePresetKeyArray(draftPartPresetKeys || partPresetKeys);
      renderPartSoundRows();
      updateSoundPresetControls();
    }
  }

  async function syncSoundBankSelectionWithGoogle(cloudValue) {
    if (!isGoogleConnected()) return false;
    return queueGoogleSoundBankSync(async () => {
      try {
      const cloud = normalizeGoogleSoundBankMeta(cloudValue);
      if (cloud?.fileId) googleSoundBankFileId = cloud.fileId;
      const local = readSoundBankSelectionMeta();
      let cached = null;
      if (local?.mode === "custom") {
        try { cached = await soundBankCacheApi()?.getActive?.(); } catch (_) {}
      }
      const localTime = soundBankSelectionTime(local);
      const cloudTime = soundBankSelectionTime(cloud);

      if (!cloud) {
        if (local?.mode === "custom" && cached?.bytes?.byteLength) {
          await uploadSoundBankBytesToGoogle(cached.bytes);
        } else {
          googleSoundBankFileId = "";
          if (!local) writeSoundBankSelectionMeta(newDefaultSoundBankSelectionMeta(new Date().toISOString()));
        }
        return true;
      }

      if (cloud.mode === "default" && (cloudTime > localTime || !local)) {
        await removeGoogleSoundBankCacheFile();
        await restoreDefaultSoundFont({
          silent: true,
          syncGoogle: false,
          persistSelection: true,
          updatedAt: cloud.updatedAt || new Date().toISOString()
        });
        return false;
      }

      if (local?.mode === "default" && cloud.mode === "custom" && localTime >= cloudTime) {
        await removeGoogleSoundBankCacheFile(cloud.fileId);
        return true;
      }

      if (cloud.mode === "custom" && (
        cloudTime > localTime
        || !local
        || (local.mode === "custom" && !cached?.bytes?.byteLength)
        || (local.mode !== "custom" && cloudTime >= localTime)
      )) {
        if (!cloud.fileId) throw new Error("Google sound-bank cache metadata has no file ID.");
        const bytes = await downloadGoogleDriveBinary(cloud.fileId);
        await applyGoogleCustomSoundBank(bytes, cloud);
        return false;
      }

      if (local?.mode === "custom" && cached?.bytes?.byteLength && (localTime > cloudTime || cloud.mode !== "custom" || !cloud.fileId)) {
        await uploadSoundBankBytesToGoogle(cached.bytes);
        return true;
      }

      return false;
      } catch (err) {
        console.warn("[Mobibard] Failed to synchronize sound-bank cache with Google Drive.", err);
        return false;
      }
    });
  }

  function captureLocalPrefSnapshot() {
    const prefs = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(PREF_PREFIX)) continue;
        const name = key.slice(PREF_PREFIX.length);
        if (GOOGLE_LOCAL_ONLY_PREFS.has(name)) continue;
        const value = localStorage.getItem(key);
        if (name && value != null && value.length < 250000) prefs[name] = value;
      }
    } catch (_) {}
    return prefs;
  }

  function parseGoogleSettings(text) {
    const data = JSON.parse(String(text || ""));
    const prefs = data?.prefs;
    if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
      throw new Error(i18nText("google.settings_invalid"));
    }
    const normalized = {};
    for (const [key, value] of Object.entries(prefs)) {
      const name = String(key || "").trim();
      if (!name || GOOGLE_LOCAL_ONLY_PREFS.has(name) || name.includes(".") || name.length > 80) continue;
      if (value == null) continue;
      if (["string", "number", "boolean"].includes(typeof value)) normalized[name] = String(value);
    }
    return {
      prefs: normalized,
      soundBank: normalizeGoogleSoundBankMeta(data?.soundBank)
    };
  }

  function buildGoogleSettingsPayload() {
    return JSON.stringify({
      app: GOOGLE_SETTINGS_APP_NAME,
      version: 2,
      savedAt: new Date().toISOString(),
      prefs: captureLocalPrefSnapshot(),
      soundBank: buildGoogleSoundBankSettingsMeta()
    }, null, 2);
  }

  async function findGoogleSettingsFile() {
    const q = encodeURIComponent(`name = '${driveQueryString(GOOGLE_SETTINGS_FILE_NAME)}' and trashed = false`);
    const url = `${GOOGLE_DRIVE_API_BASE}/files?spaces=appDataFolder&pageSize=1&q=${q}&fields=files(id,name,modifiedTime,size)`;
    const data = await googleDriveJson(url);
    return Array.isArray(data.files) && data.files.length ? data.files[0] : null;
  }

  async function downloadGoogleDriveText(fileId) {
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, googleDriveSupportsAllDrivesParams({ alt: "media" }));
    const response = await googleDriveFetch(url);
    if (!response.ok) throw new Error(await googleDriveErrorMessage(response));
    return response.text();
  }

  async function exportGoogleDriveText(fileId, exportMimeType = GOOGLE_DRIVE_TEXT_EXPORT_MIME) {
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/export`, {
      mimeType: exportMimeType
    });
    const response = await googleDriveFetch(url);
    if (!response.ok) throw new Error(await googleDriveErrorMessage(response));
    return response.text();
  }

  function applyPrefSnapshot(prefs) {
    googleSettingsApplying = true;
    try {
      for (const [name, value] of Object.entries(prefs || {})) {
        try { localStorage.setItem(PREF_PREFIX + name, String(value)); }
        catch (_) {}
      }
      reloadPreferencesFromStorage();
    } finally {
      googleSettingsApplying = false;
    }
  }

  function reloadPreferencesFromStorage() {
    partPresetKeys = defaultPartPresetKeys(); notifyPartInstrumentsChanged();
    partPresetAuto = normalizePresetAutoArray([]);
    midiPartPresetKeys = null;
    midiPartPresetName = defaultMidiSoundPresetLabel();
    userSoundPresets = [];
    partMuteStates = Array.from({ length: PART_SLOT_MAX }, () => false);
    loadThemePref();
    loadPlaybackPrefs();
    loadPianoRollPrefs();
    loadPartSoundPrefs();
    loadMidiPartSoundPresetPrefs();
    loadPartPresetAutoPrefs();
    loadUserSoundPresetPrefs();
    loadPartMutePrefs();
    loadGoogleDriveFolderPrefs();
    void window.MobibardI18n?.syncFromPreference({ source: "settings" });
    applyPlaybackSpeed(false);
    applyOutputVolume();
    updateSoundPresetControls();
    updatePartMuteControl();
    applyPartMuteAudioGains();
    updateCharCount();
    rebuildSchedulePreviewSilently();
  }

  async function loadGoogleSettingsOrFallbackLocal() {
    if (!isGoogleConnected()) return false;
    try {
      showToast(i18nText("google.settings_check"), "info");
      const file = await findGoogleSettingsFile();
      if (!file?.id) {
        googleSettingsFileId = "";
        showToast(i18nText("google.settings_create"), "info");
        await syncSoundBankSelectionWithGoogle(null);
        await saveGoogleSettingsNow(true);
        showToast(i18nText("google.local_settings"), "info");
        return false;
      }
      googleSettingsFileId = file.id;
      const text = await downloadGoogleDriveText(file.id);
      const settings = parseGoogleSettings(text);
      applyPrefSnapshot(settings.prefs);
      const soundBankChangedCloud = await syncSoundBankSelectionWithGoogle(settings.soundBank);
      if (soundBankChangedCloud) await saveGoogleSettingsNow(true);
      showToast(i18nText("google.settings_applied"), "info");
      return true;
    } catch (err) {
      showToast(i18nText("google.settings_fallback"), "info");
      try { await saveGoogleSettingsNow(true); } catch (_) {}
      return false;
    }
  }

  function scheduleGoogleSettingsSave(delay = 1600) {
    if (googleSettingsApplying || !isGoogleConnected()) return;
    clearTimeout(googleSettingsSaveTimer);
    googleSettingsSaveTimer = window.setTimeout(() => void saveGoogleSettingsNow(true), delay);
  }

  async function saveGoogleSettingsNow(silent = false) {
    if (!isGoogleConnected()) return false;
    if (googleSettingsSaving) {
      clearTimeout(googleSettingsSaveTimer);
      googleSettingsSaveTimer = window.setTimeout(() => void saveGoogleSettingsNow(true), 1200);
      return false;
    }
    googleSettingsSaving = true;
    try {
      if (!googleSettingsFileId) {
        const existing = await findGoogleSettingsFile();
        googleSettingsFileId = existing?.id || "";
      }
      const payload = buildGoogleSettingsPayload();
      let saved;
      try {
        saved = await uploadGoogleDriveTextFile({
          fileId: googleSettingsFileId,
          name: GOOGLE_SETTINGS_FILE_NAME,
          text: payload,
          parents: googleSettingsFileId ? null : ["appDataFolder"],
          mimeType: "application/json"
        });
      } catch (err) {
        if (!googleSettingsFileId || !isGoogleDriveNotFoundError(err)) throw err;
        googleSettingsFileId = "";
        saved = await uploadGoogleDriveTextFile({
          fileId: "",
          name: GOOGLE_SETTINGS_FILE_NAME,
          text: payload,
          parents: ["appDataFolder"],
          mimeType: "application/json"
        });
      }
      googleSettingsFileId = saved?.id || googleSettingsFileId;
      if (!silent) showToast(i18nText("google.settings_saved"), "info");
      return true;
    } catch (err) {
      if (!silent) showToast([i18nText("google.settings_save_fail"), shortError(err)].filter(Boolean).join(": "), "error");
      else showToast(i18nText("google.settings_save_fail"), "info");
      return false;
    } finally {
      googleSettingsSaving = false;
    }
  }

  function forceGooglePickerLayer() {
    const pickerLayerZ = 2147483001;
    const pickerBackdropZ = 2147483000;
    const selectors = [
      ".picker-dialog-bg",
      ".picker-dialog",
      "iframe[src*=\"picker\"]",
      "iframe[src*=\"docs.google.com/picker\"]",
      "iframe[src*=\"apis.google.com/picker\"]"
    ];
    const nodes = new Set();
    for (const selector of selectors) {
      try {
        document.querySelectorAll(selector).forEach((node) => nodes.add(node));
      } catch (_) {}
    }
    for (const node of nodes) {
      try {
        const isBackdrop = node.classList?.contains("picker-dialog-bg");
        const z = isBackdrop ? pickerBackdropZ : pickerLayerZ;
        node.style.setProperty("z-index", String(z), "important");
        // Keep the Picker's own size and placement intact.
        // Changing iframe/dialog position here can make Google Picker expand incorrectly on some browsers.
        const parent = node.parentElement;
        if (parent && parent !== document.body) {
          parent.style.setProperty("z-index", String(z), "important");
        }
      } catch (_) {}
    }
  }

  function startGooglePickerLayerWatch() {
    stopGooglePickerLayerWatch();
    forceGooglePickerLayer();
    googlePickerLayerWatchTimer = window.setInterval(forceGooglePickerLayer, 120);
    try {
      googlePickerLayerObserver = new MutationObserver(() => forceGooglePickerLayer());
      googlePickerLayerObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style"]
      });
    } catch (_) {
      googlePickerLayerObserver = null;
    }
    // Picker가 비정상 종료되더라도 보정 루프가 남지 않도록 안전 타임아웃을 둔다.
    window.setTimeout(() => stopGooglePickerLayerWatch(), 60_000);
  }

  function stopGooglePickerLayerWatch() {
    if (googlePickerLayerWatchTimer) {
      clearInterval(googlePickerLayerWatchTimer);
      googlePickerLayerWatchTimer = 0;
    }
    if (googlePickerLayerObserver) {
      try { googlePickerLayerObserver.disconnect(); } catch (_) {}
      googlePickerLayerObserver = null;
    }
  }

  function suspendPopupPanelsForGooglePicker() {
    const suspended = [];
    const suspend = (dialog, type) => {
      if (!dialog?.open) return;
      googlePickerSuspendedCloseDialogs.add(dialog);
      try {
        dialog.close("google-picker");
        suspended.push(type);
      } catch (_) {
        googlePickerSuspendedCloseDialogs.delete(dialog);
      }
    };

    // Google Picker는 일반 document 레이어에 붙기 때문에, showModal()로 열린
    // 앱 내부 팝업은 브라우저 top-layer 특성상 z-index만으로 Picker보다 뒤로
    // 보낼 수 없다. Picker를 열 때 변환/가져오기 팝업을 잠깐 닫고, 취소 시 복구한다.
    suspend(midiConvertDialog, "midi");
    suspend(mmiImportDialog, "mmi");
    return suspended;
  }

  function restorePopupPanelsAfterGooglePicker(suspended) {
    if (!Array.isArray(suspended) || !suspended.length) return;
    for (const type of suspended) {
      try {
        if (type === "midi" && pendingMidiImport && pendingMidiSettings && midiConvertDialog?.showModal && !midiConvertDialog.open) {
          midiConvertDialog.showModal();
          scheduleMidiInstrumentListHeightSync();
        } else if (type === "mmi" && pendingMmiImport && mmiImportDialog?.showModal && !mmiImportDialog.open) {
          mmiImportDialog.showModal();
        }
      } catch (_) {}
    }
  }

  function discardPopupPanelsAfterGooglePicker(suspended) {
    if (!Array.isArray(suspended) || !suspended.length) return;
    stopMidiPreview();
    if (suspended.includes("midi")) {
      pendingMidiImport = null;
      pendingMidiSettings = null;
      pendingMidiStartsNewSource = false;
      setMidiConvertBusy(false);
    }
    if (suspended.includes("mmi")) {
      resolveMmiImportDialog(null);
    }
  }

  async function openGoogleDrivePicker() {
    let suspendedPanels = null;
    try {
      await ensureGoogleSessionForDriveAction();
      if (!googleApiKey()) throw new Error(i18nText("google.api_key_missing"));
      showToast(i18nText("drive.folder_checking", [GOOGLE_MML_FOLDER_NAME]), "info");
      const folderId = await ensureGoogleMmlFolder();
      await ensureGooglePickerLoaded();
      suspendedPanels = suspendPopupPanelsForGooglePicker();
      await new Promise((resolveFrame) => requestAnimationFrame(resolveFrame));
      const view = new window.google.picker.DocsView(window.google.picker.ViewId.DOCS);
      view.setIncludeFolders(true);
      view.setSelectFolderEnabled(false);
      // Drive에 업로드된 음악 파일은 서비스/브라우저에 따라 MIME 타입이
      // application/octet-stream 등으로 달라질 수 있다. Picker에서 MIME 타입을
      // 강하게 제한하지 않고 넓게 보여준 뒤, 선택 후 공통 포맷 등록소와
      // MML/MMI/TXT 검사로 실제 지원 파일만 처리한다.
      try { if (folderId && typeof view.setParent === "function") view.setParent(folderId); } catch (_) {}
      const builder = new window.google.picker.PickerBuilder()
        .setDeveloperKey(googleApiKey())
        .setOAuthToken(googleAccessToken)
        .setTitle(i18nText("drive.select_files_title", [GOOGLE_MML_FOLDER_NAME]))
        .addView(view)
        .setCallback((data) => void handleGooglePickerResult(data, suspendedPanels));
      const appId = googleAppId();
      if (appId) builder.setAppId(appId);
      builder.build().setVisible(true);
      startGooglePickerLayerWatch();
      requestAnimationFrame(() => {
        forceGooglePickerLayer();
        window.setTimeout(forceGooglePickerLayer, 80);
        window.setTimeout(forceGooglePickerLayer, 240);
      });
      showToast(i18nText("google.connected"), "info");
    } catch (err) {
      stopGooglePickerLayerWatch();
      restorePopupPanelsAfterGooglePicker(suspendedPanels);
      showToast([i18nText("drive.load_fail"), shortError(err)].filter(Boolean).join(": "), "error");
      updateGoogleDriveControls();
    }
  }

  async function handleGooglePickerResult(data, suspendedPanels = null) {
    const picker = window.google?.picker;
    const action = data?.[picker?.Response?.ACTION];
    if (!picker) {
      return;
    }
    if (action === picker.Action.CANCEL) {
      stopGooglePickerLayerWatch();
      restorePopupPanelsAfterGooglePicker(suspendedPanels);
      return;
    }
    if (action !== picker.Action.PICKED) {
      // Google Picker는 열리는 과정에서 LOADED 같은 중간 이벤트를 보낼 수 있다.
      // 이때 변환/가져오기 dialog를 복구하면 Picker가 다시 뒤로 밀리므로 무시한다.
      forceGooglePickerLayer();
      return;
    }
    stopGooglePickerLayerWatch();
    const doc = data[picker.Response.DOCUMENTS]?.[0];
    const fileId = doc?.[picker.Document.ID];
    const name = doc?.[picker.Document.NAME] || i18nText("drive.file");
    const mimeType = doc?.[picker.Document.MIME_TYPE] || "";
    if (!fileId) {
      restorePopupPanelsAfterGooglePicker(suspendedPanels);
      return;
    }
    if (mimeType === GOOGLE_DRIVE_FOLDER_MIME) {
      showToast([i18nText("drive.load"), i18nText("drive.select_mml")].filter(Boolean).join(": "), "info");
      restorePopupPanelsAfterGooglePicker(suspendedPanels);
      return;
    }
    discardPopupPanelsAfterGooglePicker(suspendedPanels);
    try {
      await loadGoogleDriveSourceFile(fileId, name);
    } catch (err) {
      showToast([i18nText("drive.load_fail"), shortError(err)].filter(Boolean).join(": "), "error");
    }
  }

  async function getGoogleDriveFileMeta(fileId, fields = "id,name,mimeType,size,modifiedTime,webViewLink,parents,driveId,shortcutDetails") {
    const url = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, googleDriveSupportsAllDrivesParams({ fields }));
    return googleDriveJson(url);
  }

  async function resolveGoogleDriveShortcutMeta(meta) {
    if (meta?.mimeType !== GOOGLE_DRIVE_SHORTCUT_MIME || !meta.shortcutDetails?.targetId) return meta;
    return getGoogleDriveFileMeta(meta.shortcutDetails.targetId);
  }

  function isGoogleDriveTextMmlFile(name, mimeType = "") {
    const ext = String(name || "").split(".").pop()?.toLowerCase() || "";
    if (ext === "txt") return true;
    if (["mmi", "mml"].includes(ext) || window.MabiMusicFormats?.isSupported(name, mimeType)) return false;
    return String(mimeType || "").toLowerCase() === "text/plain";
  }

  function isGoogleDriveMabiIccoFile(name, mimeType = "") {
    const ext = String(name || "").split(".").pop()?.toLowerCase() || "";
    if (ext === "mmi") return true;
    const type = String(mimeType || "").toLowerCase();
    return type === "application/x-mabiicco" || type === "application/vnd.mabiicco";
  }

  function isGoogleDriveThreeMleFile(name, mimeType = "") {
    const ext = String(name || "").split(".").pop()?.toLowerCase() || "";
    if (ext === "mml") return true;
    const type = String(mimeType || "").toLowerCase();
    return type === "application/x-3mle" || type === "application/vnd.3mle";
  }

  // 오디오 파일: 공용 Wave2MIDI 모듈(plugins/ai/wave2midi)로 MIDI를 만든 뒤 일반 MIDI처럼 변환 팝업을 엽니다.
  const AUDIO_AI_MAX_MINUTES = 30;
  let audioAiImportBusy = false;

  function isAudioAiSource(name, mimeType = "") {
    return Boolean(window.MobibardWave2Midi?.isAudioFile?.(String(name || ""), mimeType)) && !window.MabiMusicFormats?.isSupported(name, mimeType);
  }

  function audioAiText(name, values = []) {
    return i18nText(`audio_ai.${name}`, values);
  }

  // 전사 중에 새로 불러오면 진행 중인 전사를 멈춘다(작업자를 끝내서 계산도 멈춘다).
  let audioAiAbort = null;
  function cancelAudioAiImport() {
    if (!audioAiAbort) return false;
    audioAiAbort.abort();
    audioAiAbort = null;
    audioAiImportBusy = false;
    window.MobibardWave2Midi?.hideProgressNotice?.();
    return true;
  }

  async function buildAudioAiMidiImport(source, name = "Audio", mimeType = "") {
    const api = window.MobibardWave2Midi;
    if (!api?.isSupported?.()) throw Object.assign(new Error("unsupported"), { code: "unsupported" });
    cancelAudioAiImport();
    audioAiImportBusy = true;
    const controller = new AbortController();
    audioAiAbort = controller;
    const blob = source instanceof Blob ? source : new Blob([source], { type: mimeType || "application/octet-stream" });
    api.showProgressNotice(`${name} · ${audioAiText("preparing")}`, null);
    try {
      const result = await api.transcribe(blob, {
        signal: controller.signal,
        maxSeconds: AUDIO_AI_MAX_MINUTES * 60,
        onProgress: (event) => { if (!controller.signal.aborted) api.showProgressNotice(`${name} · ${api.progressText(event, audioAiText)}`, api.progressFraction(event)); },
      });
      if (!result.notes.length) throw Object.assign(new Error("no notes"), { code: "no-notes" });
      const midiBytes = result.midi instanceof Uint8Array ? result.midi : new Uint8Array(result.midi || []);
      showToast(audioAiText("done", [`${result.model?.version || "-"} · ${result.provider === "webgpu" ? "GPU" : (result.provider === "webnn-npu" ? "NPU" : "CPU")}`, result.notes.length.toLocaleString()]), "success");
      return {
        bytes: midiBytes,
        name,
        overview: analyzeMidi(midiBytes, name),
        sourceType: "audio-ai",
        sourceLabel: audioAiText("label"),
        cacheFingerprint: buildSourceFileFingerprint("audio-ai", midiBytes),
      };
    } finally {
      if (audioAiAbort === controller) {
        audioAiAbort = null;
        audioAiImportBusy = false;
        api.hideProgressNotice();
      }
    }
  }

  function audioAiErrorText(error) {
    if (error?.code === "busy") return audioAiText("busy");
    return window.MobibardWave2Midi?.errorText?.(error, audioAiText, { maxMinutes: AUDIO_AI_MAX_MINUTES }) || shortError(error);
  }

  async function buildPluginMidiImport(bytes, name = "Music", mimeType = "", options = {}) {
    if (!window.MabiMusicFormats?.convertBytes) {
      throw new Error(i18nText("format.plugin_unavailable"));
    }
    await ensureMusicFormatRuntime(name, mimeType, bytes);
    const converted = await window.MabiMusicFormats.convertBytes(bytes, name, mimeType, options);
    const midiBytes = converted.midiBytes;
    const overview = analyzeMidi(midiBytes, name);
    return {
      bytes: midiBytes,
      name,
      overview,
      sourceType: converted.sourceType,
      sourceLabel: converted.sourceLabel,
      cacheFingerprint: buildSourceFileFingerprint(converted.sourceType, bytes)
    };
  }

  function getMidiImportSourceLabel(importData = pendingMidiImport) {
    if (importData?.sourceLabel) return String(importData.sourceLabel);
    const sourceType = String(importData?.sourceType || "");
    const plugin = window.MabiMusicFormats?.listFormats?.().find(format => format.id === sourceType);
    return plugin?.label || "MIDI";
  }

  async function loadGoogleDriveSourceFile(fileId, fallbackName = i18nText("drive.file")) {
    requireGoogleAccessToken();
    closeImportDialogsForSourceReload();
    stopMidiPreview();
    stopPlayback(false);
    const pickedMeta = await getGoogleDriveFileMeta(fileId);
    const meta = await resolveGoogleDriveShortcutMeta(pickedMeta);
    const sourceFileId = meta?.id || fileId;
    const name = meta?.name || pickedMeta?.name || fallbackName;
    const mimeType = meta?.mimeType || pickedMeta?.mimeType || "";
    if (isGoogleDocsDocumentMime(mimeType)) {
      const loaded = readMmlTextFile(await exportGoogleDriveText(sourceFileId, GOOGLE_DRIVE_TEXT_EXPORT_MIME));
      try {
        const normalized = normalizeImportedFullMml(loaded);
        setMainMml(normalized.mml);
      } catch (optErr) {
        setMainMml(loaded);
        showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_gdocs", [shortError(optErr)])].filter(Boolean).join(": "), "info");
      }
      notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "gdocs", sourceLabel: "Google Docs", newSource: true });
        googleDriveMmlFileName = "";
      rememberSuggestedMmlSaveFileName(name);
      if (Array.isArray(meta?.parents) && meta.parents[0]) {
        rememberGoogleDriveSaveFolder(meta.parents[0], GOOGLE_MML_FOLDER_NAME);
      }
      showLoadedChannelCount(googleDriveLoadBtn, i18nText("drive.loaded"), mainMml.value);
      showToast(i18nText("drive.gdocs_loaded"), "info");
      return;
    }
    if (isGoogleDriveNativeEditorMime(mimeType)) {
      throw new Error(i18nText("file.gdocs_documents"));
    }
    const mediaUrl = appendGoogleDriveParams(`${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(sourceFileId)}`, googleDriveSupportsAllDrivesParams({ alt: "media" }));
    const response = await googleDriveFetch(mediaUrl);
    if (!response.ok) throw new Error(await googleDriveErrorMessage(response));
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (isAudioAiSource(name, mimeType)) {
      let importData;
      try {
        importData = await buildAudioAiMidiImport(bytes, name, mimeType);
      } catch (audioError) {
        if (audioError?.code === "aborted") return;
        console.error("Audio to MIDI conversion failed", audioError);
        showToast(audioAiErrorText(audioError), "error");
        return;
      }
      googleDriveMmlFileName = "";
      openMidiConvertDialog(importData);
      return;
    }
    const projectMml = savedProjectSourceMml(bytes, name);
    if (projectMml) {
      openSavedProjectMml(projectMml, name, googleDriveLoadBtn, i18nText("drive.loaded"));
      googleDriveMmlFileName = name;
      if (Array.isArray(meta?.parents) && meta.parents[0]) {
        rememberGoogleDriveSaveFolder(meta.parents[0], GOOGLE_MML_FOLDER_NAME);
      }
      return;
    }
    if (window.MabiMusicFormats?.isSupported(name, mimeType)) {
      const importData = await buildPluginMidiImport(bytes, name, mimeType);
      googleDriveMmlFileName = "";
      openMidiConvertDialog(importData);
      showToast(i18nText("drive.midi_loaded"), "info");
      return;
    }
    if (isGoogleDriveMabiIccoFile(name, mimeType)) {
      const loaded = await readMabiIccoMmiFile(bytes, name);
      if (!loaded) return;
      try {
        const normalized = normalizeImportedFullMml(loaded.mml);
        setMainMml(normalized.mml);
      } catch (optErr) {
        setMainMml(loaded.mml);
        showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_drive_mmi", [shortError(optErr)])].filter(Boolean).join(": "), "info");
      }
      notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "mmi", sourceLabel: "MabiIcco", newSource: true, instrumentTargets: loaded.targets });
        applyImportedInstruments(loaded.targets);
        googleDriveMmlFileName = "";
      rememberSuggestedMmlSaveFileName(name);
      if (Array.isArray(meta?.parents) && meta.parents[0]) {
        rememberGoogleDriveSaveFolder(meta.parents[0], GOOGLE_MML_FOLDER_NAME);
      }
      showLoadedChannelCount(googleDriveLoadBtn, i18nText("drive.loaded"), mainMml.value);
      showToast(i18nText("drive.mmi_loaded"), "info");
      return;
    }
    if (isGoogleDriveThreeMleFile(name, mimeType)) {
      const loaded = await readThreeMleMmlFile(bytes, name);
      if (!loaded) return;
      try {
        const normalized = normalizeImportedFullMml(loaded.mml);
        setMainMml(normalized.mml);
      } catch (optErr) {
        setMainMml(loaded.mml);
        showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_drive_3mle", [shortError(optErr)])].filter(Boolean).join(": "), "info");
      }
      notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "mml", sourceLabel: "3MLE", newSource: true, instrumentTargets: loaded.targets });
        applyImportedInstruments(loaded.targets);
        googleDriveMmlFileName = "";
      rememberSuggestedMmlSaveFileName(name);
      if (Array.isArray(meta?.parents) && meta.parents[0]) {
        rememberGoogleDriveSaveFolder(meta.parents[0], GOOGLE_MML_FOLDER_NAME);
      }
      showLoadedChannelCount(googleDriveLoadBtn, i18nText("drive.loaded"), mainMml.value);
      showToast(i18nText("drive.mle3_loaded"), "info");
      return;
    }
    if (isGoogleDriveTextMmlFile(name, mimeType)) {
      const loaded = readMmlTextFile(decodeTextFileBytes(bytes));
      try {
        const normalized = normalizeImportedFullMml(loaded);
        setMainMml(normalized.mml);
      } catch (optErr) {
        setMainMml(loaded);
        showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_drive_file", [shortError(optErr)])].filter(Boolean).join(": "), "info");
      }
      notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "txt", sourceLabel: "MML", newSource: true });
      googleDriveMmlFileName = name;
      rememberSuggestedMmlSaveFileName(name);
      showLoadedChannelCount(googleDriveLoadBtn, i18nText("drive.loaded"), mainMml.value);
      if (Array.isArray(meta?.parents) && meta.parents[0]) {
        rememberGoogleDriveSaveFolder(meta.parents[0], GOOGLE_MML_FOLDER_NAME);
      }
      showToast(i18nText("drive.txt_loaded"), "info");
      return;
    }
    throw new Error(i18nText("drive.unsupported_file"));
  }

  async function saveMmlToGoogleDrive() {
    try {
      await ensureGoogleSessionForDriveAction();
      showToast(i18nText("drive.folder_checking", [GOOGLE_MML_FOLDER_NAME]), "info");
      const defaultFolderId = await ensureGoogleMmlFolder();
      let exportData;
      try {
        exportData = getFullMmlForExport();
      } catch (err) {
        showToast([i18nText("drive.save_fail"), i18nText("mml.optimize_error_detail", [shortError(err)])].filter(Boolean).join(": "), "error");
        return;
      }
      if (!exportData.text.trim()) {
        showToast([i18nText("drive.save_fail"), i18nText("mml.empty")].filter(Boolean).join(": "), "error");
        return;
      }
      const defaultFolderName = googleDriveSaveFolderName || GOOGLE_MML_FOLDER_NAME;
      const defaultFileName = googleDriveMmlFileName || defaultGoogleDriveSaveFileName();
      const result = await openGoogleDriveSaveDialog({
        defaultFolderId: googleDriveSaveFolderId || defaultFolderId,
        defaultFolderName,
        defaultFileName,
        onCommit: async (target) => {
          const folderId = target.folderId || defaultFolderId;
          const folderName = target.folderName || GOOGLE_MML_FOLDER_NAME;
          const fileName = normalizeProjectSaveFileName(target.fileName);
          const text = buildEditorProjectText(exportData, fileName);
          rememberGoogleDriveSaveFolder(folderId, folderName);

          let targetId = target.overwriteFileId || "";
          let createsNewFile = !targetId;
          showToast(i18nText("drive.saving"), "info");
          let saved;
          try {
            saved = await uploadGoogleDriveTextFile({
              fileId: targetId,
              name: fileName,
              text,
              parents: createsNewFile ? [folderId] : null,
              mimeType: "application/json"
            });
          } catch (err) {
            if (!targetId || !isGoogleDriveNotFoundError(err)) throw err;
            targetId = "";
            createsNewFile = true;
            saved = await uploadGoogleDriveTextFile({
              fileId: "",
              name: fileName,
              text,
              parents: [folderId],
              mimeType: "application/json"
            });
          }
          googleDriveMmlFileName = saved?.name || fileName;
          rememberSuggestedMmlSaveFileName(googleDriveMmlFileName);
          return {
            saved,
            folderId,
            folderName,
            fileName: googleDriveMmlFileName,
            createsNewFile
          };
        }
      });
      if (!result) {
        showToast(i18nText("drive.save_cancel"), "info");
        return;
      }
      flashButton(googleDriveSaveBtn, i18nText("drive.save_done"));
      showToast(i18nText("drive.save_done"), "info");
    } catch (err) {
      showToast([i18nText("drive.save_fail"), shortError(err)].filter(Boolean).join(": "), "error");
      updateGoogleDriveControls();
    }
  }

  function hasMidiPartSoundPreset() {
    return Array.isArray(midiPartPresetKeys) && midiPartPresetKeys.length >= 6;
  }

  function getAutoPartPresetKeys() {
    return hasMidiPartSoundPreset() ? normalizePresetKeyArray(midiPartPresetKeys) : defaultPartPresetKeys();
  }

  function sanitizeUserSoundPresetName(name, fallback = i18nText("snd.preset")) {
    const text = String(name == null ? "" : name).replace(/\s+/g, " ").trim();
    return (text || fallback).slice(0, 40);
  }

  function createUserSoundPresetId() {
    const random = Math.random().toString(36).slice(2, 7);
    return `p${Date.now().toString(36)}${random}`;
  }

  function normalizeUserSoundPreset(raw, index = 0, usedIds = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    let id = String(raw.id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
    if (!id || usedIds.has(id)) id = createUserSoundPresetId();
    usedIds.add(id);
    const name = sanitizeUserSoundPresetName(raw.name, i18nText("snd.preset_default_name", [index + 1]));
    const keys = normalizePresetKeyArray(raw.keys);
    return { id, name, keys };
  }

  function loadUserSoundPresetPrefs() {
    const saved = readPref("userSoundPresets");
    if (!saved) return;
    try {
      const arr = JSON.parse(saved);
      if (!Array.isArray(arr)) return;
      const usedIds = new Set();
      userSoundPresets = arr
        .map((item, index) => normalizeUserSoundPreset(item, index, usedIds))
        .filter(Boolean)
        .slice(0, 80);
    } catch (_) {
      userSoundPresets = [];
    }
  }

  function saveUserSoundPresetPrefs() {
    const usedIds = new Set();
    userSoundPresets = (Array.isArray(userSoundPresets) ? userSoundPresets : [])
      .map((item, index) => normalizeUserSoundPreset(item, index, usedIds))
      .filter(Boolean)
      .slice(0, 80);
    writePref("userSoundPresets", JSON.stringify(userSoundPresets));
  }

  function userSoundPresetValue(id) {
    return `${USER_SOUND_PRESET_VALUE_PREFIX}${id}`;
  }

  function userSoundPresetIdFromValue(value) {
    const text = String(value || "");
    return text.startsWith(USER_SOUND_PRESET_VALUE_PREFIX) ? text.slice(USER_SOUND_PRESET_VALUE_PREFIX.length) : "";
  }

  function findUserSoundPreset(id) {
    return userSoundPresets.find(p => p.id === id) || null;
  }

  function findUserSoundPresetIdByKeys(keys) {
    const normalized = normalizePresetKeyArray(keys);
    const matched = userSoundPresets.find(p => samePresetKeys(normalized, p.keys));
    return matched?.id || "";
  }

  function soundPresetMatch(keys, autoFlags = null) {
    const normalized = normalizePresetKeyArray(keys);
    if (autoFlags ? normalizePresetAutoArray(autoFlags).every(Boolean) : samePresetKeys(normalized, getAutoPartPresetKeys())) return "auto";
    const matched = userSoundPresets.find(p => samePresetKeys(normalized, p.keys));
    return matched ? userSoundPresetValue(matched.id) : "current";
  }

  function renderSoundPresetSelect(select, keys, preferredValue = null, autoFlags = null) {
    if (!select) return;
    const match = soundPresetMatch(keys, autoFlags);
    const currentValue = preferredValue || match;
    select.innerHTML = "";

    select.appendChild(new Option(i18nText("snd.auto"), "auto"));

    if (userSoundPresets.length) {
      const group = document.createElement("optgroup");
      group.label = i18nText("snd.saved");
      for (const preset of userSoundPresets) {
        group.appendChild(new Option(preset.name, userSoundPresetValue(preset.id)));
      }
      select.appendChild(group);
    }

    const hasPreferred = Array.from(select.options).some(option => option.value === currentValue);
    if (hasPreferred) {
      select.value = currentValue;
    } else if (match === "current") {
      const current = new Option(i18nText("cfg.current"), "current");
      current.disabled = true;
      current.selected = true;
      select.insertBefore(current, select.children[1] || null);
    } else {
      select.value = match;
    }
  }

  function updateSoundPresetControls(preferredDialogValue = null) {
    renderSoundPresetSelect(partSoundPresetSelect, draftPartPresetKeys || partPresetKeys, preferredDialogValue, draftPartPresetAuto || partPresetAuto);
    updatePartSoundPresetDeleteState();
  }

  function updatePartSoundPresetDeleteState() {
    const id = userSoundPresetIdFromValue(partSoundPresetSelect?.value);
    const preset = id ? findUserSoundPreset(id) : null;
    const canManage = Boolean(preset);
    if (partSoundPresetDelete) {
      partSoundPresetDelete.disabled = !canManage;
      partSoundPresetDelete.title = canManage ? i18nText("snd.delete_saved") : i18nText("snd.delete_select");
    }
  }

  function getPartPresetKeysForMode(mode) {
    if (mode === "auto") return getAutoPartPresetKeys();
    const id = userSoundPresetIdFromValue(mode);
    const preset = id ? findUserSoundPreset(id) : null;
    return preset ? normalizePresetKeyArray(preset.keys) : null;
  }

  function applyPartSoundPresetToDraft(mode) {
    const keys = getPartPresetKeysForMode(mode);
    if (!keys) {
      updateSoundPresetControls();
      return;
    }
    draftSoundPresetBaseId = userSoundPresetIdFromValue(mode);
    draftPartPresetKeys = normalizePresetKeyArray(keys);
    draftPartPresetAuto = normalizePresetAutoArray([], mode === "auto");
    renderPartSoundRows();
    updateSoundPresetControls(mode);
    livePreviewDraftPartSounds();
  }

  async function saveDraftSoundPreset() {
    if (!Array.isArray(draftPartPresetKeys)) draftPartPresetKeys = normalizePresetKeyArray(partPresetKeys);
    const keys = normalizePresetKeyArray(draftPartPresetKeys);
    const selectedId = userSoundPresetIdFromValue(partSoundPresetSelect?.value);
    const baseId = selectedId || draftSoundPresetBaseId;
    const basePreset = baseId ? findUserSoundPreset(baseId) : null;
    let target = null;
    let message = "";

    if (basePreset) {
      if (samePresetKeys(keys, basePreset.keys)) {
        showToast([i18nText("snd.preset_save"), i18nText("snd.no_settings")].filter(Boolean).join(": "), "info");
        updatePartSoundPresetDeleteState();
        return;
      }
      const overwrite = await inlineConfirm(
        i18nText("snd.preset_overwrite_confirm", [basePreset.name]),
        { title: i18nText("snd.preset_save") }
      );
      if (overwrite) {
        basePreset.keys = keys;
        target = basePreset;
        message = i18nText("snd.preset_overwritten", [target.name]);
      } else {
        target = await createSoundPresetFromPrompt(keys, i18nText("snd.preset_copy_name", [basePreset.name]));
        if (!target) return;
        message = i18nText("snd.preset_saved_new", [target.name]);
      }
    } else {
      target = await createSoundPresetFromPrompt(keys, i18nText("snd.preset_default_name", [userSoundPresets.length + 1]));
      if (!target) return;
      message = i18nText("snd.preset_saved_named", [target.name]);
    }

    saveUserSoundPresetPrefs();
    draftPartPresetKeys = keys;
    draftSoundPresetBaseId = target.id;
    updateSoundPresetControls(userSoundPresetValue(target.id));
    showToast([i18nText("snd.preset_saved"), message].filter(Boolean).join(": "), "info");
  }

  async function createSoundPresetFromPrompt(keys, defaultName, excludeId = "") {
    const input = await inlinePrompt(
      i18nText("snd.name_required"),
      defaultName,
      { title: i18nText("snd.preset_save") }
    );
    if (input == null) return null;
    const name = sanitizeUserSoundPresetName(input, "");
    if (!name) {
      showToast([i18nText("snd.save_preset"), i18nText("snd.enter_preset")].filter(Boolean).join(": "), "info");
      return null;
    }

    let target = userSoundPresets.find(p => p.name === name && p.id !== excludeId) || null;
    if (target) {
      if (!(await inlineConfirm(
        i18nText("snd.preset_exists_confirm", [name]),
        { title: i18nText("snd.preset_save") }
      ))) return null;
      target.keys = keys;
      return target;
    }

    target = { id: createUserSoundPresetId(), name, keys };
    userSoundPresets.push(target);
    return target;
  }

  async function deleteSelectedSoundPreset() {
    const id = userSoundPresetIdFromValue(partSoundPresetSelect?.value);
    const preset = id ? findUserSoundPreset(id) : null;
    if (!preset) {
      showToast([i18nText("snd.delete_preset"), i18nText("snd.select_saved")].filter(Boolean).join(": "), "info");
      updatePartSoundPresetDeleteState();
      return;
    }
    if (!(await inlineConfirm(
      i18nText("snd.preset_delete_confirm", [preset.name]),
      { title: i18nText("snd.delete_preset") }
    ))) return;
    userSoundPresets = userSoundPresets.filter(p => p.id !== id);
    saveUserSoundPresetPrefs();
    updateSoundPresetControls();
    showToast([i18nText("snd.preset_deleted"), i18nText("snd.preset_deleted_named", [preset.name])].filter(Boolean).join(": "), "info");
  }

  function updatePartMuteControl() {
    for (const button of playbackChannelButtons) {
      const index = clampInt(Number(button.dataset.playbackChannelIndex), 0, PART_SLOT_MAX - 1);
      const audible = !partMuteStates[index];
      button.classList.toggle("active", audible);
      button.classList.toggle("muted", !audible);
      button.setAttribute("aria-pressed", audible ? "true" : "false");
      button.title = `${PART_LABELS[index]} · ${audible ? i18nText("player.play") : i18nText("snd.mute")}`;
    }
    for (const button of document.querySelectorAll("[data-playback-all]")) {
      const start = Number(button.dataset.playbackAll) * 6;
      const audible = partMuteStates.slice(start, start + 6).every(muted => !muted);
      button.classList.toggle("active", audible);
      button.classList.toggle("muted", !audible);
      button.setAttribute("aria-pressed", audible ? "true" : "false");
      button.title = `${button.dataset.playbackAll === "1" ? "B " : ""}${button.textContent} · ${audible ? i18nText("player.play") : i18nText("snd.mute")}`;
    }
    for (let i = 0; i < PART_SLOT_MAX; i++) {
      const tab = tabs.find(t => t.dataset.tab === `part${i}`);
      if (tab) tab.classList.toggle("muted", Boolean(partMuteStates[i]));
    }
    // "채널" 메뉴 아이콘: 모두 들림 🔊 · 일부 음소거 🔉 · 모두 음소거 🔇 (보이는 채널 기준)
    const icon = $("muteControlIcon");
    if (icon) {
      const visible = partMuteStates.slice(0, (window.MobibardPartSlots?.parallel ? 12 : 6));
      const mutedCount = visible.filter(Boolean).length;
      icon.textContent = mutedCount === 0 ? "🔊" : mutedCount === visible.length ? "🔇" : "🔉";
      muteControlButton?.classList.toggle("has-muted", mutedCount > 0);
    }
  }

  function invalidatePartMuteVisualState() {
    pianoRollVisibleCacheSignature = "";
    pianoRollLastDataSignature = "";
    activePlaybackScanBucket = -1;
    activePlaybackScanSignature = "";
  }


  function applyPartMuteAudioGains({ instant = false } = {}) {
    if (!audioCtx || audioCtx.state === "closed" || partPlaybackGains.length !== PART_SLOT_MAX) return;
    const now = audioCtx.currentTime;
    const fadeSec = 0.012;
    for (let part = 0; part < PART_SLOT_MAX; part++) {
      const gainNode = partPlaybackGains[part];
      const param = gainNode?.gain;
      if (!param) continue;
      const target = partMuteStates[part] ? 0 : 1;
      try {
        if (instant) {
          param.cancelScheduledValues(now);
          param.setValueAtTime(target, now);
          continue;
        }
        if (typeof param.cancelAndHoldAtTime === "function") {
          param.cancelAndHoldAtTime(now);
        } else {
          const current = Number.isFinite(param.value) ? param.value : (target ? 0 : 1);
          param.cancelScheduledValues(now);
          param.setValueAtTime(current, now);
        }
        param.linearRampToValueAtTime(target, now + fadeSec);
      } catch {
        try { param.value = target; } catch {}
      }
    }
  }

  function applyPartMuteStates(nextStates) {
    const playbackOffset = isPlaying ? getCurrentPlaybackOffset() : currentOffset;

    partMuteStates = Array.from({ length: PART_SLOT_MAX }, (_, i) => Boolean(nextStates?.[i]));
    savePartMutePrefs();
    applyPartMuteAudioGains();

    updatePartMuteControl();
    invalidatePartMuteVisualState();
    requestTimelineActivityRefresh(true);
    updatePlaybackCodeHighlight(playbackOffset);
    updatePianoRoll(playbackOffset, scheduleCache?.duration || Number(progressSlider?.max) || 0, true);
  }


  function restartPlaybackAfterSoundChange() {
    if (!isPlaying) return;
    currentOffset = getCurrentPlaybackOffset();
    stopPlayback(false);
    void playFromCurrent();
  }

  function setSoundFontControlsBusy(busy) {
    if (soundFontLoadBtn) soundFontLoadBtn.disabled = Boolean(busy);
    if (soundFontResetBtn) soundFontResetBtn.disabled = Boolean(busy);
  }

  function soundBankCacheApi() {
    return window.MobibardSoundBankCache || null;
  }

  function soundBankExtension(name = "") {
    const match = String(name || "").trim().toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1] : "";
  }

  function normalizeSoundBankSelectionMeta(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const mode = value.mode === "custom" ? "custom" : (value.mode === "default" ? "default" : "");
    if (!mode) return null;
    const updatedAt = String(value.updatedAt || "");
    if (updatedAt && !Number.isFinite(Date.parse(updatedAt))) return null;
    const normalized = {
      version: 1,
      mode,
      updatedAt,
      name: String(value.name || "").slice(0, 255),
      extension: String(value.extension || "").replace(/^\./, "").toLowerCase().slice(0, 12),
      mimeType: String(value.mimeType || GOOGLE_SOUND_BANK_MIME).slice(0, 120),
      size: Math.max(0, Number(value.size) || 0),
      sha256: String(value.sha256 || "").toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, 64)
    };
    return normalized;
  }

  function readSoundBankSelectionMeta() {
    return normalizeSoundBankSelectionMeta(readLocalJsonPref(SOUND_BANK_SELECTION_PREF));
  }

  function writeSoundBankSelectionMeta(meta) {
    const normalized = normalizeSoundBankSelectionMeta(meta);
    if (!normalized) return false;
    return writeLocalJsonPref(SOUND_BANK_SELECTION_PREF, normalized);
  }

  function newDefaultSoundBankSelectionMeta(updatedAt) {
    const resolvedUpdatedAt = updatedAt === undefined ? new Date().toISOString() : String(updatedAt || "");
    return {
      version: 1,
      mode: "default",
      updatedAt: resolvedUpdatedAt,
      name: "",
      extension: "",
      mimeType: GOOGLE_SOUND_BANK_MIME,
      size: 0,
      sha256: ""
    };
  }

  async function sha256Hex(bytes) {
    try {
      if (!window.crypto?.subtle) return "";
      const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
      const digest = await window.crypto.subtle.digest("SHA-256", view);
      return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    } catch (_) {
      return "";
    }
  }

  async function persistManualSoundBankCache(bytes, file) {
    const api = soundBankCacheApi();
    const updatedAt = new Date().toISOString();
    const name = String(file?.name || sf2Name || "SoundBank");
    const extension = soundBankExtension(name);
    const mimeType = String(file?.type || GOOGLE_SOUND_BANK_MIME);
    const sha256 = await sha256Hex(bytes);
    const meta = normalizeSoundBankSelectionMeta({
      version: 1,
      mode: "custom",
      updatedAt,
      name,
      extension,
      mimeType,
      size: bytes.byteLength,
      sha256
    });
    if (api?.putActive) {
      try {
        await api.putActive({
          bytes,
          name: meta.name,
          mimeType: meta.mimeType,
          extension: meta.extension,
          sha256: meta.sha256,
          updatedAt: meta.updatedAt
        });
      } catch (err) {
        console.warn("[Mobibard] Local sound-bank cache write failed.", err);
      }
    }
    writeSoundBankSelectionMeta(meta);
    return meta;
  }

  // The single custom SoundFont of older versions now lives in the shared SoundFont list.
  async function migrateLegacySoundBankToStack() {
    try {
      const meta = readSoundBankSelectionMeta();
      if (!meta || meta.mode !== "custom") return;
      const stack = window.MobibardSoundStack;
      const cached = await soundBankCacheApi()?.getActive?.();
      if (!stack || !cached?.bytes?.byteLength) return;
      await stack.ready();
      const name = meta.name || cached.name || "SoundBank";
      if (!stack.banks.some(bank => bank.stackName === name)) await stack.addFile(new File([cached.bytes], name));
      await clearLocalSoundBankCache();
    } catch (err) {
      console.warn("[Mobibard] Legacy sound bank migration failed.", err);
    }
  }

  async function restoreCachedSoundBankFromLocal() {
    const meta = readSoundBankSelectionMeta();
    if (!meta || meta.mode !== "custom") {
      soundFontIsDefault = true;
      sf2Name = DEFAULT_SOUND_BANK_FILE_NAME;
      return false;
    }
    const api = soundBankCacheApi();
    if (!api?.getActive) return false;
    try {
      const cached = await api.getActive();
      if (!cached?.bytes?.byteLength) return false;
      if (meta.size > 0 && cached.bytes.byteLength !== meta.size) return false;
      if (meta.sha256 && cached.sha256 && meta.sha256 !== String(cached.sha256).toLowerCase()) return false;
      const parsed = await parseSoundBank(cached.bytes);
      window.MabiSoundBank?.restoreForcedCompat?.(parsed, meta.name || cached.name, cached.bytes.byteLength);
      soundFont = parsed;
      soundFontIsDefault = false;
      sf2Name = meta.name || cached.name || "SoundBank";
      return true;
    } catch (err) {
      console.warn("[Mobibard] Failed to restore cached sound bank.", err);
      return false;
    }
  }

  async function clearLocalSoundBankCache(updatedAt = new Date().toISOString()) {
    try { await soundBankCacheApi()?.clearActive?.(); } catch (err) {
      console.warn("[Mobibard] Failed to clear cached sound bank.", err);
    }
    const meta = newDefaultSoundBankSelectionMeta(updatedAt);
    writeSoundBankSelectionMeta(meta);
    return meta;
  }

  // The bundled default and any SoundBank that declares itself MobiBard-compatible (INFO/ICMT marker, see
  // soundbank.js) share the 14-preset layout, so both use the direct MobiBard instrument mapping.
  function soundFontUsesMobibardMapping() {
    return Boolean(soundFontIsDefault || soundFont?.isMobibardCompatible || soundFont?.isEmbeddedDefault);
  }

  function describeMobibardMarker(bank) {
    const marker = bank?.mobibard;
    return marker ? `MobiBard${marker.version ? ` ${marker.version}` : ""}` : "";
  }

  function updateSoundFontUi(message = "") {
    if (!soundName) return;
    if (message) {
      soundName.textContent = message;
      return;
    }
    const markerText = describeMobibardMarker(soundFont);
    soundName.textContent = soundFontIsDefault
      ? i18nText("snd.restore_default")
      : `${sf2Name || "SoundBank"}${markerText ? ` · ${markerText}` : ""}`;
  }

  function openSf2Picker() {
    if (!sf2File) return;
    sf2File.value = "";
    openFilePickerInput(sf2File);
  }

  async function restoreDefaultSoundFont(options = {}) {
    const silent = Boolean(options?.silent);
    const syncGoogle = options?.syncGoogle !== false;
    const persistSelection = options?.persistSelection !== false;
    const selectionUpdatedAt = String(options?.updatedAt || new Date().toISOString());
    stopPlayback(false);
    stopMidiPreview();
    setSoundFontControlsBusy(true);
    soundFont = null;
    soundFontIsDefault = true;
    sf2Name = DEFAULT_SOUND_BANK_FILE_NAME;
    if (sf2File) sf2File.value = "";
    updateSoundFontUi(i18nText("snd.reading_soundbank"));
    let selectionMeta = null;
    try {
      if (persistSelection) selectionMeta = await clearLocalSoundBankCache(selectionUpdatedAt);
      await loadDefaultSf2IfNeeded();
      updateSoundFontUi();
      if (partSoundDialog?.open) {
        draftPartPresetKeys = normalizePresetKeyArray(draftPartPresetKeys || partPresetKeys);
        renderPartSoundRows();
        updateSoundPresetControls();
      }
      if (syncGoogle && isGoogleConnected()) {
        void syncDefaultSoundBankSelectionToGoogle(selectionMeta || newDefaultSoundBankSelectionMeta(selectionUpdatedAt));
      }
    } catch (err) {
      updateSoundFontUi();
      if (!silent) showToast([i18nText("snd.load_soundbank"), shortError(err)].filter(Boolean).join(": "), "error");
    } finally {
      setSoundFontControlsBusy(false);
    }
  }

  function openSourceFilePicker() {
    if (!midiFile) return;
    midiFile.value = "";
    openFilePickerInput(midiFile);
  }

  function closeImportDialogsForSourceReload() {
    cancelAudioAiImport();
    stopMidiPreview();
    setPlayerUiOriginalMidiImport(null);
    if (midiConvertDialog?.open) {
      try { midiConvertDialog.close("reload"); } catch (_) {}
      pendingMidiImport = null;
      pendingMidiSettings = null;
      setMidiConvertBusy(false);
    }
    if (mmiImportDialog?.open) {
      try { mmiImportDialog.close("reload"); } catch (_) {}
    }
  }

  async function loadSourceFile() {
    const file = midiFile.files?.[0];
    if (!file) return;
    await loadLocalSourceFile(file);
  }

  async function loadLocalSourceFile(file) {
    if (!file) return;
    const name = file.name || i18nText("file.selected");
    const ext = getSourceFileExtension(name);
    googleDriveMmlFileName = "";
    clearSuggestedMmlSaveFileName();
    closeImportDialogsForSourceReload();
    try {
      stopMidiPreview();
      stopPlayback(false);
      const projectMml = window.MabiEditorProject?.isProjectName?.(name)
        ? savedProjectSourceMml(new Uint8Array(await file.arrayBuffer()), name)
        : null;
      if (projectMml) {
        openSavedProjectMml(projectMml, name, midiLoadBtn, i18nText("st.loaded"));
      } else if (window.MabiMusicFormats?.isSupported(name, file.type || "")) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const importData = await buildPluginMidiImport(bytes, name, file.type || "");
        openMidiConvertDialog(importData);
      } else if (isAudioAiSource(name, file.type || "")) {
        let importData;
        try {
          importData = await buildAudioAiMidiImport(file, name, file.type || "");
        } catch (audioError) {
          if (audioError?.code === "aborted") return;
          console.error("Audio to MIDI conversion failed", audioError);
          showToast(audioAiErrorText(audioError), "error");
          return;
        }
        openMidiConvertDialog(importData);
      } else if (ext === "mmi") {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const loaded = await readMabiIccoMmiFile(bytes, name);
        if (!loaded) return;
        try {
          const normalized = normalizeImportedFullMml(loaded.mml);
          setMainMml(normalized.mml);
        } catch (optErr) {
          setMainMml(loaded.mml);
          showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_mmi", [shortError(optErr)])].filter(Boolean).join(": "), "info");
        }
        notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "mmi", sourceLabel: "MabiIcco", newSource: true, instrumentTargets: loaded.targets });
        applyImportedInstruments(loaded.targets);
        rememberSuggestedMmlSaveFileName(name);
        showLoadedChannelCount(midiLoadBtn, i18nText("st.loaded"), mainMml.value);
      } else if (ext === "mml") {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const loaded = await readThreeMleMmlFile(bytes, name);
        if (!loaded) return;
        try {
          const normalized = normalizeImportedFullMml(loaded.mml);
          setMainMml(normalized.mml);
        } catch (optErr) {
          setMainMml(loaded.mml);
          showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_3mle", [shortError(optErr)])].filter(Boolean).join(": "), "info");
        }
        notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "mml", sourceLabel: "3MLE", newSource: true, instrumentTargets: loaded.targets });
        applyImportedInstruments(loaded.targets);
        rememberSuggestedMmlSaveFileName(name);
        showLoadedChannelCount(midiLoadBtn, i18nText("st.loaded"), mainMml.value);
      } else if (ext === "txt") {
        const text = await file.text();
        const loaded = readMmlTextFile(text);
        try {
          const normalized = normalizeImportedFullMml(loaded);
          setMainMml(normalized.mml);
        } catch (optErr) {
          setMainMml(loaded);
          showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_file", [shortError(optErr)])].filter(Boolean).join(": "), "info");
        }
        notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "txt", sourceLabel: "MML", newSource: true });
        showLoadedChannelCount(midiLoadBtn, i18nText("st.loaded"), mainMml.value);
      } else {
        throw new Error(i18nText("xml.unsupported_file"));
      }
    } catch (err) {
      showToast([i18nText("file.load_fail"), shortError(err)].filter(Boolean).join(": "), "error");
    }
  }

  function installSourceFileDropHandlers() {
    document.addEventListener("dragover", (event) => {
      if (!isSourceFileDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = hasOpenAppDialog() || window.MabiUtils?.isFolderOnlyDrag?.(event.dataTransfer) ? "none" : "copy";
    });
    document.addEventListener("drop", (event) => {
      if (!isSourceFileDrag(event)) return;
      event.preventDefault();
      if (hasOpenAppDialog() || window.MabiUtils?.isFolderOnlyDrag?.(event.dataTransfer)) return;
      const file = findFirstSupportedSourceFile(window.MabiUtils?.getDroppedFiles ? window.MabiUtils.getDroppedFiles(event.dataTransfer) : event.dataTransfer?.files);
      if (!file) {
        showToast([i18nText("file.load_fail"), i18nText("xml.drag_drop")].filter(Boolean).join(": "), "error");
        return;
      }
      void loadLocalSourceFile(file);
    });
  }

  function isSourceFileDrag(event) {
    const types = Array.from(event.dataTransfer?.types || []);
    return types.includes("Files") || types.includes("application/x-moz-file");
  }

  function hasOpenAppDialog() {
    return Array.from(document.querySelectorAll("dialog")).some(dialog => dialog.open);
  }

  function getSourceFileExtension(name) {
    return String(name || "").split(".").pop()?.toLowerCase() || "";
  }

  function isSupportedSourceFile(file) {
    return Boolean(file && (window.MabiMusicFormats?.isSupported(file.name || "", file.type || "") || SOURCE_FILE_EXTENSIONS.has(getSourceFileExtension(file.name || ""))));
  }

  function findFirstSupportedSourceFile(files) {
    return Array.from(files || []).find(isSupportedSourceFile) || null;
  }


  // 불러온 원본은 첫 음 앞의 공통 무음만 걷어 내고, 무음을 새로 넣지 않는다.
  // 시작 공백은 자르기 뒤의 후처리 단계("leading")에서만 넣는다. 예전에는 여기서 2초를 미리 넣어
  // 자르기(원본 기준)의 시간 축이 시작 공백만큼 밀려 있었다.
  function normalizeImportedFullMml(text, { trimBeats = null } = {}) {
    const display = normalizeMmlForDisplay(text);
    // 악보 B(채널 7~12)에 내용이 있으면 12채널 그대로 정리한다(병렬 악보는 작업대가 켠다).
    const count = splitMmlParts(display).length > 6 ? PART_SLOT_MAX : partSlots();
    return addLeadingSilenceMml(display, {
      partCount: count,
      beats: 0,
      ...(Number.isFinite(trimBeats) ? { trimBeats } : {})
    });
  }


  function readMmlTextFile(text) {
    const raw = String(text || "").replace(/^\uFEFF/, "").trim();
    if (!/^MML\s*@/i.test(raw)) {
      throw new Error(i18nText("mml.txt_files"));
    }
    const m = raw.match(/^MML\s*@([\s\S]*);\s*$/i);
    if (!m) {
      throw new Error(i18nText("mml.semicolon_required"));
    }
    // 채널 내부 문법은 여기서 검사하지 않는다. 잘못된 명령은 편집기에서 빨간 배경으로 표시한다.
    return normalizeMmlForDisplay(raw);
  }


  function countMmlChannels(text) {
    try {
      return splitMmlParts(normalizeMmlForDisplay(text))
        .slice(0, MMI_IMPORT_MAX_CHANNELS)
        .filter(part => String(part || "").trim()).length;
    } catch (_) {
      return 0;
    }
  }

  function showLoadedChannelCount(button, label, text) {
    const count = countMmlChannels(text);
    if (count > 0) {
      flashButton(button, i18nText("ui.channel_count", [formatCount(count)]));
      return;
    }
    flashButton(button, label || i18nText("st.loaded"));
  }

  // ---- MabiIcco 템포/시작 위치 반영 ----
  // MabiIcco 파일은 템포를 트랙 MML 안이 아니라 [mml-score] 의 tempo= 줄(틱T템포, 4분음표=96틱)에 따로 두고,
  // 트랙별 시작 위치(startOffset/startDelta)도 따로 둔다. 이것을 MML 로 옮기지 않으면 모두 T120 으로 재생된다.
  // 4분음표 96틱 = 공용 칸 48칸(2틱 = 1칸). 셋잇단 자리도 공용 길이 분해(MabiTime)로 쉼표가 된다.
  function mmiTicksToRests(ticks) {
    const cells = Math.max(0, Math.round((Number(ticks) || 0) / 2));
    const T = window.MabiTime;
    const tokens = T.lengthTokens(T.nearestWritableCells(cells, { minimum: 0 })) || [];
    return tokens.map(token => `r${token}`).join("");
  }
  // 파트 안의 음/쉼표 시작 위치(박)를 훑는다. 반환: { starts:[{index, beat}], total }
  function scanMmlPartBeats(part) {
    const src = String(part || "");
    const starts = [];
    let i = 0, beat = 0, defLen = 4, defDots = 0;
    const readNum = () => { const m = /^\d+/.exec(src.slice(i)); if (!m) return null; i += m[0].length; return Number(m[0]); };
    const readDots = () => { let n = 0; while (src[i] === ".") { n++; i++; } return n; };
    const beatsOf = (len, dots) => { let b = 4 / Math.max(1, len), add = b / 2; for (let d = 0; d < dots; d++) { b += add; add /= 2; } return b; };
    while (i < src.length) {
      const ch = src[i].toLowerCase();
      if ("cdefgabr".includes(ch)) {
        starts.push({ index: i, beat });
        i++;
        if (ch !== "r" && "+#-".includes(src[i] || "")) i++;
        const len = readNum(), dots = readDots();
        beat += len ? beatsOf(len, dots) : beatsOf(defLen, defDots + dots);
      } else if (ch === "n") {
        starts.push({ index: i, beat });
        i++; readNum();
        beat += beatsOf(defLen, defDots + readDots());
      } else if (ch === "l") {
        i++; const len = readNum(); const dots = readDots();
        if (len) { defLen = len; defDots = dots; }
      } else i++;
    }
    return { starts, total: beat };
  }
  // 템포 이벤트를 파트의 해당 위치(가장 가까운 다음 음/쉼표 앞)에 t 명령으로 넣는다. 끝보다 뒤면 쉼표로 늘려서 넣는다.
  function insertMmiTempoEvents(part, events) {
    let out = String(part || "");
    const list = (events || []).filter(e => Number.isFinite(Number(e?.beat)) && Number.isFinite(Number(e?.bpm)))
      .map(e => ({ beat: Math.max(0, Number(e.beat)), bpm: Math.round(Number(e.bpm)) }))
      .sort((a, b) => a.beat - b.beat);
    if (!list.length) return out;
    const { starts, total } = scanMmlPartBeats(out);
    const inserts = [];
    let tail = "";
    let tailBeat = total;
    for (const ev of list) {
      const hit = starts.find(item => item.beat >= ev.beat - 1e-6);
      if (hit) inserts.push({ index: hit.index, text: `t${ev.bpm}` });
      else {
        if (ev.beat > tailBeat + 1e-6) { tail += mmiTicksToRests((ev.beat - tailBeat) * 96); tailBeat = ev.beat; }
        tail += `t${ev.bpm}`;
      }
    }
    for (const item of inserts.sort((a, b) => b.index - a.index)) out = out.slice(0, item.index) + item.text + out.slice(item.index);
    return out + tail;
  }
  // 후보(트랙 파트)를 MabiIcco 시간 정보에 맞춰 바꾼다: 시작 위치만큼 쉼표 + (전역 템포가 있으면) 템포를 파트 안으로.
  function applyMmiTimingToCandidates(candidates) {
    const globalTempo = (candidates.find(c => Array.isArray(c.mmiGlobalTempoEvents) && c.mmiGlobalTempoEvents.length)?.mmiGlobalTempoEvents) || [];
    return candidates.map(candidate => {
      let value = normalizeMmiLegacyLengthsInPart(cleanupMmiMmlValue(candidate.value || ""));
      if (globalTempo.length) value = value.replace(/t\d+/gi, "");
      const startTick = Math.max(0, Number(candidate.mmiStartTick) || 0);
      if (startTick > 0) value = mmiTicksToRests(startTick) + value;
      if (globalTempo.length) value = insertMmiTempoEvents(value, globalTempo);
      return { ...candidate, value, mmiHasGlobalTempo: globalTempo.length > 0, mmiTempoEvents: globalTempo };
    });
  }
  // 선택된 파트들: 템포는 Mabinogi 에서 전 파트 공통이므로, 가장 긴 파트 하나에만 남겨 글자 수를 아낀다.
  function keepMmiTempoInLongestPart(parts, events) {
    if (!events?.length) return parts;
    const stripped = parts.map(part => String(part || "").replace(/t\d+/gi, ""));
    let carrier = 0, longest = -1;
    stripped.forEach((part, index) => { if (!part.trim()) return; const total = scanMmlPartBeats(part).total; if (total > longest) { longest = total; carrier = index; } });
    stripped[carrier] = insertMmiTempoEvents(stripped[carrier], events);
    return stripped;
  }

  // 고른 채널들 → { mml, targets(채널 자리마다 모비바드 악기 id, 모르면 "") }. 7개 이상이면 악보 A · B 12자리를 쓴다.
  function composeImportedChannels(selected, tempoEvents = []) {
    const channels = selected.slice(0, MMI_IMPORT_MAX_CHANNELS);
    const parts = keepMmiTempoInLongestPart(channels.map(channel => channel.value), tempoEvents)
      .map(part => normalizeMmiLegacyLengthsInPart(part));
    const partCount = parts.length > 6 ? MMI_IMPORT_MAX_CHANNELS : 6;
    while (parts.length < partCount) parts.push("");
    return {
      mml: normalizeMmlForDisplay(composeMml(parts, { preserveEmpty: true, partCount })),
      targets: channels.map(channel => channel.target || "")
    };
  }

  // 파일에 적힌 악기를 채널 소리(자동)로 쓴다. 악기 정보가 없는 파일이면 지금 소리를 그대로 둔다.
  function applyImportedInstruments(targets) {
    if (!targets?.some(Boolean)) return;
    const list = window.MobibardDefaultInstrumentMap?.targets || [];
    rememberMidiPartSoundPreset(targets.map(id => list.find(item => item.id === id)?.presetKey || DEFAULT_PART_PRESET_KEY));
  }

  async function readMabiIccoMmiFile(data, name = i18nText("file.mmi")) {
    const text = decodeTextFileBytes(data).replace(/^\uFEFF/, "");
    // 확장자만 .mmi 이고 내용은 3MLE 인 파일도 있다.
    if (window.MabiThreeMle?.isThreeMleText(text)) return readThreeMleMmlFile(text, name);
    const candidates = applyMmiTimingToCandidates(extractMabiIccoMmlPartCandidates(text));
    if (!candidates.length) {
      throw new Error(i18nText("mml.code_not_found", [name]));
    }
    const selected = await openMmiImportDialog(candidates, name);
    return selected ? composeImportedChannels(selected, candidates[0]?.mmiTempoEvents || []) : null;
  }

  async function readThreeMleMmlFile(data, name = i18nText("mml.mle3_file")) {
    const text = decodeTextFileBytes(data).replace(/^\uFEFF/, "");
    if (/^\s*MML\s*@/i.test(text)) {
      return { mml: readMmlTextFile(text), targets: [] };
    }
    const globalTempo = extractThreeMleGlobalTempo(text);
    const candidates = applyThreeMleGlobalTempoToCandidates(extractThreeMleMmlPartCandidates(text), globalTempo);
    if (!candidates.length) {
      throw new Error(i18nText("mml.mle3_channels_not_found", [name]));
    }
    const selected = await openMmiImportDialog(candidates, name);
    return selected ? composeImportedChannels(selected) : null;
  }


  function openMmiImportDialog(candidates, name = i18nText("file.mmi")) {
    const normalizedCandidates = (candidates || [])
      .map((candidate, index) => ({
        label: candidate.label || i18nText("ui.channel_n", [index + 1]),
        value: cleanupMmiMmlValue(candidate.value || ""),
        target: candidate.mmiTarget || "",
        index
      }))
      .filter(candidate => candidate.value.trim())
      .slice(0, MMI_IMPORT_MAX_DETECTED_PARTS);

    if (!normalizedCandidates.length) {
      throw new Error(i18nText("mml.import_channels_not_found", [name]));
    }

    if (!mmiImportDialog?.showModal || !mmiChannelList) {
      return Promise.resolve(normalizedCandidates.slice(0, MMI_IMPORT_MAX_CHANNELS));
    }

    return new Promise(resolve => {
      pendingMmiImport = { candidates: normalizedCandidates, resolve };
      renderMmiImportDialog(name);
      try {
        mmiImportDialog.showModal();
      } catch (_) {
        resolveMmiImportDialog(normalizedCandidates.slice(0, MMI_IMPORT_MAX_CHANNELS));
      }
    });
  }

  function renderMmiImportDialog(name = i18nText("file.mmi")) {
    if (!pendingMmiImport || !mmiChannelList) return;
    const candidates = pendingMmiImport.candidates || [];
    if (mmiImportSummary) {
      mmiImportSummary.textContent = i18nText("mml.import_summary", [name, formatCount(candidates.length), MMI_IMPORT_MAX_CHANNELS]);
    }
    mmiChannelList.innerHTML = candidates.map((candidate, index) => {
      const normalized = normalizeMmiLegacyLengthsInPart(candidate.value);
      const changed = normalized !== candidate.value;
      const checked = index < MMI_IMPORT_MAX_CHANNELS ? " checked" : "";
      const preview = normalized.replace(/\s+/g, " ").slice(0, 180) || i18nText("ui.empty_ch");
      const meta = [i18nText("ui.char_count", [formatCount(normalized.length)])];
      if (changed) meta.push(i18nText("ui.length_correction"));
      return `
        <div class="mmi-channel-row${checked ? " selected" : ""}" data-mmi-row="${index}">
          <input class="mmi-channel-check" type="checkbox" value="${index}"${checked} aria-label="${escapeHtml(i18nText("aria.select_item", [candidate.label || i18nText("ui.channel_n", [index + 1])]))}" />
          <span class="mmi-channel-main">
            <strong>${escapeHtml(candidate.label || i18nText("ui.channel_n", [index + 1]))}</strong>
            <small>${escapeHtml(meta.join(" · "))}</small>
          </span>
          <code>${escapeHtml(preview)}${normalized.length > 180 ? "…" : ""}</code>
          <button class="mmi-preview-btn" type="button" data-mmi-preview="${index}" aria-label="${escapeHtml(i18nText("aria.listen_item", [candidate.label || i18nText("ui.channel_n", [index + 1])]))}">${escapeHtml(i18nText("ui.listen"))}</button>
        </div>`;
    }).join("");
    Array.from(mmiChannelList.querySelectorAll(".mmi-channel-check")).forEach(input => {
      input.addEventListener("change", handleMmiImportSelectionChanged);
    });
    Array.from(mmiChannelList.querySelectorAll("[data-mmi-preview]")).forEach(button => {
      button.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void previewMmiImportCandidate(Number(button.dataset.mmiPreview), button);
      });
    });
    Array.from(mmiChannelList.querySelectorAll("[data-mmi-row]")).forEach(row => {
      row.addEventListener("click", (ev) => {
        if (ev.target?.closest?.("button, input, a, select, textarea")) return;
        const input = row.querySelector(".mmi-channel-check");
        if (!input || input.disabled) return;
        input.checked = !input.checked;
        handleMmiImportSelectionChanged();
      });
    });
    updateMmiImportSelectionState();
  }

  function getSelectedMmiImportIndexes() {
    if (!mmiChannelList) return [];
    return Array.from(mmiChannelList.querySelectorAll(".mmi-channel-check:checked"))
      .map(input => Number(input.value))
      .filter(index => Number.isInteger(index));
  }

  function getSelectedMmiImportCandidates() {
    if (!pendingMmiImport) return [];
    return getSelectedMmiImportIndexes()
      .slice(0, MMI_IMPORT_MAX_CHANNELS)
      .map(index => pendingMmiImport.candidates[index])
      .filter(candidate => candidate?.value.trim());
  }

  function getSelectedMmiImportParts() {
    return getSelectedMmiImportCandidates().map(candidate => candidate.value);
  }

  function handleMmiImportSelectionChanged() {
    if (splitPreviewButton === mmiFullPreviewBtn) stopMidiPreview();
    updateMmiImportSelectionState();
  }

  function setMmiImportStatus(message = "") {
    if (!mmiImportStatus) return;
    const text = String(message || "");
    mmiImportStatus.textContent = text;
    mmiImportStatus.closest(".mmi-import-status-row")?.toggleAttribute("hidden", !text);
  }

  function updateMmiImportSelectionState() {
    if (!mmiChannelList) return;
    const checks = Array.from(mmiChannelList.querySelectorAll(".mmi-channel-check"));
    const checked = checks.filter(input => input.checked);
    const checkedCount = checked.length;
    if (mmiImportTitle) {
      mmiImportTitle.textContent = i18nText("mml.select_chs_total", [checkedCount, MMI_IMPORT_MAX_CHANNELS]);
    }
    for (const input of checks) {
      input.disabled = !input.checked && checkedCount >= MMI_IMPORT_MAX_CHANNELS;
      input.closest(".mmi-channel-row")?.classList.toggle("selected", Boolean(input.checked));
    }
    setMmiImportStatus(checkedCount ? "" : i18nText("msg.select_one_ch"));
    if (mmiFullPreviewBtn) mmiFullPreviewBtn.disabled = checkedCount < 1 && splitPreviewButton !== mmiFullPreviewBtn;
    if (mmiAllPreviewBtn) mmiAllPreviewBtn.disabled = getAllMmiImportParts().length < 1 && splitPreviewButton !== mmiAllPreviewBtn;
    if (mmiImportClear) mmiImportClear.disabled = checkedCount < 1;
    if (mmiImportApply) mmiImportApply.disabled = checkedCount < 1;
  }

  function clearMmiImportSelection() {
    if (!mmiChannelList) return;
    if (splitPreviewButton === mmiFullPreviewBtn) stopMidiPreview();
    Array.from(mmiChannelList.querySelectorAll(".mmi-channel-check")).forEach(input => {
      input.checked = false;
      input.disabled = false;
    });
    updateMmiImportSelectionState();
  }

  async function toggleMmiSelectedPreview() {
    if (!pendingMmiImport || !mmiChannelList) return;
    const button = mmiFullPreviewBtn instanceof HTMLElement ? mmiFullPreviewBtn : null;
    if (button && splitPreviewButton === button) {
      stopMidiPreview();
      updateMmiImportSelectionState();
      return;
    }

    const selectedParts = getSelectedMmiImportParts();
    if (!selectedParts.length) {
      setMmiImportStatus(i18nText("msg.select_one_ch_2"));
      return;
    }

    await playMmiImportPartsPreview(selectedParts, {
      button,
      statusText: i18nText("mml.preview_selected_status", [selectedParts.length, MMI_IMPORT_MAX_CHANNELS]),
      errorPrefix: i18nText("err.preview_select")
    });
  }

  async function toggleMmiAllPreview() {
    if (!pendingMmiImport) return;
    const button = mmiAllPreviewBtn instanceof HTMLElement ? mmiAllPreviewBtn : null;
    if (button && splitPreviewButton === button) {
      stopMidiPreview();
      updateMmiImportSelectionState();
      return;
    }

    const allParts = getAllMmiImportParts();
    if (!allParts.length) {
      setMmiImportStatus(i18nText("mml.file_contain"));
      return;
    }

    await playMmiImportPartsPreview(allParts, {
      button,
      statusText: i18nText("mml.preview_all_status", [allParts.length]),
      errorPrefix: i18nText("err.preview_all"),
      allowManyParts: true
    });
  }

  function getAllMmiImportParts() {
    if (!pendingMmiImport) return [];
    return (pendingMmiImport.candidates || [])
      .map(candidate => candidate?.value || "")
      .filter(value => String(value || "").trim());
  }

  async function playMmiImportPartsPreview(rawParts, options = {}) {
    const button = options.button instanceof HTMLElement ? options.button : null;
    const parts = (rawParts || [])
      .map(part => normalizeMmiLegacyLengthsInPart(cleanupMmiMmlValue(part || "")))
      .filter(part => part.trim());
    if (!parts.length) {
      setMmiImportStatus(i18nText("mml.no_chs"));
      return;
    }

    try {
      stopPlayback(false);
      stopMidiPreview();
      if (button) setSplitPreviewButton(button);
      setMmiImportStatus(options.statusText || i18nText("ui.preview_wait"));

      await loadDefaultSf2IfNeeded();
      const ctx = await ensureAudioContext();
      const scheduled = buildMmiImportPreviewSchedule(parts, { allowManyParts: Boolean(options.allowManyParts) });
      const notes = Array.isArray(scheduled.notes) ? scheduled.notes : [];
      if (!notes.length) throw new Error(i18nText("msg.no_notes_preview"));
      if (!soundFont?.presets?.length) throw new Error(i18nText("snd.find_avail"));

      const prepared = prepareMmiImportPreviewNotes(ctx, notes, parts.length);
      if (!prepared.length) throw new Error(i18nText("msg.no_audible"));

      const duration = notes.reduce((m, n) => Math.max(m, (Number(n.start) || 0) + (Number(n.durationSec) || 0)), 0);
      const gainScale = computeAutoGainScale(prepared, { windowStart: 0, windowEnd: duration });
      const result = schedulePreparedNotes(ctx, prepared, {
        baseTime: ctx.currentTime + 0.03,
        fromSec: 0,
        playbackSpeed,
        windowStart: 0,
        windowEnd: Math.max(0.5, duration + 0.1),
        destination: masterGain || ctx.destination,
        activeSources: midiPreviewSources,
        scheduledIds: null,
        minLeadTime: 0.01,
        gainScale
      });
      const stopMs = Math.max(800, (result.maxEnd - ctx.currentTime + 0.35) * 1000);
      midiPreviewTimer = window.setTimeout(() => {
        stopMidiPreview();
        updateMmiImportSelectionState();
      }, stopMs);
    } catch (err) {
      stopMidiPreview();
      setMmiImportStatus(i18nText("err.with_detail", [options.errorPrefix || i18nText("err.preview"), shortError(err)]));
    }
  }

  function buildMmiImportPreviewSchedule(parts, options = {}) {
    const normalizedParts = (parts || []).map(part => normalizeMmiLegacyLengthsInPart(cleanupMmiMmlValue(part || "")));
    if (!options.allowManyParts) {
      const fixedParts = normalizedParts.slice(0, MMI_IMPORT_MAX_CHANNELS);
      while (fixedParts.length < MMI_IMPORT_MAX_CHANNELS) fixedParts.push("");
      const mml = composeMml(fixedParts, { preserveEmpty: true, partCount: MMI_IMPORT_MAX_CHANNELS });
      return buildSchedule(parseMabinogiMml(mml));
    }

    const parsedParts = normalizedParts.map((part, index) => parseMmlPart(part, index));
    const tempos = [{ beat: 0, bpm: 120, part: -1, order: -1 }];
    for (const part of parsedParts) {
      if (Array.isArray(part.tempos)) tempos.push(...part.tempos);
    }
    tempos.sort((a, b) => a.beat - b.beat || a.order - b.order || a.part - b.part);
    return buildSchedule({ parts: parsedParts, tempos: normalizeMmiImportPreviewTempoMap(tempos) });
  }

  function normalizeMmiImportPreviewTempoMap(events) {
    const map = [];
    for (const ev of events || []) {
      if (!Number.isFinite(Number(ev?.beat)) || !Number.isFinite(Number(ev?.bpm))) continue;
      const beat = Number(ev.beat);
      const bpm = Number(ev.bpm);
      const last = map[map.length - 1];
      if (last && Math.abs(last.beat - beat) < 1e-9) last.bpm = bpm;
      else map.push({ beat, bpm });
    }
    if (!map.length || Math.abs(map[0].beat) > 1e-9) map.unshift({ beat: 0, bpm: 120 });
    return map;
  }

  function prepareMmiImportPreviewNotes(ctx, notes, partCount) {
    const prepared = [];
    const count = Math.max(0, Number(partCount) || 0);
    for (let partIndex = 0; partIndex < count; partIndex++) {
      const partNotes = notes.filter(note => note.part === partIndex);
      if (!partNotes.length) continue;
      const bankPreset = getPartBankPreset(partIndex % MMI_IMPORT_MAX_CHANNELS);
      if (!bankPreset) continue;
      prepared.push(...prepareNotes(ctx, bankPreset.soundBank, bankPreset.preset, partNotes));
    }
    prepared.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi || a.id - b.id);
    for (let i = 0; i < prepared.length; i++) prepared[i].id = i;
    return prepared;
  }

  async function previewMmiImportCandidate(index, triggerButton = null) {
    const candidates = pendingMmiImport?.candidates || [];
    const candidate = candidates[Number(index)];
    if (!candidate) return;

    const button = triggerButton instanceof HTMLElement ? triggerButton : null;
    if (button && splitPreviewButton === button) {
      stopMidiPreview();
      updateMmiImportSelectionState();
      return;
    }

    try {
      stopPlayback(false);
      stopMidiPreview();
      if (button) setSplitPreviewButton(button);
      if (button) {
        button.textContent = i18nText("player.stop");
        button.classList.add("danger");
        button.setAttribute("aria-pressed", "true");
      }
      setMmiImportStatus(i18nText("mml.preview_channel_status", [candidate.label || i18nText("ui.channel_selected")]));

      await loadDefaultSf2IfNeeded();
      const ctx = await ensureAudioContext();
      const part = normalizeMmiLegacyLengthsInPart(cleanupMmiMmlValue(candidate.value || ""));
      const mml = composeMml([part], { preserveEmpty: true, partCount: 1 });
      const parsed = parseMabinogiMml(mml);
      const scheduled = buildSchedule(parsed);
      const notes = Array.isArray(scheduled.notes) ? scheduled.notes : [];
      if (!notes.length) throw new Error(i18nText("msg.no_notes_preview"));
      if (!soundFont?.presets?.length) throw new Error(i18nText("snd.find_avail"));

      const firstStart = notes.reduce((m, n) => Math.min(m, Number(n.start) || 0), Infinity);
      const lastEnd = notes.reduce((m, n) => Math.max(m, (Number(n.start) || 0) + (Number(n.durationSec) || 0)), 0);
      const fromSec = Number.isFinite(firstStart) ? Math.max(0, firstStart) : 0;
      const windowEnd = Math.min(lastEnd, fromSec + 10);
      const bankPreset = getPartBankPreset(0);
      if (!bankPreset) throw new Error(i18nText("snd.find_preview"));
      const prepared = prepareNotes(ctx, bankPreset.soundBank, bankPreset.preset, notes).sort((a, b) => a.start - b.start || a.midi - b.midi);
      for (let i = 0; i < prepared.length; i++) prepared[i].id = i;
      if (!prepared.length) throw new Error(i18nText("msg.no_audible"));
      const gainScale = computeAutoGainScale(prepared, { windowStart: fromSec, windowEnd });

      const result = schedulePreparedNotes(ctx, prepared, {
        baseTime: ctx.currentTime + 0.03,
        fromSec,
        playbackSpeed,
        windowStart: fromSec,
        windowEnd: Math.max(fromSec + 0.25, windowEnd + 0.05),
        destination: masterGain || ctx.destination,
        activeSources: midiPreviewSources,
        scheduledIds: new Set(),
        minLeadTime: 0.012,
        gainScale
      });
      const stopMs = Math.max(800, Math.min(12000, (result.maxEnd - ctx.currentTime + 0.35) * 1000));
      midiPreviewTimer = window.setTimeout(() => {
        stopMidiPreview();
        updateMmiImportSelectionState();
      }, stopMs);
    } catch (err) {
      stopMidiPreview();
      setMmiImportStatus(i18nText("err.with_detail", [i18nText("err.preview"), shortError(err)]));
    }
  }

  function applyMmiImportDialog() {
    if (!pendingMmiImport || !mmiChannelList) return;
    const selected = getSelectedMmiImportCandidates();
    if (!selected.length) {
      setMmiImportStatus(i18nText("msg.select_one_ch"));
      return;
    }
    resolveMmiImportDialog(selected);
    if (mmiImportDialog?.open) mmiImportDialog.close("apply");
  }

  function closeMmiImportDialog(value = null) {
    resolveMmiImportDialog(value);
    if (mmiImportDialog?.open) mmiImportDialog.close(value ? "apply" : "cancel");
  }

  function resolveMmiImportDialog(value) {
    if (!pendingMmiImport) return;
    const resolve = pendingMmiImport.resolve;
    pendingMmiImport = null;
    if (typeof resolve === "function") resolve(value);
  }


  function decodeTextFileBytes(data) {
    if (typeof data === "string") return data;
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || []);
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes);
    }
    const utf8 = new TextDecoder("utf-8").decode(bytes);
    const bad = (utf8.match(/\uFFFD/g) || []).length;
    if (bad > 0 && typeof TextDecoder === "function") {
      for (const enc of ["shift_jis", "windows-31j", "euc-kr"]) {
        try {
          const decoded = new TextDecoder(enc).decode(bytes);
          const decodedBad = (decoded.match(/\uFFFD/g) || []).length;
          if (decodedBad < bad) return decoded;
        } catch (_) {}
      }
    }
    return utf8;
  }

  function extractThreeMleGlobalTempo(text) {
    const source = String(text || "");
    const channel1 = extractThreeMleSectionBlock(source, "Channel1");
    const scanSources = [channel1, source].filter(Boolean);
    for (const scanSource of scanSources) {
      const lines = String(scanSource || "").split(/\r?\n/);
      for (const line of lines) {
        const cleaned = cleanupThreeMleMmlLine(line);
        const m = /(?:^|[^a-z])t\s*(\d{2,3})/i.exec(cleaned);
        if (!m) continue;
        const bpm = clampInt(Number(m[1]) || 0, 32, 255);
        if (bpm) return `t${bpm}`;
      }
      const rawMatch = /(?:^|[^a-z])t\s*(\d{2,3})/i.exec(String(scanSource || ""));
      if (rawMatch) {
        const bpm = clampInt(Number(rawMatch[1]) || 0, 32, 255);
        if (bpm) return `t${bpm}`;
      }
    }
    return "";
  }

  function extractThreeMleSectionBlock(text, sectionName) {
    const source = String(text || "");
    const escaped = String(sectionName || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`^\\s*\\[${escaped}\\]\\s*$`, "im");
    const match = re.exec(source);
    if (!match) return "";
    const start = match.index + match[0].length;
    const next = /^\s*\[[^\]]+\]\s*$/gim;
    next.lastIndex = start;
    const nextMatch = next.exec(source);
    const end = nextMatch ? nextMatch.index : source.length;
    return source.slice(start, end);
  }

  function applyThreeMleGlobalTempoToCandidates(candidates, tempoToken) {
    const tempo = String(tempoToken || "").trim();
    if (!tempo) return candidates || [];
    return (candidates || []).map(candidate => {
      const value = String(candidate?.value || "").trim();
      if (!value) return candidate;
      const nextValue = /^t\s*\d+/i.test(value) ? value : `${tempo}${value}`;
      return { ...candidate, value: nextValue };
    });
  }

  function extractThreeMleMmlPartCandidates(text) {
    const source = String(text || "");
    const headers = [];
    const headerRe = /^\s*\[([^\]]+)\]\s*$/gim;
    let m;
    while ((m = headerRe.exec(source))) {
      headers.push({ title: String(m[1] || "").trim(), index: m.index, end: headerRe.lastIndex });
    }

    const channelInfo = window.MabiThreeMle?.readChannelInfo(source);
    const records = [];
    for (let i = 0; i < headers.length; i++) {
      const header = headers[i];
      const chMatch = /^Channel\s*(\d+)$/i.exec(header.title);
      if (!chMatch) continue;
      const channelNo = Number(chMatch[1]) || records.length + 1;
      const nextIndex = headers[i + 1]?.index ?? source.length;
      const block = source.slice(header.end, nextIndex);
      const codes = extractThreeMleChannelMmlParts(block).filter(code => hasThreeMlePlayableTokens(code) && looksLikeMmlPart(code));
      const info = channelInfo?.get(channelNo);
      const name = extractThreeMleChannelName(block) || info?.name || "";
      codes.forEach((code, index) => records.push({
        label: formatMmiChannelLabel(channelNo, name) + (codes.length > 1 ? ` (${index + 1})` : ""),
        value: code,
        name,
        mmiTarget: info?.target || ""
      }));
      if (records.length >= MMI_IMPORT_MAX_DETECTED_PARTS) break;
    }
    return records;
  }

  function extractThreeMleChannelName(block) {
    const text = String(block || "");
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const m = /^\s*\/\/\s*(.+?)\s*$/.exec(line);
      if (!m) continue;
      const raw = m[1] || "";
      if (!raw || /^#/.test(raw)) continue;
      if (/^(initialize|init|using_extension|using_channel)$/i.test(raw.trim())) continue;
      const name = cleanupMmiNameValue(raw);
      if (name) return name;
    }
    return "";
  }

  function extractThreeMleChannelMmlParts(block) {
    const lines = String(block || "").split(/\r?\n/);
    const parts = [];
    for (const line of lines) {
      const cleaned = cleanupThreeMleMmlLine(line);
      if (cleaned) parts.push(cleaned);
    }
    return window.MabiThreeMle.splitChannelParts(cleanupThreeMleMmlCode(parts.join("")));
  }

  function cleanupThreeMleMmlLine(line) {
    let s = String(line || "");
    if (!s.trim() || /^\s*\/\//.test(s)) return "";
    s = s.replace(/^\s*\/\*\s*M\s*\d+\s*\*\/\s*/i, "");
    s = s.replace(/\/\*[\s\S]*?\*\//g, "");
    s = s.replace(/\/\/.*$/g, "");
    return cleanupThreeMleMmlCode(s);
  }

  function cleanupThreeMleMmlCode(value) {
    let s = String(value || "");
    s = s.replace(/\bEXx[^\s]*/gi, "");
    s = s.replace(/[Yy]\s*\d+\s*,\s*-?\d+/g, "");
    s = s.replace(/@\s*-?\d+/g, "");
    s = s.replace(/~\s*-?\d+(?:\s*,\s*-?\d+)*/g, "");
    s = s.replace(/[Vv]\s*(\d+)/g, (_, raw) => {
      const n = Math.max(0, Number(raw) || 0);
      const scaled = n > 15 ? Math.round(Math.min(127, n) * 15 / 127) : n;
      return `v${clampInt(scaled, 0, 15)}`;
    });
    s = s.replace(/[^cdefgabronltv<>+#\-&.0-9*,\s]/gi, "");
    return s.replace(/\s+/g, "").trim();
  }

  function hasThreeMlePlayableTokens(value) {
    return /[cdefgabn]/i.test(String(value || ""));
  }
  // MabiIcco(.mmi) 읽기/정리는 공용 플러그인(plugins/formats/mmi/format-mmi.js)이 맡습니다.
  // 여기에는 플레이어 고유의 MML 파트 검사만 둡니다.
  const MABI_MMI = () => window.MabiMmi;
  const MMI_NAME_OPTIONS = { isMmlPart: (value) => looksLikeMmlPart(value) };

  function extractMabiIccoMmlPartCandidates(text) {
    return MABI_MMI().extractCandidates(text, {
      isMmlPart: looksLikeMmlPart,
      nameOptions: MMI_NAME_OPTIONS,
    });
  }

  function extractMmiNameMarkers(source) {
    return MABI_MMI().extractNameMarkers(source, MMI_NAME_OPTIONS);
  }

  function cleanupMmiNameValue(value) {
    return MABI_MMI().cleanupNameValue(value, MMI_NAME_OPTIONS);
  }

  function findMmiNameForCandidate(position, markers, orderIndex = 0) {
    return MABI_MMI().findNameForCandidate(position, markers, orderIndex);
  }

  function formatMmiChannelLabel(number, name = "") {
    return MABI_MMI().formatChannelLabel(number, name, MMI_NAME_OPTIONS);
  }

  function cleanupMmiMmlValue(value) {
    return MABI_MMI().cleanupMmlValue(value);
  }

  function normalizeMmiLegacyLengthsInPart(value) {
    return MABI_MMI().normalizeLegacyLengths(value);
  }

  function looksLikeMmlPart(value) {
    const s = String(value || "").trim();
    if (!s) return false;
    if (/[^cdefgabronltv<>+#\-&.0-9\s]/i.test(s)) return false;
    if (!/[cdefgabronrltv<>]/i.test(s)) return false;
    const normalized = normalizeMmiLegacyLengthsInPart(s);
    try {
      const parsed = parseMabinogiMml(composeMml([normalized], { preserveEmpty: true, partCount: 1 }));
      const part = parsed.parts?.[0];
      return Boolean(part && (part.notes.length || part.tempos.length || /[rR]/.test(normalized)));
    } catch (_) {
      return false;
    }
  }

  // MML/MMI/텍스트/구글 문서처럼 노트를 읽을 수 있는 재료가 들어오면 MIDI로 바꿔 악기 탭을 켠다.
  // 마비꼬 · 3MLE 파일에 적힌 악기는 그대로 쓰고, 악기 정보가 없으면 피아노로 시작한다.
  const MML_INSTRUMENT_TAB_SOURCE_TYPES = new Set(["mml", "mmi", "txt", "gdocs"]);

  function clearMmlInstrumentTabSource() {
    pendingMidiImport = null;
    window.MobibardSetMidiFeatures?.(null);
    pendingMidiSettings = null;
    midiAppliedSettingsSnapshot = null;
    if (midiConvertDialog?.open) { try { midiConvertDialog.close("reload"); } catch (_) {} }
  }

  function prepareMidiImportFromMml(detail) {
    const api = window.MabiMmlMidi;
    if (typeof api?.buildMidiFromMml !== "function" || midiConvertBusy) return;
    // 새 MML 소스가 들어왔으니 이전 소스(MIDI 포함)의 악기 설정은 버린다.
    if (midiConvertDialog?.open) { try { midiConvertDialog.close("reload"); } catch (_) {} }
    pendingMidiImport = null;
    pendingMidiSettings = null;
    midiAppliedSettingsSnapshot = null;
    const name = String(detail?.name || i18nText("mml.pasted_name"));
    const soundTargets = window.MobibardDefaultInstrumentMap?.targets || [];
    let importData;
    try {
      const built = api.buildMidiFromMml(String(detail?.mml || ""), {
        title: name,
        embeddedDefault: true,
        keepSilent: true,   // V0 음도 남겨 볼륨을 올리면 소리가 나게 한다
        instruments: (detail?.instrumentTargets || []).map(id => ({ bank: 0, program: soundTargets.find(item => item.id === id)?.preset ?? 0 })),
        maxParts: PART_SLOT_MAX,
        partNames: Array.from({ length: PART_SLOT_MAX }, (_, index) => PART_LABELS[index])
      });
      const bytes = built.bytes instanceof Uint8Array ? built.bytes : new Uint8Array(built.bytes || []);
      importData = {
        bytes,
        name,
        overview: analyzeMidi(bytes, name),
        sourceType: String(detail?.sourceType || "mml"),
        sourceLabel: String(detail?.sourceLabel || "MML"),
        cacheFingerprint: buildSourceFileFingerprint("mml", bytes),
        fromMml: true
      };
    } catch (_) {
      clearMmlInstrumentTabSource();
      return;
    }
    try {
      openMidiConvertDialog(importData, { passive: true });
    } catch (_) {
      clearMmlInstrumentTabSource();
    }
  }

  window.addEventListener("mobibard:source-baseline", event => {
    const detail = event?.detail || {};
    if (detail.newSource !== true || detail.fromMidiConvert === true) return;
    if (!MML_INSTRUMENT_TAB_SOURCE_TYPES.has(String(detail.sourceType || ""))) return;
    window.setTimeout(() => prepareMidiImportFromMml(detail), 0);
  });

  // 처음 나오는 샘플 멜로디도 바로 악기 탭에서 시험해 볼 수 있게, 시작 직후 소스가 없으면 현재 MML로 만든다.
  window.setTimeout(() => {
    if (pendingMidiImport || midiConvertBusy) return;
    const text = String($("mainMml")?.value || "").trim();
    if (!text) return;
    prepareMidiImportFromMml({ mml: text, name: "", sourceType: "mml", sourceLabel: "MML" });
  }, 1500);

  // passive: MML 계열 소스에서 만든 가상 MIDI. 탭을 옮기거나 불러오자마자 변환하지 않고 악기 탭만 켜 둔다.
  function openMidiConvertDialog(importData, { passive = false } = {}) {
    pendingMidiImport = importData;
    window.MobibardSetMidiFeatures?.(importData?.overview?.features);
    midiArrangeAutoPick = null;
    pendingMidiStartsNewSource = !passive;
    midiLastAppliedSignature = "";
    midiConvertQueued = false;
    midiConvertQueuedReason = "";
    clearTimeout(midiConvertRequestTimer);
    midiConvertRequestTimer = 0;
    const sourceLabel = getMidiImportSourceLabel(importData);
    const overview = importData.overview;
    const groups = overview.instrumentGroups || overview.channels || [];
    if (!groups.length) {
      pendingMidiImport = null;
      setPlayerUiOriginalMidiImport(null);
      throw new Error(i18nText("midi.group_not_found", [sourceLabel]));
    }

    setPlayerUiOriginalMidiImport(passive ? null : importData);
    pendingMidiSettings = createDefaultMidiSettings(groups);
    // 판단 기준 기본값: 평소엔 모두 악기, 오디오를 MIDI로 전사한 경우(악기 표시가 자주 틀림)만 모두 문맥.
    if (importData.sourceType === "audio-ai") {
      pendingMidiSettings.arrange.mainMode = "context";
      pendingMidiSettings.arrange.rowModes = pendingMidiSettings.arrange.rowModes.map(() => "context");
    }
    midiAppliedSettingsSnapshot = null;
    midiInstrumentSectionOpenState.clear();
    // A newly loaded file starts a fresh playerUi. Do not resurrect the previous
    // instrument/channel assignment cache for the same file; use the automatic
    // initial assignment and let session restore handle intentional recovery.
    applyInitialMidiGroupAssignment(pendingMidiSettings);
    midiAppliedSettingsSnapshot = cloneMidiPendingSettings(pendingMidiSettings);

    if (midiConvertTitle) midiConvertTitle.textContent = i18nText("cfg.conv_cfg", [sourceLabel]);
    updateMidiConvertSummary();
    updateMidiQuantizeToggle();
    setMidiConvertBusy(false);
    renderMidiRoleList();
    renderActiveMidiInstrumentList();
    updateMidiRoleControls();

    if (midiConvertDialog?.showModal) {
      if (passive) midiConvertDialog.dataset.keepTab = "1";
      midiConvertDialog.showModal();
      scheduleMidiInstrumentListHeightSync();
      // Source PlayerUi에서는 최초 채널 배정을 바로 적용해 불러오자마자 재생/편집할 수 있게 한다.
      if (!passive) window.setTimeout(() => requestMidiConvert({ force: true }), 0);
    } else {
      // 오래된 브라우저에서는 기본값으로 바로 변환한다.
      applyMidiConvertDialog();
    }
  }

  let sourceFingerprintCrcTable = null;

  function buildSourceFileFingerprint(sourceType, bytes) {
    let data;
    if (bytes instanceof Uint8Array) {
      data = bytes;
    } else if (ArrayBuffer.isView(bytes)) {
      data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } else if (bytes instanceof ArrayBuffer) {
      data = new Uint8Array(bytes);
    } else {
      data = new Uint8Array(0);
    }
    if (!sourceFingerprintCrcTable) {
      sourceFingerprintCrcTable = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let value = i;
        for (let bit = 0; bit < 8; bit++) {
          value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1);
        }
        sourceFingerprintCrcTable[i] = value >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < data.length; i++) {
      crc = sourceFingerprintCrcTable[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
    }
    const checksum = ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, "0");
    return `${String(sourceType || "midi").toLowerCase()}:${data.byteLength}:${checksum}`;
  }

  function getMidiImportCacheFingerprint(importData) {
    const saved = String(importData?.cacheFingerprint || "").trim();
    if (saved) return saved;
    return buildSourceFileFingerprint(importData?.sourceType || "midi", importData?.bytes);
  }

  function midiGroupCacheSignature(group) {
    return [
      Number.isInteger(group?.bankMsb) ? group.bankMsb : 0,
      Number.isInteger(group?.bankLsb) ? group.bankLsb : 0,
      Number.isInteger(group?.program) ? group.program : 0,
      Number.isInteger(group?.drumMidi) ? group.drumMidi : "-",
      Number(group?.noteCount) || 0,
      Array.isArray(group?.sourceGroupIds) ? group.sourceGroupIds.length : 0,
      group?.isBeat ? 1 : 0
    ].join(":");
  }

  function serializeMidiConvertSettings(importData, settings) {
    const groups = Array.isArray(settings?.groups) ? settings.groups : [];
    const indexById = new Map(groups.map((group, index) => [String(group.id), index]));
    return {
      version: MIDI_CONVERT_CACHE_VERSION,
      fingerprint: getMidiImportCacheFingerprint(importData),
      sourceType: String(importData?.sourceType || "midi"),
      sourceName: String(importData?.name || ""),
      savedAt: Date.now(),
      groupSignatures: groups.map(midiGroupCacheSignature),
      arrange: normalizeArrangeSettings(settings?.arrange),
      arrangeB: arrangeBOf(settings),
      includedGroupIndexes: Array.from(settings?.includedGroups || []).map(id => indexById.get(String(id))).filter(index => Number.isInteger(index)),
      quantizeDivision: Number(settings?.quantizeDivision) === 32 ? 32 : 64,
      channelQuantize: normalizeChannelQuantizeList(settings?.channelQuantize),
      channelSlur: normalizeChannelSlurList(settings?.channelSlur),
      channels: Array.from({ length: PART_SLOT_MAX }, (_, index) => {
        const channel = settings?.channels?.[index] || {};
        const selectedGroupIndexes = Array.from(channel.selectedInstrumentGroups || [])
          .map(id => indexById.get(String(id)))
          .filter(groupIndex => Number.isInteger(groupIndex));
        return {
          role: ["auto", "high", "low"].includes(channel.role) ? channel.role : "auto",
          overlapMergeMode: normalizeOverlapMergeMode(channel.overlapMergeMode ?? channel.overlapMerge),
          selectedGroupIndexes
        };
      }),
      sectionOpenState: Object.fromEntries(
        MIDI_INSTRUMENT_CATEGORY_ORDER
          .filter(category => midiInstrumentSectionOpenState.has(category))
          .map(category => [category, midiInstrumentSectionOpenState.get(category) !== false])
      )
    };
  }

  function saveLastMidiConvertSettings(importData, settings) {
    if (!importData || !settings) return;
    writeLocalJsonPref(MIDI_CONVERT_CACHE_PREF, serializeMidiConvertSettings(importData, settings));
  }

  function createDefaultMidiSettings(groups) {
    const allGroups = Array.isArray(groups) ? groups : [];
    const channelSettings = Array.from({ length: PART_SLOT_MAX }, (_, i) => {
      const role = "auto";
      const overlapMergeMode = "auto";
      return {
        role,
        overlapMerge: overlapMergeMode !== "none",
        overlapMergeMode,
        selectedInstrumentGroups: new Set()
      };
    });
    return {
      groups: allGroups,
      quantizeDivision: 64,
      channelQuantize: normalizeChannelQuantizeList(null),
      channelSlur: normalizeChannelSlurList(null),
      channelSlurWindow: normalizeChannelSlurWindowList(null),
      partCount: 0,
      channels: channelSettings,
      includedGroups: new Set(),
      arrange: defaultArrangeSettings(),
      arrangeB: defaultArrangeSettingsB()
    };
  }

  function cloneMidiPendingSettings(settings) {
    if (!settings) return null;
    const groups = Array.isArray(settings.groups) ? settings.groups : [];
    // 정리에 넣을 악기는 기본으로 전부 선택한다(예전 세션처럼 값이 없을 때도 전부).
    const includedGroups = settings.includedGroups
      ? new Set(Array.from(settings.includedGroups).map(String))
      : new Set(groups.map(group => String(group.id)));
    return {
      groups,
      quantizeDivision: Number(settings.quantizeDivision) === 32 ? 32 : 64,
      channelQuantize: normalizeChannelQuantizeList(settings.channelQuantize),
      channelSlur: normalizeChannelSlurList(settings.channelSlur),
      channelSlurWindow: normalizeChannelSlurWindowList(settings.channelSlurWindow),
      partCount: Math.max(0, Number(settings.partCount) || 0),
      includedGroups,
      arrange: normalizeArrangeSettings(settings.arrange),
      arrangeB: arrangeBOf(settings),
      channels: Array.from({ length: PART_SLOT_MAX }, (_, index) => {
        const source = settings.channels?.[index] || {};
        const overlapMergeMode = normalizeOverlapMergeMode(source.overlapMergeMode ?? source.overlapMerge);
        return {
          role: ["auto", "high", "low"].includes(source.role) ? source.role : "auto",
          overlapMerge: overlapMergeMode !== "none",
          overlapMergeMode,
          selectedInstrumentGroups: new Set(Array.from(source.selectedInstrumentGroups || []))
        };
      })
    };
  }

  function cloneMidiImportData(importData) {
    if (!importData) return null;
    const bytes = importData.bytes instanceof Uint8Array
      ? new Uint8Array(importData.bytes)
      : (ArrayBuffer.isView(importData.bytes)
        ? new Uint8Array(importData.bytes.buffer.slice(importData.bytes.byteOffset, importData.bytes.byteOffset + importData.bytes.byteLength))
        : (importData.bytes instanceof ArrayBuffer ? new Uint8Array(importData.bytes.slice(0)) : importData.bytes));
    return { ...importData, bytes };
  }

  function restoreMidiPlayerUiSnapshot(snapshot) {
    if (!snapshot?.pendingMidiImport || !snapshot?.pendingMidiSettings) return false;
    pendingMidiImport = cloneMidiImportData(snapshot.pendingMidiImport);
    pendingMidiSettings = cloneMidiPendingSettings(snapshot.pendingMidiSettings);
    pendingMidiStartsNewSource = false;
    // 연주 효과(벤드 · 리버브 · 코러스) 기록을 효과 메뉴에 다시 알린다. 처음 열 때만 알려서, 복원하면 기록이 없는 것처럼 꺼져 있었다.
    // 저장된 세션에 기록이 없으면(예전 세션) 파일에서 다시 읽는다.
    let restoredFeatures = pendingMidiImport?.overview?.features || null;
    if (!restoredFeatures && pendingMidiImport?.bytes && window.MabiMidi?.analyzeMidi) {
      try { restoredFeatures = window.MabiMidi.analyzeMidi(pendingMidiImport.bytes, pendingMidiImport.name || "MIDI")?.features || null; } catch (_) {}
    }
    window.MobibardSetMidiFeatures?.(restoredFeatures);
    midiAppliedSettingsSnapshot = cloneMidiPendingSettings(snapshot.appliedSettings || snapshot.pendingMidiSettings);
    midiLastAppliedSignature = String(snapshot.lastAppliedSignature || "");
    midiInstrumentSectionOpenState.clear();
    const restoredSectionState = snapshot.sectionOpenState;
    if (restoredSectionState && typeof restoredSectionState === "object" && !Array.isArray(restoredSectionState)) {
      for (const category of MIDI_INSTRUMENT_CATEGORY_ORDER) {
        if (typeof restoredSectionState[category] === "boolean") {
          midiInstrumentSectionOpenState.set(category, restoredSectionState[category]);
        }
      }
    }
    midiConvertQueued = false;
    midiConvertQueuedReason = "";
    clearTimeout(midiConvertRequestTimer);
    midiConvertRequestTimer = 0;
    setPlayerUiOriginalMidiImport(pendingMidiImport);
    const sourceLabel = getMidiImportSourceLabel(pendingMidiImport);
    if (midiConvertTitle) midiConvertTitle.textContent = i18nText("cfg.conv_cfg", [sourceLabel]);
    updateMidiConvertSummary();
    updateMidiQuantizeToggle();
    setMidiConvertBusy(false);
    renderMidiRoleList();
    renderActiveMidiInstrumentList();
    updateMidiRoleControls();
    midiConvertDialog?.showModal?.();
    scheduleMidiInstrumentListHeightSync();
    return true;
  }

  function applyInitialMidiGroupAssignment(settings) {
    // 처음에는 악기 파트를 정리에 넣는다. 드럼 파트는 나머지 주자 악기로 드럼을 골랐을 때만 쓰인다.
    // 곡 전체 시간의 1/30도 안 되게 음이 있는 파트는 체크를 끈 채로 둔다(Simple과 같은 규칙, 남는 악기가 없으면 전부 넣음).
    if (!settings?.groups?.length) return;
    let sparse = [];
    try { sparse = pendingMidiImport?.bytes ? (window.MabiMidi?.sparseInstrumentGroupIds?.(pendingMidiImport.bytes) || []) : []; } catch (_) { sparse = []; }
    const skip = new Set(sparse.map(String));
    const ids = settings.groups.map(group => String(group.id));
    const kept = ids.filter(id => !skip.has(id));
    settings.includedGroups = new Set(kept.length ? kept : ids);
  }

  function updateMidiQuantizeToggle() {
    const available = Boolean(pendingMidiSettings);
    const division = Number(pendingMidiSettings?.quantizeDivision) === 32 ? 32 : 64;
    const channels = normalizeChannelQuantizeList(pendingMidiSettings?.channelQuantize);
    try {
      window.dispatchEvent(new CustomEvent("mobibard:midi-quantize-state", {
        detail: { available, division, channels, slur: normalizeChannelSlurList(pendingMidiSettings?.channelSlur) }
      }));
    } catch (_) {}
  }

  function refreshMidiConvertLocale() {
    if (!pendingMidiImport || !pendingMidiSettings) return;
    const sourceLabel = getMidiImportSourceLabel(pendingMidiImport);
    if (midiConvertTitle) midiConvertTitle.textContent = i18nText("cfg.conv_cfg", [sourceLabel]);
    updateMidiConvertSummary();
    updateMidiQuantizeToggle();
    renderMidiRoleList();
    renderActiveMidiInstrumentList();
    updateMidiRoleControls();
  }


  // ---- 악기 탭: MML 채널 정리 엔진 설정 -------------------------------------------------------
  // 사용할 채널 수(또는 메뉴얼), 메인 주자 채널 수, 메인 주자 악기·판단 기준,
  // 나머지 주자 악기(1채널씩, 드럼 심벌/드럼 북 포함)·판단 기준 + 정리에 넣을 악기 그룹.
  // 판단 기준은 주자마다: part = 악기(그 악기 파트를 그대로), blend = 균형(파트 + 쉬는 곳 잇기), context = 문맥(역할로 나눔)
  const ARRANGE_MODES = [["part", "record"], ["blend", "balance"], ["context", "context"]];
  const ARRANGE_MODE_IDS = ARRANGE_MODES.map(([value]) => value);
  const ARRANGE_MELODIC_IDS = ["piano", "harp", "lute", "folkGuitar", "mandolin", "violin", "flute", "chalumeau", "harmonica", "catHarmonica", "xylophone", "musicBox", "gramophone"];
  const ARRANGE_DRUM_IDS = ["cymbal", "bigdrum"];
  const ARRANGE_DENSITY_OPTIONS = ["max", "mid", "low"];
  // 편곡 엔진 악기 id → 기본 SoundFont(MobiBard 14 프리셋) 악기 id
  const ARRANGE_TO_SOUNDFONT_ID = { folkGuitar: "guitar", catHarmonica: "vocal", cymbal: "metal", bigdrum: "drum" };

  function defaultArrangeSettings() {
    return { manual: false, total: 6, mainCount: 3, mainInst: "auto", mainMode: "part", rows: ["auto", "auto", "auto", "auto", "auto"], rowModes: ["part", "part", "part", "part", "part"], cymbalDensity: "max", drumDensity: "max" };
  }

  // 병렬 악보 B의 기본값: 판단 기준을 문맥으로 둔다(악기 기준이면 악보 A가 파트를 먼저 가져가 B가 비기 쉽다).
  function defaultArrangeSettingsB() {
    return Object.assign(defaultArrangeSettings(), { mainMode: "context", rowModes: ["context", "context", "context", "context", "context"] });
  }
  function arrangeBOf(settings) {
    return normalizeArrangeSettings(settings?.arrangeB || defaultArrangeSettingsB());
  }

  function normalizeArrangeSettings(raw) {
    const base = defaultArrangeSettings();
    const source = raw && typeof raw === "object" ? raw : {};
    const mode = (value, fallback) => ARRANGE_MODE_IDS.includes(value) ? value : fallback;
    const mainMode = mode(source.mainMode, base.mainMode);
    const rowModes = Array.from({ length: 5 }, (_, index) => mode(source.rowModes?.[index], base.rowModes[index]));
    const total = clampInt(Number(source.total) || base.total, 1, 6);
    const mainCount = clampInt(Number(source.mainCount) || base.mainCount, 1, source.manual === true ? 3 : Math.min(3, total));
    const mainInst = ARRANGE_MELODIC_IDS.includes(source.mainInst) ? source.mainInst : "auto";
    const rows = Array.from({ length: 5 }, (_, index) => {
      const id = String(source.rows?.[index] || "auto");
      return ARRANGE_MELODIC_IDS.includes(id) || ARRANGE_DRUM_IDS.includes(id) ? id : "auto";
    });
    // 드럼 심벌·드럼 북은 각각 한 채널만 쓸 수 있다. 실제로 쓰는 나머지 주자 칸 안에서 두 번째부터는 자동으로 돌린다.
    // rows[k]는 채널 k+1(화음 k)의 설정이라, 채널 수·메인 주자 수를 바꿔도 칸의 설정이 밀리지 않는다.
    const seenDrums = new Set();
    for (let index = mainCount - 1; index < total - 1; index++) {
      if (!ARRANGE_DRUM_IDS.includes(rows[index])) continue;
      if (!seenDrums.has(rows[index])) seenDrums.add(rows[index]);
      else rows[index] = "auto";
    }
    const density = value => ARRANGE_DENSITY_OPTIONS.includes(value) ? value : "max";
    return { manual: source.manual === true, total, mainCount, mainInst, mainMode, rows, rowModes, cymbalDensity: density(source.cymbalDensity), drumDensity: density(source.drumDensity) };
  }

  // 사용할 채널 수의 "메뉴얼": 정리 엔진 대신 예전처럼 채널마다 노트 배치·노트 길이 보호를 정하고 악기 파트를 채널에 직접 배정한다.
  function isMidiManualMode(settings = pendingMidiSettings) {
    return Boolean(settings && normalizeArrangeSettings(settings.arrange).manual);
  }

  // 메뉴얼로 처음 바꿨는데 어떤 채널에도 악기가 없으면, 예전 기본값처럼 첫 분류의 악기를 멜로디·화음1·화음2에 넣는다.
  function applyInitialManualGroupAssignment(settings) {
    if (!settings?.groups?.length || !Array.isArray(settings.channels)) return;
    if (settings.channels.some(channel => channel?.selectedInstrumentGroups?.size)) return;
    const sortedGroups = sortMidiInstrumentGroups(settings.groups);
    const firstGroup = sortedGroups.find(group => getMidiInstrumentCategory(group) !== "drums") || sortedGroups[0];
    if (!firstGroup) return;
    const firstCategory = getMidiInstrumentCategory(firstGroup);
    const firstCategoryGroupIds = sortedGroups
      .filter(group => getMidiInstrumentCategory(group) === firstCategory)
      .map(group => group.id);
    for (const channelIndex of [0, 1, 2]) {
      const selected = settings.channels[channelIndex]?.selectedInstrumentGroups;
      if (!selected) continue;
      for (const groupId of firstCategoryGroupIds) selected.add(groupId);
    }
  }

  function arrangeActiveRows(arrange) {
    return arrange.rows.slice(Math.max(0, arrange.mainCount - 1), Math.max(0, arrange.total - 1));
  }

  function arrangeActiveRowModes(arrange) {
    return arrange.rowModes.slice(Math.max(0, arrange.mainCount - 1), Math.max(0, arrange.total - 1));
  }

  // 주자별 판단 기준 버튼(악기·균형·문맥). 버튼 위에 올리면 설명이 뜬다.
  function renderArrangeModeSegmented(current, onPick, ariaLabel) {
    return renderArrangeSegmented(
      ARRANGE_MODE_IDS, current,
      value => i18nText(`arrange.trust_${(ARRANGE_MODES.find(([v]) => v === value) || [])[1]}`),
      onPick,
      { ariaLabel, titleOf: value => i18nText(`arrange.trust_desc_${(ARRANGE_MODES.find(([v]) => v === value) || [])[1]}`), extraClass: "wb15-arr-mode" }
    );
  }

  // "자동" 옆 괄호의 악기 이름: 지금 악기 구성(확정 전 변경 포함)으로 적용하면 "자동"이 고르게 될 악기를 보여 준다.
  //  - 자동인 칸: 지금 구성 그대로의 결과
  //  - 악기를 직접 고른 칸: 그 칸만 자동으로 바꿨을 때의 결과(드롭박스에서 자동을 고르면 될 악기)
  // 구성이 바뀌면 잠시 뒤 편곡 엔진을 돌려 다시 계산하고, 선택 상자 글자만 바꾼다. 새 MIDI를 열면 비운다.
  let midiArrangeAutoPick = null;   // { sig, ids, alt: { [채널]: 악기 id } }
  let midiArrangeAutoPickTimer = 0;
  function arrangeAutoPickSignature() {
    return pendingMidiImport && pendingMidiSettings ? getMidiChannelSettingsSignature(pendingMidiSettings) : "";
  }
  function arrangeAutoPickLabel(channelIndex, current = "auto") {
    const sig = arrangeAutoPickSignature();
    if (!sig) return "";
    if (midiArrangeAutoPick?.sig !== sig) { scheduleArrangeAutoPick(); return ""; }
    const id = current === "auto" ? midiArrangeAutoPick.ids?.[channelIndex] : midiArrangeAutoPick.alt?.[channelIndex];
    if (!id) return "";
    const label = arrangeInstLabel(id);
    return label && !label.startsWith("arrange.") ? label : "";
  }
  function runArrangeAutoPick(patch) {
    try {
      const options = collectMidiConvertOptions();
      if (options?.manual || typeof window.MabiMidi?.arrangeMidiToMml !== "function") return null;
      patch?.(options);
      return window.MabiMidi.arrangeMidiToMml(pendingMidiImport.bytes, pendingMidiImport.name, options).instIds?.slice(0, PART_SLOT_MAX) || null;
    } catch (_) { return null; }
  }
  // 직접 고른 칸들: 하나씩 "그 칸만 자동"으로 바꿔 계산한다(구성이 다시 바뀌면 멈춘다).
  function queueArrangeAltPicks(sig) {
    const arrange = normalizeArrangeSettings(pendingMidiSettings?.arrange);
    if (arrange.manual || isParallelScore()) return;
    const jobs = [];
    if (arrange.mainInst !== "auto") jobs.push({ channel: 0, patch: options => { options.mainInst = "auto"; } });
    arrangeActiveRows(arrange).forEach((id, index) => {
      if (id !== "auto") jobs.push({ channel: arrange.mainCount + index, patch: options => { if (Array.isArray(options.rows)) options.rows[index] = "auto"; } });
    });
    const step = () => {
      const job = jobs.shift();
      if (!job || midiArrangeAutoPick?.sig !== sig || arrangeAutoPickSignature() !== sig) return;
      const ids = runArrangeAutoPick(job.patch);
      if (midiArrangeAutoPick?.sig !== sig) return;
      if (ids?.[job.channel]) midiArrangeAutoPick.alt[job.channel] = ids[job.channel];
      refreshArrangeAutoPickLabels();
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
  }
  function scheduleArrangeAutoPick() {
    clearTimeout(midiArrangeAutoPickTimer);
    midiArrangeAutoPickTimer = setTimeout(() => {
      const sig = arrangeAutoPickSignature();
      if (!sig || midiArrangeAutoPick?.sig === sig) return;
      midiArrangeAutoPick = { sig, ids: runArrangeAutoPick(null), alt: {} };
      refreshArrangeAutoPickLabels();
      queueArrangeAltPicks(sig);
    }, 180);
  }
  function refreshArrangeAutoPickLabels() {
    document.querySelectorAll(".wb15-arr-select[data-auto-channel]").forEach(select => {
      const option = [...select.options].find(item => item.value === "auto");
      if (!option) return;
      const pick = arrangeAutoPickLabel(Number(select.dataset.autoChannel), select.value);
      option.textContent = pick ? `${arrangeInstLabel("auto")} (${pick})` : arrangeInstLabel("auto");
    });
  }

  function arrangeInstLabel(id) {
    return id === "auto" ? i18nText("arrange.auto") : i18nText(`arrange.inst_${id}`);
  }

  function getMidiIncludedGroupIds(settings = pendingMidiSettings) {
    if (!settings) return [];
    const allowed = new Set((settings.groups || []).map(group => String(group.id)));
    return Array.from(settings.includedGroups || []).map(String).filter(id => allowed.has(id));
  }

  function renderArrangeSegmented(values, current, labelOf, onPick, options = {}) {
    const group = document.createElement("div");
    group.className = `wb4-segmented wb15-arr-segmented${options.extraClass ? ` ${options.extraClass}` : ""}`;
    group.setAttribute("role", "group");
    if (options.ariaLabel) group.setAttribute("aria-label", options.ariaLabel);
    for (const value of values) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `wb4-segment wb15-arr-option${value === current ? " active" : ""}`;
      button.textContent = labelOf(value);
      button.setAttribute("aria-pressed", value === current ? "true" : "false");
      if (options.titleOf) button.title = options.titleOf(value);
      if (options.isDisabled?.(value)) button.disabled = true;
      button.addEventListener("click", () => onPick(value));
      group.appendChild(button);
    }
    return group;
  }

  function renderArrangeSelect(values, current, onPick, ariaLabel, isDisabled = null, autoChannel = null) {
    const select = document.createElement("select");
    select.className = "wb15-arr-select";
    select.setAttribute("aria-label", ariaLabel);
    const autoPick = autoChannel == null ? "" : arrangeAutoPickLabel(autoChannel, current);
    if (autoChannel != null) select.dataset.autoChannel = String(autoChannel);
    for (const value of values) {
      const text = value === "auto" && autoPick ? `${arrangeInstLabel(value)} (${autoPick})` : arrangeInstLabel(value);
      const option = new Option(text, value, false, value === current);
      if (isDisabled?.(value)) option.disabled = true;
      select.appendChild(option);
    }
    select.value = current;
    select.addEventListener("change", () => onPick(select.value));
    return select;
  }

  function arrangeField(labelKey, control, descText = "") {
    const field = document.createElement("div");
    field.className = "wb15-arr-field";
    const label = document.createElement("strong");
    label.className = "wb15-arr-label";
    label.textContent = i18nText(labelKey);
    const body = document.createElement("div");
    body.className = "wb15-arr-body";
    body.appendChild(control);
    if (descText) {
      const desc = document.createElement("p");
      desc.className = "wb15-arr-desc";
      desc.textContent = descText;
      body.appendChild(desc);
    }
    field.append(label, body);
    return field;
  }

  function updateArrangeSetting(mutator) {
    updateArrangeSettingFor("arrange", mutator);
  }

  function isParallelScore() {
    return Boolean(window.MobibardPartSlots?.parallel);
  }

  function updateArrangeSettingFor(key, mutator) {
    if (!pendingMidiSettings) return;
    const next = key === "arrangeB" ? arrangeBOf(pendingMidiSettings) : normalizeArrangeSettings(pendingMidiSettings[key]);
    mutator(next);
    pendingMidiSettings[key] = normalizeArrangeSettings(next);
    renderMidiRoleList();
    updateMidiRoleControls();
    scheduleMidiConvertRequest();
  }

  // 소리 › 악기 맨 위: 드럼 변환 버튼과 연주 효과 줄은 MIDI를 연 상태에서만 보인다.
  // (배치 방식 자동 정리 · 메뉴얼은 "사용할 채널 수" 맨 오른쪽의 메뉴얼로 고른다.)
  function syncMidiManualToggle() {
    const available = Boolean(pendingMidiImport && pendingMidiSettings);
    document.querySelectorAll(".wb19-instrument-drum-row .wb19-drum-style-cell").forEach(styleCell => { styleCell.hidden = !available; });
    const effectsRow = document.querySelector(".wb19-effects-row");
    if (effectsRow) effectsRow.hidden = !available;
  }

  function renderMidiRoleList() {
    syncMidiManualToggle();
    if (!midiRoleList || !pendingMidiSettings) return;
    midiRoleList.replaceChildren();
    midiRoleList.classList.add("wb15-arr-options");
    if (!isParallelScore()) {
      renderArrangeBlock("arrange", 0);
      return;
    }
    // 병렬 악보: 악보 A(채널 1~6) · 악보 B(채널 7~12)를 따로 정한다. 메뉴얼은 쓰지 않는다.
    for (const [key, offset, titleKey] of [["arrange", 0, "arrange.score_a"], ["arrangeB", 6, "arrange.score_b"]]) {
      const heading = document.createElement("div");
      heading.className = "wb15-arr-score-heading";
      heading.textContent = i18nText(titleKey);
      midiRoleList.appendChild(heading);
      renderArrangeBlock(key, offset);
    }
  }

  function renderArrangeBlock(key, offset) {
    const parallel = isParallelScore();
    const arrange = pendingMidiSettings[key] = key === "arrangeB" ? arrangeBOf(pendingMidiSettings) : normalizeArrangeSettings(pendingMidiSettings[key]);
    const updateArrangeSetting = mutator => updateArrangeSettingFor(key, mutator);
    // 병렬 악보 + 메뉴얼: 메뉴얼은 악보 A의 "사용할 채널 수"에서 고르고 12채널 전체에 적용된다.
    // 악보 B는 채널 수 줄 없이 메인 주자 채널 수와 채널 7~12의 메뉴얼 줄만 보여 준다.
    const manualB = parallel && key === "arrangeB" && normalizeArrangeSettings(pendingMidiSettings.arrange).manual;
    if (manualB) {
      midiRoleList.appendChild(arrangeField("arrange.main_count", renderArrangeSegmented(
        [1, 2, 3], arrange.mainCount, String,
        value => { updateArrangeSetting(next => { next.mainCount = value; }); renderMidiRoleList(); },
        { ariaLabel: i18nText("arrange.main_count") }
      ), i18nText("arrange.main_count_desc_manual")));
      renderManualMidiRoleRows(offset, arrange.mainCount);
      scheduleMidiInstrumentListHeightSync();
      return;
    }

    // 사용할 채널 수: 맨 뒤가 "메뉴얼"(정리 엔진 대신 채널마다 직접 배정). 병렬 악보에서는 악보 A 줄에만 있고 12채널 전체에 적용된다.
    const withManual = key === "arrange";
    midiRoleList.appendChild(arrangeField("arrange.total", renderArrangeSegmented(
      withManual ? [1, 2, 3, 4, 5, 6, "manual"] : [1, 2, 3, 4, 5, 6], arrange.manual ? "manual" : arrange.total,
      value => value === "manual" ? i18nText("arrange.trust_manual") : String(value),
      value => {
        const toManual = value === "manual";
        if (toManual && arrange.manual) return;
        if (toManual) applyInitialManualGroupAssignment(pendingMidiSettings);
        updateArrangeSetting(next => {
          next.manual = toManual;
          if (!toManual) {
            next.total = value;
            next.mainCount = Math.min(next.mainCount, value, 3);
          }
        });
        renderMidiRoleList();
        renderActiveMidiInstrumentList();
      },
      { ariaLabel: i18nText("arrange.total"), titleOf: value => value === "manual" ? i18nText("arrange.trust_desc_manual") : "" }
    ), arrange.manual ? i18nText("arrange.trust_desc_manual") : ""));

    // 메인 주자 채널 수(메뉴얼에서도 쓴다: 추천 선택의 기준)
    midiRoleList.appendChild(arrangeField("arrange.main_count", renderArrangeSegmented(
      [1, 2, 3], arrange.mainCount, String,
      value => updateArrangeSetting(next => { next.mainCount = value; }),
      { ariaLabel: i18nText("arrange.main_count"), isDisabled: value => !arrange.manual && value > arrange.total }
    ), i18nText(arrange.manual ? "arrange.main_count_desc_manual" : "arrange.main_count_desc")));

    if (arrange.manual) {
      renderManualMidiRoleRows(offset, arrange.mainCount);
      scheduleMidiInstrumentListHeightSync();
      return;
    }

    // 주자 악기: 부분 제목 + 한 줄 설명, 그 아래로 채널 이름 · 판단 기준 · 악기 순서의 줄
    const section = (titleKey, descKey) => {
      const box = document.createElement("div");
      box.className = "wb15-arr-section";
      const head = document.createElement("div");
      head.className = "wb15-arr-section-title";
      head.append(
        Object.assign(document.createElement("strong"), { textContent: i18nText(titleKey) }),
        Object.assign(document.createElement("span"), { textContent: i18nText(descKey) })
      );
      const rowsBox = document.createElement("div");
      rowsBox.className = "wb15-arr-rows";
      box.append(head, rowsBox);
      midiRoleList.appendChild(box);
      return rowsBox;
    };
    const makeRow = (channelIndex, label) => {
      const row = document.createElement("div");
      row.className = `wb15-arr-row part-${channelIndex}`;
      row.style.setProperty("--wb15-channel-color", `var(--part${channelIndex})`);
      row.appendChild(Object.assign(document.createElement("span"), { className: "wb15-arr-row-name", textContent: label }));
      return row;
    };

    const mainRows = section("arrange.main_inst", "arrange.main_desc");
    const mainLabel = arrange.mainCount === 1 ? PART_LABELS[offset] : `${PART_LABELS[offset]}~${PART_LABELS[offset + arrange.mainCount - 1]}`;
    const mainRow = makeRow(offset, mainLabel);
    if (arrange.mainCount > 1) {
      // "멜로디~화음2": 뒤 채널 이름은 그 채널 색으로 보인다.
      const lastChannel = offset + arrange.mainCount - 1;
      const last = Object.assign(document.createElement("span"), { textContent: PART_LABELS[lastChannel] });
      last.style.color = `var(--part${lastChannel})`;
      mainRow.querySelector(".wb15-arr-row-name").replaceChildren(PART_LABELS[offset], Object.assign(document.createElement("span"), { className: "wb15-arr-row-range", textContent: "~" }), last);
    }
    mainRow.append(
      renderArrangeModeSegmented(arrange.mainMode, value => updateArrangeSetting(next => { next.mainMode = value; }), `${i18nText("arrange.mode")} · ${i18nText("arrange.main_inst")}`),
      renderArrangeSelect(
        ["auto", ...ARRANGE_MELODIC_IDS], arrange.mainInst,
        value => updateArrangeSetting(next => { next.mainInst = value; }),
        i18nText("arrange.main_inst"),
        null,
        offset
      )
    );
    mainRows.appendChild(mainRow);

    const rows = arrangeActiveRows(arrange);
    const rowsHost = section("arrange.rest_inst", "arrange.rest_desc");
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "wb15-arr-desc";
      empty.textContent = i18nText("arrange.rest_none");
      rowsHost.appendChild(empty);
    }
    rows.forEach((id, index) => {
      const channelIndex = offset + arrange.mainCount + index;
      const label = PART_LABELS[channelIndex] || i18nText("ui.numbered", [channelIndex + 1]);
      const row = makeRow(channelIndex, label);
      const usedElsewhere = value => ARRANGE_DRUM_IDS.includes(value) && rows.some((other, otherIndex) => otherIndex !== index && other === value);
      // 북·심벌은 판단 기준 자리에 밀도(최대·중간·느슨)를 둔다
      if (ARRANGE_DRUM_IDS.includes(id)) {
        const densityKey = id === "cymbal" ? "cymbalDensity" : "drumDensity";
        row.appendChild(renderArrangeSegmented(
          ARRANGE_DENSITY_OPTIONS, arrange[densityKey], value => i18nText(`arrange.density_${value}`),
          value => updateArrangeSetting(next => { next[densityKey] = value; }),
          { ariaLabel: i18nText("arrange.density"), extraClass: "wb15-arr-mode" }
        ));
      } else {
        row.appendChild(renderArrangeModeSegmented(
          arrangeActiveRowModes(arrange)[index],
          value => updateArrangeSetting(next => { next.rowModes[arrange.mainCount - 1 + index] = value; }),
          `${i18nText("arrange.mode")} · ${label}`
        ));
      }
      row.appendChild(renderArrangeSelect(
        ["auto", ...ARRANGE_MELODIC_IDS, ...ARRANGE_DRUM_IDS], id,
        value => updateArrangeSetting(next => { next.rows[arrange.mainCount - 1 + index] = value; }),
        `${i18nText("arrange.rest_inst")} · ${label}`,
        usedElsewhere,
        channelIndex
      ));
      rowsHost.appendChild(row);
    });
    scheduleMidiInstrumentListHeightSync();
  }


  // ---- 메뉴얼 모드(이전 악기 선택): 채널별 노트 배치·노트 길이 보호 + 악기 파트의 채널 배정 -------------------
  function renderManualMidiRoleRows(offset = 0, mainCount = null) {
    // 메뉴얼도 자동과 같은 틀: "메인 주자 악기"·"나머지 주자 악기" 부분 아래로 채널 이름 · 노트 배치 · 노트 길이 보호
    // offset: 병렬 악보 B는 채널 7~12(6부터)를 그린다.
    const arrange = normalizeArrangeSettings(pendingMidiSettings.arrange);
    const mainChannels = clampInt(Number(mainCount ?? arrange.mainCount) || 3, 1, 3);
    const roleOptions = ["auto", "high", "low"];
    const roleLabel = value => i18nText(value === "auto" ? "ui.auto" : value === "high" ? "ui.high" : "ui.low");
    const section = (titleKey, channels) => {
      const box = document.createElement("div");
      box.className = "wb15-arr-section wb15-manual-section";
      const head = document.createElement("div");
      head.className = "wb15-arr-section-title wb15-manual-title";
      head.append(
        Object.assign(document.createElement("strong"), { textContent: i18nText(titleKey) }),
        Object.assign(document.createElement("span"), { textContent: i18nText("midi.instrument_note_placement") }),
        Object.assign(document.createElement("span"), { textContent: i18nText("midi.instrument_note_overlap") })
      );
      const rowsBox = document.createElement("div");
      rowsBox.className = "wb15-arr-rows";
      box.append(head, rowsBox);
      for (const i of channels) {
        const setting = pendingMidiSettings.channels[i];
        const mergeMode = normalizeOverlapMergeMode(setting.overlapMergeMode ?? setting.overlapMerge);
        setting.overlapMergeMode = mergeMode;
        setting.overlapMerge = mergeMode !== "none";
        const row = document.createElement("div");
        row.className = `wb15-arr-row wb15-manual-row part-${i}`;
        row.dataset.channelIndex = String(i);
        row.style.setProperty("--wb15-channel-color", `var(--part${i})`);
        row.appendChild(Object.assign(document.createElement("span"), { className: "wb15-arr-row-name", textContent: PART_LABELS[i] }));
        row.appendChild(renderArrangeSegmented(roleOptions, setting.role, roleLabel, value => {
          updateMidiChannelRole(i, value);
          renderMidiRoleList();
        }, { ariaLabel: i18nText("aria.role", [PART_LABELS[i]]), extraClass: "wb15-manual-role" }));
        row.appendChild(renderArrangeSegmented(OVERLAP_MERGE_OPTIONS.map(opt => opt.value), mergeMode,
          value => i18nText(OVERLAP_MERGE_OPTIONS.find(opt => opt.value === value).labelKey),
          value => {
            const mode = normalizeOverlapMergeMode(value);
            pendingMidiSettings.channels[i].overlapMergeMode = mode;
            pendingMidiSettings.channels[i].overlapMerge = mode !== "none";
            updateMidiRoleControls();
            scheduleMidiConvertRequest();
            renderMidiRoleList();
          },
          { ariaLabel: i18nText("aria.merge_mode", [PART_LABELS[i]]), titleOf: value => i18nText(OVERLAP_MERGE_OPTIONS.find(opt => opt.value === value).tipKey), extraClass: "wb15-manual-merge" }));
        rowsBox.appendChild(row);
      }
      midiRoleList.appendChild(box);
    };
    const all = [0, 1, 2, 3, 4, 5].map(index => offset + index);
    section("arrange.main_inst", all.slice(0, mainChannels));
    section("arrange.rest_inst", all.slice(mainChannels));
  }

  function updateMidiChannelRole(index, role) {
    if (!pendingMidiSettings) return;
    const setting = pendingMidiSettings.channels[index];
    const requestedRole = String(role || "auto").toLowerCase();
    setting.role = ["auto", "high", "low"].includes(requestedRole) ? requestedRole : "auto";
    updateMidiRoleControls();
    scheduleMidiConvertRequest();
  }

  function renderMidiGroupChannelButtons(group) {
    if (!pendingMidiSettings || !group) return "";
    const shortLabel = index => {
      const base = index % 6 === 0 ? i18nText("ui.mel") : String(index % 6);
      return index >= 6 ? `B${base}` : base;
    };
    return Array.from({ length: partSlots() }, (_, index) => {
      const label = PART_LABELS[index] || i18nText("ui.numbered", [index + 1]);
      const selected = Boolean(pendingMidiSettings.channels[index]?.selectedInstrumentGroups?.has(group.id));
      return `
      <button
        class="midi-part-chip midi-part-toggle wb13-instrument-channel-button part-${index}${index >= 6 ? " score-b-chip" : ""}${selected ? " selected" : ""}"
        type="button"
        data-midi-group-channel="${index}"
        aria-pressed="${selected ? "true" : "false"}"
        aria-label="${escapeHtml(i18nText("aria.select_item", [label]))}"
        title="${escapeHtml(label)}"
        style="--wb13-channel-color:var(--part${index})"
      >${escapeHtml(shortLabel(index))}</button>`;
    }).join("");
  }

  function toggleMidiGroupChannel(groupId, channelIndex, sourceButton = null) {
    if (!pendingMidiSettings) return;
    const index = clampInt(Number(channelIndex), 0, PART_SLOT_MAX - 1);
    const group = pendingMidiSettings.groups.find(item => String(item.id) === String(groupId));
    const setting = pendingMidiSettings.channels[index];
    if (!group || !setting) return;
    if (setting.selectedInstrumentGroups.has(group.id)) setting.selectedInstrumentGroups.delete(group.id);
    else setting.selectedInstrumentGroups.add(group.id);
    const selected = setting.selectedInstrumentGroups.has(group.id);
    if (sourceButton) {
      sourceButton.classList.toggle("selected", selected);
      sourceButton.setAttribute("aria-pressed", selected ? "true" : "false");
    }
    updateMidiRoleControls();
    scheduleMidiConvertRequest();
  }

  // 메뉴얼: 모든 악기를 보이는 모든 채널에 넣거나(모두 선택), 모든 배정을 지운다(해제).
  function setAllMidiGroupChannels(selected) {
    if (!pendingMidiSettings || midiConvertBusy) return;
    const slots = partSlots();
    pendingMidiSettings.channels.forEach((channel, index) => {
      const set = channel?.selectedInstrumentGroups;
      if (!set) return;
      set.clear();
      if (selected && index < slots) for (const group of pendingMidiSettings.groups) set.add(group.id);
    });
    renderMidiRoleList();
    renderActiveMidiInstrumentList();
    updateMidiRoleControls();
    scheduleMidiConvertRequest();
  }

  // ---- 추천 선택: 메인 주자 채널 수 / 심벌 / 북 설정 후 신형 분류기로 악기 파트를 채널에 배분한다.
  // 미분류 악기: 일반 악기의 "미분류" 분류와 드럼 · 기타 섹션의 타악기
  function isMidiUnclassifiedGroup(group) {
    const section = getMidiInstrumentSectionKey(group);
    return section === "other" || section === "drums-other";
  }
  function midiRecommendAvailability() {
    const groups = pendingMidiSettings?.groups || [];
    let cymbal = false, drum = false, unclassified = false;
    for (const group of groups) {
      if (isMidiUnclassifiedGroup(group)) { unclassified = true; continue; }
      const section = getMidiInstrumentSectionKey(group);
      if (section === "drums-metal") cymbal = true;
      else if (section === "drums-skin") drum = true;
    }
    return { cymbal, drum, unclassified };
  }

  function syncMidiRecommendDialog() {
    const available = midiRecommendAvailability();
    midiRecommendDialog?.querySelectorAll("[data-midi-recommend]").forEach(seg => {
      const key = seg.dataset.midiRecommend;
      const unavailable = (key === "cymbal" && !available.cymbal) || (key === "drum" && !available.drum) || (key === "unclassified" && !available.unclassified);
      seg.querySelectorAll("button").forEach(button => {
        const on = unavailable ? button.dataset.value === "0" : Number(button.dataset.value) === Number(midiRecommendOptions[key]);
        const off = unavailable && button.dataset.value === "1";
        button.disabled = off;
        button.setAttribute("aria-disabled", off ? "true" : "false");
        button.setAttribute("aria-pressed", on ? "true" : "false");
        button.classList.toggle("selected", on);
      });
    });
  }

  function openMidiRecommendDialog() {
    if (!pendingMidiSettings || midiConvertBusy || !midiRecommendDialog) return;
    syncMidiRecommendDialog();
    if (midiRecommendDialog.showModal) midiRecommendDialog.showModal();
  }

  function applyMidiRecommendation() {
    if (!pendingMidiSettings || !pendingMidiImport?.bytes) { midiRecommendDialog?.close(); return; }
    const available = midiRecommendAvailability();
    // 병렬 악보는 A · B를 한 합주로 보고 악기 파트를 나눈다. slots는 추천 결과 순서대로의 실제 채널 번호다.
    const slots = Array.from({ length: midiRecommendOptions.total }, (_, i) => i);
    if (partSlots() > 6) for (let i = 0; i < midiRecommendOptions.totalB; i += 1) slots.push(6 + i);
    let rec;
    try {
      rec = window.MabiMidi.recommendInstrumentAssignment(pendingMidiImport.bytes, {
        performance: window.MobibardPlayerPerformance?.() !== false,
        total: slots.length,
        // 메인 주자는 악보 A 안에서만 둔다. B 채널로 넘치지 않게 A 채널 수로 막는다.
        mainCount: Math.min(midiRecommendOptions.total, normalizeArrangeSettings(pendingMidiSettings.arrange).mainCount),
        cymbal: Boolean(midiRecommendOptions.cymbal) && available.cymbal,
        drum: Boolean(midiRecommendOptions.drum) && available.drum,
        // 미분류 "제외"(기본): 일반 · 드럼의 미분류 악기를 추천에서 뺀다.
        excludeIds: midiRecommendOptions.unclassified ? [] : pendingMidiSettings.groups.filter(isMidiUnclassifiedGroup).map(group => group.id),
        channels: slots.map(index => pendingMidiSettings.channels[index]).map(channel => ({
          role: channel?.role,
          overlapMergeMode: normalizeOverlapMergeMode(channel?.overlapMergeMode ?? channel?.overlapMerge)
        }))
      });
    } catch (error) {
      showToast(shortError(error), "error");
      return;
    }
    const allowed = new Set(pendingMidiSettings.groups.map(group => String(group.id)));
    const byId = new Map(pendingMidiSettings.groups.map(group => [String(group.id), group.id]));
    pendingMidiSettings.channels.forEach((channel, index) => {
      channel.selectedInstrumentGroups.clear();
      for (const id of rec.channels[slots.indexOf(index)] || []) if (allowed.has(String(id))) channel.selectedInstrumentGroups.add(byId.get(String(id)));
    });
    midiRecommendDialog?.close();
    renderMidiRoleList();
    renderActiveMidiInstrumentList();
    updateMidiRoleControls();
    scheduleMidiConvertRequest();
    const assigned = new Set(rec.channels.flat()).size;
    showToast(i18nText("midi.recommend_done", [assigned, rec.mainCount]), "success");
  }

  // 메뉴얼 모드에서만 오른쪽 제목 줄에 "추천 선택"·"모두 선택"·"해제" 버튼을 둔다.
  function syncMidiBulkAssignButton(show) {
    const head = midiInstrumentPanelTitle?.parentElement;
    if (!head) return;
    let actions = head.querySelector(".midi-panel-title-actions");
    if (!show) { actions?.remove(); return; }
    if (!actions) {
      actions = document.createElement("div");
      actions.className = "midi-panel-title-actions";
      const recommend = document.createElement("button");
      recommend.type = "button";
      recommend.id = "midiRecommendBtn";
      recommend.className = "soft-tool-button";
      recommend.addEventListener("click", ev => { ev.preventDefault(); openMidiRecommendDialog(); });
      actions.appendChild(recommend);
      const selectAll = document.createElement("button");
      selectAll.type = "button";
      selectAll.id = "midiSelectAllBtn";
      selectAll.className = "soft-tool-button";
      selectAll.addEventListener("click", ev => { ev.preventDefault(); setAllMidiGroupChannels(true); });
      actions.appendChild(selectAll);
      const clearAll = document.createElement("button");
      clearAll.type = "button";
      clearAll.id = "midiClearAllBtn";
      clearAll.className = "soft-tool-button";
      clearAll.addEventListener("click", ev => { ev.preventDefault(); setAllMidiGroupChannels(false); });
      actions.appendChild(clearAll);
      head.appendChild(actions);
    }
    actions.querySelector("#midiSelectAllBtn").textContent = i18nText("midi.select_all");
    actions.querySelector("#midiClearAllBtn").textContent = i18nText("midi.clear_all_inst");
    actions.querySelector("#midiRecommendBtn").textContent = i18nText("midi.recommend_assign");
  }

  // 메뉴얼 모드의 오른쪽 목록: 악기 파트마다 멜·1~5 채널 칩으로 배정한다(이전 악기 채널 선택).
  function renderManualMidiInstrumentList(groups) {
    if (midiInstrumentPanelTitle) {
      midiInstrumentPanelTitle.replaceChildren(document.createTextNode(i18nText("layout6.instrumentSettings")));
      syncMidiBulkAssignButton(true);
    }
    midiChannelList.replaceChildren();
    if (!groups.length) {
      const empty = document.createElement("div");
      empty.className = "midi-instrument-empty";
      empty.textContent = i18nText("snd.no_inst");
      midiChannelList.appendChild(empty);
      return;
    }
    const makeRow = group => {
      const row = document.createElement("div");
      row.className = `midi-channel-row midi-instrument-row wb8-midi-instrument-row wb15-manual-row${getMidiInstrumentCategory(group) === "drums" ? " percussion" : ""}`;
      row.dataset.midiGroupId = String(group.id);
      const name = group.displayName || [group.instrumentName || group.programText || i18nText("snd.no_inst"), group.partName].filter(Boolean).join(" · ");
      row.innerHTML = `
        <div class="midi-instrument-selected-parts wb8-midi-instrument-channels" aria-label="${escapeHtml(i18nText("mml.chs"))}">${renderMidiGroupChannelButtons(group)}</div>
        <strong class="wb8-midi-instrument-name">${escapeHtml(name)}</strong>
        <span class="wb8-midi-instrument-count">${escapeHtml(i18nText("midi.note_count", [formatCount(group.noteCount)]))}</span>
        <button class="midi-preview-btn wb8-midi-listen" type="button" data-midi-preview="${escapeHtml(group.id)}" aria-label="${escapeHtml(i18nText("ui.listen"))}" title="${escapeHtml(i18nText("ui.listen"))}">${midiListenIconSvg(false)}</button>
        <canvas class="v2-inst-lane" data-v2-lane="${escapeHtml(group.id)}" aria-hidden="true"></canvas>
      `;
      row.querySelector("[data-midi-preview]")?.addEventListener("click", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        void previewMidiInstrument(group.id, ev.currentTarget, name);
      });
      row.querySelectorAll("[data-midi-group-channel]").forEach(button => {
        button.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          toggleMidiGroupChannel(group.id, Number(button.dataset.midiGroupChannel), button);
        });
      });
      return row;
    };
    const grouped = new Map(MIDI_INSTRUMENT_SECTION_ORDER.map(key => [key, []]));
    for (const group of groups) {
      const key = getMidiInstrumentSectionKey(group);
      grouped.get(grouped.has(key) ? key : "other").push(group);
    }
    for (const key of MIDI_INSTRUMENT_SECTION_ORDER) {
      const items = grouped.get(key) || [];
      if (!items.length) continue;
      const label = i18nText(MIDI_INSTRUMENT_CATEGORY_LABEL_KEYS[key] || "midi.other_instruments");
      const section = document.createElement("details");
      section.dataset.midiCategory = key;
      section.open = midiInstrumentSectionOpenState.has(key) ? midiInstrumentSectionOpenState.get(key) !== false : true;
      section.className = `midi-instrument-section midi-instrument-category-section wb15-manual-section category-${key}`;
      section.innerHTML = `<summary class="midi-instrument-section-head"><strong>${escapeHtml(label)}</strong><span class="wb15-manual-section-count">${escapeHtml(formatCount(items.length))}</span></summary>`;
      section.addEventListener("toggle", () => midiInstrumentSectionOpenState.set(key, section.open));
      for (const group of items) section.appendChild(makeRow(group));
      midiChannelList.appendChild(section);
    }
    scheduleMidiInstrumentListHeightSync();
  }

  function buildMidiPartSoundPreset(exportChannels, groups, partCount = 6) {
    const keys = defaultPartPresetKeys();
    const groupMap = new Map((groups || []).map(g => [String(g.id), g]));
    const count = clampInt(Number(partCount) || 6, 1, PART_SLOT_MAX);
    const instrumentMap = window.MobibardInstrumentMap;
    const defaultInstrumentMap = window.MobibardDefaultInstrumentMap;
    for (let i = 0; i < count; i++) {
      const channel = exportChannels?.[i];
      const selected = Array.isArray(channel?.selectedInstrumentGroups)
        ? channel.selectedInstrumentGroups.map(id => groupMap.get(String(id))).filter(Boolean)
        : [];
      if (!selected.length) continue;
      // 기본 SoundFont는 MobiBard 전용 14개 프리셋(0~13)에 직접 매핑한다. 사용자 SoundFont는 GM 기반 규칙을 쓴다.
      const mappedTarget = soundFontUsesMobibardMapping()
        ? defaultInstrumentMap?.chooseTarget?.(selected)
        : instrumentMap?.chooseTarget?.(selected);
      keys[i] = mappedTarget?.presetKey ? sanitizePresetKey(mappedTarget.presetKey) : DEFAULT_PART_PRESET_KEY;
    }
    return normalizePresetKeyArray(keys);
  }

  function getMidiExportChannelConfigs(settings = pendingMidiSettings) {
    if (!settings) return [];
    const exportChannels = [];
    const groups = Array.isArray(settings.groups) ? settings.groups : [];
    const allowedIds = new Set(groups.map(group => group.id));
    // 병렬 악보: 12칸을 모두 넘겨 채널 위치(A 1~6, B 7~12)를 그대로 지킨다. 빈 칸은 빈 채널이 된다.
    const keepSlots = isParallelScore();
    for (let i = 0; i < (keepSlots ? PART_SLOT_MAX : 6); i++) {
      const setting = settings.channels?.[i];
      if (!setting && !keepSlots) continue;
      const selected = Array.from(setting?.selectedInstrumentGroups || []).filter(id => allowedIds.has(id));
      if (!selected.length && !keepSlots) continue;
      if (!setting) {
        exportChannels.push({ sourcePartIndex: i, role: "auto", overlapMergeMode: "none", overlapMerge: false, selectedInstrumentGroups: [] });
        continue;
      }
      const overlapMergeMode = normalizeOverlapMergeMode(setting.overlapMergeMode ?? setting.overlapMerge);
      exportChannels.push({
        sourcePartIndex: i,
        role: setting.role || "auto",
        overlapMergeMode,
        overlapMerge: overlapMergeMode !== "none",
        selectedInstrumentGroups: selected
      });
    }
    return exportChannels;
  }

  function setMidiGroupIncluded(groupIds, included) {
    if (!pendingMidiSettings) return;
    if (!(pendingMidiSettings.includedGroups instanceof Set)) pendingMidiSettings.includedGroups = new Set();
    for (const id of groupIds) {
      if (included) pendingMidiSettings.includedGroups.add(String(id));
      else pendingMidiSettings.includedGroups.delete(String(id));
    }
    renderActiveMidiInstrumentList();
    updateMidiRoleControls();
    scheduleMidiConvertRequest();
  }

  function renderActiveMidiInstrumentList() {
    syncMidiManualToggle();
    if (!midiChannelList || !pendingMidiSettings) return;
    const groups = sortMidiInstrumentGroups(pendingMidiSettings.groups || []);
    const manualMode = isMidiManualMode();
    document.querySelectorAll("#midiConvertDialog").forEach(node => node.classList.toggle("wb15-manual-mode", manualMode));
    if (manualMode) {
      renderManualMidiInstrumentList(groups);
      return;
    }
    syncMidiBulkAssignButton(false);
    const included = new Set(getMidiIncludedGroupIds());
    if (midiInstrumentPanelTitle) {
      const count = document.createElement("span");
      count.className = "wb15-arr-include-total";
      count.textContent = `${formatCount(included.size)} / ${formatCount(groups.length)}`;
      const bulk = document.createElement("span");
      bulk.className = "wb15-arr-bulk";
      const allIds = groups.map(group => String(group.id));
      for (const [key, value] of [["midi.select_all_inst", true], ["midi.clear_all_inst", false]]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "wb15-arr-bulk-btn";
        btn.textContent = i18nText(key);
        btn.disabled = value ? included.size >= allIds.length : included.size === 0;
        btn.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); setMidiGroupIncluded(allIds, value); });
        bulk.appendChild(btn);
      }
      midiInstrumentPanelTitle.replaceChildren(document.createTextNode(i18nText("layout6.instrumentSettings")), count, bulk);
    }
    midiChannelList.replaceChildren();
    if (!groups.length) {
      const empty = document.createElement("div");
      empty.className = "midi-instrument-empty";
      empty.textContent = i18nText("snd.no_inst");
      midiChannelList.appendChild(empty);
      return;
    }
    const intro = document.createElement("p");
    intro.className = `wb15-arr-desc wb15-arr-include-desc${included.size ? "" : " is-warning"}`;
    intro.textContent = i18nText(included.size ? "arrange.include_desc" : "arrange.include_none");
    midiChannelList.appendChild(intro);

    const makeRow = group => {
      const id = String(group.id);
      const checked = included.has(id);
      const row = document.createElement("label");
      row.className = `midi-channel-row midi-instrument-row wb8-midi-instrument-row wb15-arr-include-row${getMidiInstrumentCategory(group) === "drums" ? " percussion" : ""}${checked ? " is-included" : ""}`;
      row.dataset.midiGroupId = id;
      const name = group.displayName || [group.instrumentName || group.programText || i18nText("snd.no_inst"), group.partName].filter(Boolean).join(" · ");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.className = "wb15-arr-include-check";
      box.checked = checked;
      box.setAttribute("aria-label", i18nText("aria.select_item", [name]));
      box.addEventListener("change", () => setMidiGroupIncluded([id], box.checked));
      const title = document.createElement("strong");
      title.className = "wb8-midi-instrument-name";
      title.textContent = name;
      const count = document.createElement("span");
      count.className = "wb8-midi-instrument-count wb15-arr-note-chip";
      count.textContent = i18nText("midi.note_count", [formatCount(group.noteCount)]);
      const listen = document.createElement("button");
      listen.type = "button";
      listen.className = "midi-preview-btn wb8-midi-listen wb15-arr-listen";
      listen.dataset.midiPreview = id;
      listen.setAttribute("aria-label", i18nText("ui.listen"));
      listen.title = i18nText("ui.listen");
      listen.innerHTML = midiListenIconSvg(false);
      listen.addEventListener("click", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        void previewMidiInstrument(group.id, ev.currentTarget, name);
      });
      // v2: 이 악기의 노트 배치(자르기 구간만)를 한 줄로 보여 준다(js/horizontal-roll.js가 그린다).
      const lane = document.createElement("canvas");
      lane.className = "v2-inst-lane";
      lane.dataset.v2Lane = id;
      lane.setAttribute("aria-hidden", "true");
      row.append(box, title, count, listen, lane);
      return row;
    };

    const grouped = new Map(MIDI_INSTRUMENT_SECTION_ORDER.map(key => [key, []]));
    for (const group of groups) {
      const key = getMidiInstrumentSectionKey(group);
      grouped.get(grouped.has(key) ? key : "other").push(group);
    }
    for (const key of MIDI_INSTRUMENT_SECTION_ORDER) {
      const items = grouped.get(key) || [];
      if (!items.length) continue;
      const label = i18nText(MIDI_INSTRUMENT_CATEGORY_LABEL_KEYS[key] || "midi.other_instruments");
      const section = document.createElement("details");
      section.dataset.midiCategory = key;
      section.open = midiInstrumentSectionOpenState.has(key) ? midiInstrumentSectionOpenState.get(key) !== false : true;
      section.className = `midi-instrument-section midi-instrument-category-section category-${key}`;
      const summary = document.createElement("summary");
      summary.className = "midi-instrument-section-head wb15-arr-section-head";
      const ids = items.map(group => String(group.id));
      const selectedCount = ids.filter(id => included.has(id)).length;
      const all = document.createElement("input");
      all.type = "checkbox";
      all.className = "wb15-arr-include-check wb15-arr-include-all";
      all.checked = selectedCount === ids.length;
      all.indeterminate = selectedCount > 0 && selectedCount < ids.length;
      all.setAttribute("aria-label", i18nText("aria.select_item", [label]));
      all.addEventListener("click", ev => ev.stopPropagation());
      all.addEventListener("change", () => setMidiGroupIncluded(ids, all.checked));
      const heading = document.createElement("strong");
      heading.className = "wb15-arr-section-name";
      heading.textContent = label;
      const headingCount = document.createElement("span");
      headingCount.className = "wb15-arr-section-count";
      headingCount.textContent = `${formatCount(selectedCount)} / ${formatCount(items.length)}`;
      const chevron = document.createElement("span");
      chevron.className = "wb15-arr-chevron";
      chevron.setAttribute("aria-hidden", "true");
      summary.append(chevron, all, heading, headingCount);
      section.appendChild(summary);
      section.addEventListener("toggle", () => midiInstrumentSectionOpenState.set(key, section.open));
      for (const group of items) section.appendChild(makeRow(group));
      midiChannelList.appendChild(section);
    }
    scheduleMidiInstrumentListHeightSync();
  }

  function countActiveMidiExportChannels(settings = pendingMidiSettings) {
    if (isMidiManualMode(settings)) return getMidiExportChannelConfigs(settings).filter(channel => channel.selectedInstrumentGroups.length).length;
    if (!settings || !getMidiIncludedGroupIds(settings).length) return 0;
    if (isParallelScore()) return normalizeArrangeSettings(settings.arrange).total + arrangeBOf(settings).total;
    return normalizeArrangeSettings(settings.arrange).total;
  }

  // 원본에 V0 음이 있고 볼륨 옵션이 그 음을 소리 나게 하면 채널별 볼륨, 아니면 null.
  const midiSilentCache = new WeakMap();
  function midiSilentRaise() {
    const bytes = pendingMidiImport?.bytes;
    if (!bytes) return null;
    if (!midiSilentCache.has(bytes)) {
      let hasSilent = false;
      try { hasSilent = window.MabiMidi.parseMidiFile(bytes).notes.some(note => note.silent); } catch (_) {}
      midiSilentCache.set(bytes, hasSilent);
    }
    if (!midiSilentCache.get(bytes)) return null;
    const raise = (window.MobibardPlayerSilentRaise?.() || []).slice(0, partSlots());
    return raise.some(volume => volume > 0) ? raise : null;
  }

  // 볼륨 옵션 때문에 V0 음이 소리 나게 되거나 다시 V0이 되면, 바뀐 상태로 노트를 다시 배치한다.
  // 노트 분류기가 배치한 결과일 때만 한다(불러온 MML의 원래 배치나 직접 고친 MML은 건드리지 않는다).
  window.addEventListener("mobibard:options-applied", () => {
    if (!pendingMidiImport || !pendingMidiSettings || !midiLastAppliedSignature || midiConvertBusy) return;
    if (JSON.stringify(midiSilentRaise()) === midiAppliedSilentRaise) return;
    if (window.MobibardPlayerSourceUntouched?.() === false) return;
    requestMidiConvert({ reason: "quantize" });
  });

  function collectMidiConvertOptions(settings = pendingMidiSettings) {
    const options = collectMidiConvertBaseOptions(settings);
    const silentRaise = midiSilentRaise();
    return silentRaise ? { ...options, silentRaise } : options;
  }

  function collectMidiConvertBaseOptions(settings) {
    const sourceLabel = getMidiImportSourceLabel();
    if (!settings) throw new Error(i18nText("midi.settings_missing", [sourceLabel]));
    if (isMidiManualMode(settings)) {
      const exportChannels = getMidiExportChannelConfigs(settings);
      if (!exportChannels.some(channel => channel.selectedInstrumentGroups.length)) throw new Error(i18nText("mml.select_one"));
      return {
        drumStyle: window.MobibardPlayerDrumStyle?.() || "mabi",
        performance: window.MobibardPlayerPerformance?.() !== false,
        effects: window.MobibardPlayerEffects?.() || {},
        manual: true,
        ...(isParallelScore() ? { scoreSize: 6 } : {}),
        // "자동" 노트 배치·노트 길이 보호는 신형 노트 분류기를 참고한다(공용 midiToMml의 smartAuto).
        smartAuto: true,
        // 노트 분배기는 가변 간격(구간마다 곡의 음 간격 · 흔들림을 보고 고름)으로 판단한다.
        arrangeWindow: "auto",
        partCount: exportChannels.length,
        roles: exportChannels.map(ch => ch.role),
        exportChannels,
        quantizeDivision: baseQuantizeOf(settings.channelQuantize),
        channelQuantize: normalizeChannelQuantizeList(settings.channelQuantize),
        channelSlur: normalizeChannelSlurList(settings.channelSlur),
        channelSlurWindow: normalizeChannelSlurWindowList(settings.channelSlurWindow),
        sourceLabel
      };
    }
    const selectedInstrumentGroups = getMidiIncludedGroupIds(settings);
    if (!selectedInstrumentGroups.length) throw new Error(i18nText("arrange.include_none"));
    const arrange = normalizeArrangeSettings(settings.arrange);
    return {
      drumStyle: window.MobibardPlayerDrumStyle?.() || "mabi",
      performance: window.MobibardPlayerPerformance?.() !== false,
      effects: window.MobibardPlayerEffects?.() || {},
      partCount: arrange.total,
      channelCount: arrange.total,
      mainCount: arrange.mainCount,
      mainInst: arrange.mainInst,
      mainMode: arrange.mainMode,
      rows: arrangeActiveRows(arrange),
      rowModes: arrangeActiveRowModes(arrange),
      cymbalDensity: arrange.cymbalDensity,
      drumDensity: arrange.drumDensity,
      selectedInstrumentGroups,
      arrangeWindow: "auto",   // 가변 간격
      // 병렬 악보: 악보 A · B 설정을 함께 넘겨 12채널(A 1~6, B 7~12)로 정리한다.
      ...(isParallelScore() ? { scores: [arrangeScoreOption(arrange), arrangeScoreOption(arrangeBOf(settings))] } : {}),
      quantizeDivision: baseQuantizeOf(settings.channelQuantize),
      channelQuantize: normalizeChannelQuantizeList(settings.channelQuantize),
      channelSlur: normalizeChannelSlurList(settings.channelSlur),
      channelSlurWindow: normalizeChannelSlurWindowList(settings.channelSlurWindow),
      sourceLabel
    };
  }

  function arrangeScoreOption(arrange) {
    return {
      channelCount: arrange.total,
      mainCount: arrange.mainCount,
      mainInst: arrange.mainInst,
      mainMode: arrange.mainMode,
      rows: arrangeActiveRows(arrange),
      rowModes: arrangeActiveRowModes(arrange),
      cymbalDensity: arrange.cymbalDensity,
      drumDensity: arrange.drumDensity
    };
  }

  // 편곡 엔진으로 변환하고, 채널마다 엔진이 고른 모비바드 악기를 기본 SoundFont 프리셋 키로 바꾼다.
  function runMidiArrangeConvert(options) {
    if (options?.manual) {
      const result = midiToMml(pendingMidiImport.bytes, pendingMidiImport.name, options);
      const presetKeys = buildMidiPartSoundPreset(options.exportChannels, pendingMidiSettings?.groups || [], options.partCount);
      // 효과(에코 · 코러스)는 멜로디와 같은 악기 채널의 빈 구간에 들어가므로 소리 설정은 그대로다.
      return { result, presetKeys };
    }
    const arrange = window.MabiMidi?.arrangeMidiToMml;
    if (typeof arrange !== "function") throw new Error("MML arranger is unavailable");
    const result = arrange(pendingMidiImport.bytes, pendingMidiImport.name, options);
    const targets = window.MobibardDefaultInstrumentMap?.targets || [];
    const keys = defaultPartPresetKeys();
    (result.instIds || []).slice(0, PART_SLOT_MAX).forEach((instId, index) => {
      const id = ARRANGE_TO_SOUNDFONT_ID[instId] || instId;
      const target = targets.find(item => item.id === id);
      keys[index] = target?.presetKey ? sanitizePresetKey(target.presetKey) : DEFAULT_PART_PRESET_KEY;
    });
    return { result, presetKeys: normalizePresetKeyArray(keys) };
  }

  function getMidiChannelSettingsSignature(settings = pendingMidiSettings) {
    if (!settings) return "";
    const arrange = normalizeArrangeSettings(settings.arrange);
    if (arrange.manual) {
      return JSON.stringify({
        manual: true,
        parallel: isParallelScore(),
        channels: (settings.channels || []).map(channel => ({
          role: channel?.role || "auto",
          overlap: normalizeOverlapMergeMode(channel?.overlapMergeMode ?? channel?.overlapMerge),
          groups: [...(channel?.selectedInstrumentGroups || [])].map(String).sort()
        }))
      });
    }
    return JSON.stringify({
      arrange,
      ...(isParallelScore() ? { arrangeB: arrangeBOf(settings) } : {}),
      groups: getMidiIncludedGroupIds(settings).sort()
    });
  }

  function syncMidiInstrumentListHeight() {
    if (!midiRoleList || !midiChannelList) return;
    if (document.body?.classList?.contains("player-ui")) {
      midiChannelList.style.height = "";
      midiChannelList.style.minHeight = "";
      midiChannelList.style.maxHeight = "";
      return;
    }
    const resetHeight = () => {
      midiChannelList.style.height = "";
      midiChannelList.style.minHeight = "";
      midiChannelList.style.maxHeight = "";
    };
    if (window.matchMedia?.("(max-width: 980px)")?.matches) {
      resetHeight();
      return;
    }

    const leftPanel = midiRoleList.closest(".midi-left-panel");
    const rightPanel = midiChannelList.closest(".midi-right-panel");
    const rightHead = rightPanel?.querySelector(".dialog-section-head");
    if (!leftPanel || !rightPanel || !rightHead) {
      resetHeight();
      return;
    }

    // 오른쪽 악기 목록은 내용이 많아도 Dialog/Grid 높이를 키우지 않도록 먼저 임시로 0px에 가깝게 고정한다.
    // 그 상태에서 왼쪽 전체 파트(Export 콤보 + 안내 + 6개 채널)의 자연 높이를 측정해 오른쪽 하단을 맞춘다.
    const previousHeight = midiChannelList.style.height;
    const previousMinHeight = midiChannelList.style.minHeight;
    const previousMaxHeight = midiChannelList.style.maxHeight;
    midiChannelList.style.height = "1px";
    midiChannelList.style.minHeight = "0px";
    midiChannelList.style.maxHeight = "1px";

    const leftHeight = Math.ceil(leftPanel.getBoundingClientRect().height || 0);
    const headHeight = Math.ceil(rightHead.getBoundingClientRect().height || 0);
    if (!leftHeight || !headHeight) {
      midiChannelList.style.height = previousHeight;
      midiChannelList.style.minHeight = previousMinHeight;
      midiChannelList.style.maxHeight = previousMaxHeight;
      return;
    }

    const styles = window.getComputedStyle(rightPanel);
    const rowGap = parseFloat(styles.rowGap || styles.gap || "0") || 0;
    const availableHeight = Math.max(160, leftHeight - headHeight - rowGap);
    const height = `${Math.ceil(availableHeight)}px`;
    midiChannelList.style.height = height;
    midiChannelList.style.minHeight = height;
    midiChannelList.style.maxHeight = height;
  }

  function scheduleMidiInstrumentListHeightSync() {
    requestAnimationFrame(() => syncMidiInstrumentListHeight());
  }


  function normalizeOverlapMergeMode(value) {
    if (value === true || value === "true") return "all";
    if (value === false || value === "false") return "none";
    const mode = String(value || "auto").toLowerCase();
    return OVERLAP_MERGE_OPTIONS.some(opt => opt.value === mode) ? mode : "auto";
  }






  function getMidiInstrumentCategory(group) {
    if (!group) return "other";
    if (group.isDrumNoteGroup || Number.isInteger(group.drumMidi)) return "drums";
    const rawProgram = Number(group.program);
    const hasProgram = Number.isFinite(rawProgram);
    const program = hasProgram ? clampInt(rawProgram, 0, 127) : null;
    const name = String(group.instrumentName || group.programText || "").toLowerCase();

    if (hasProgram) {
      if ([52, 53, 54, 85, 91, 101, 121, 123].includes(program)) return "vocal";
      if ((program >= 0 && program <= 7) || (program >= 16 && program <= 20) || program === 21 || program === 23) return "keyboard";
      if ((program >= 24 && program <= 46) || (program >= 48 && program <= 51) || (program >= 104 && program <= 107) || program === 110) return "strings";
      if (program === 22 || (program >= 56 && program <= 79) || program === 109 || program === 111) return "winds";
    }

    if (/(choir|chorus|voice|vocal|vocoder|aahs?|oohs?|sing|singer|chant|breath|bird|goblin|합창|보컬|목소리|코러스|성악|人声|人聲|合唱|ボーカル|コーラス|声)/i.test(name)) return "vocal";
    if (/(piano|keyboard|organ|harpsichord|clavinet|clavi|accordion)/i.test(name)) return "keyboard";
    if (/(bassoon|trumpet|trombone|tuba|horn|brass|sax|oboe|clarinet|piccolo|flute|recorder|pipe|whistle|ocarina|harmonica|shanai|bagpipe|bag pipe)/i.test(name)) return "winds";
    if (/(guitar|\bbass\b|violin|viola|cello|contrabass|string|harp|sitar|banjo|shamisen|koto|fiddle)/i.test(name)) return "strings";
    return "other";
  }

  function getMidiInstrumentSectionKey(group) {
    const category = getMidiInstrumentCategory(group);
    if (category !== "drums") return category;
    // 드럼 타악기는 북 · 심벌즈 · 기타 섹션으로 나눈다(변환기의 drumKind, 없으면 같은 공용 규칙으로 다시 판단).
    const kind = String(group.drumKind || window.MabiMidi?.drumGroupOf?.(group.drumMidi)?.key || "");
    return kind === "skin" || kind === "metal" ? `drums-${kind}` : "drums-other";
  }

  function sortMidiInstrumentGroups(groups) {
    return [...(groups || [])].sort((a, b) => {
      const ca = MIDI_INSTRUMENT_CATEGORY_ORDER.indexOf(getMidiInstrumentCategory(a));
      const cb = MIDI_INSTRUMENT_CATEGORY_ORDER.indexOf(getMidiInstrumentCategory(b));
      const oa = ca >= 0 ? ca : MIDI_INSTRUMENT_CATEGORY_ORDER.length;
      const ob = cb >= 0 ? cb : MIDI_INSTRUMENT_CATEGORY_ORDER.length;
      return oa - ob
        || (Number(a.bankMsb) || 0) - (Number(b.bankMsb) || 0)
        || (Number(a.bankLsb) || 0) - (Number(b.bankLsb) || 0)
        || (Number(a.program) || 0) - (Number(b.program) || 0)
        || (Number.isInteger(a.drumMidi) ? a.drumMidi : -1) - (Number.isInteger(b.drumMidi) ? b.drumMidi : -1)
        || String(a.instrumentName || a.programText || "").localeCompare(String(b.instrumentName || b.programText || ""), "ko")
        || String(a.id).localeCompare(String(b.id));
    });
  }










  async function previewMidiInstrument(groupId, triggerButton = null, previewLabel = "", previewOptions = {}) {
    if (!pendingMidiImport) return;
    const button = triggerButton instanceof HTMLElement ? triggerButton : null;
    const normalizedGroupId = String(groupId || "");
    // v2: 시작 위치(곡 처음 기준 초). 주지 않으면 자르기 구간 안의 이 악기 첫 음부터(js/horizontal-roll.js).
    const explicitFrom = Number.isFinite(Number(previewOptions?.fromSeconds)) && previewOptions?.fromSeconds != null;
    const fromSeconds = explicitFrom ? Number(previewOptions.fromSeconds) : window.MobibardV2Roll?.previewStart?.(normalizedGroupId);
    if (!explicitFrom && button && midiInstrumentPreviewButton === button && midiInstrumentPreviewGroupId === normalizedGroupId) {
      stopMidiPreview();
      return;
    }

    stopPlayback(false);
    stopMidiPreview();
    const previewToken = ++midiInstrumentPreviewToken;
    const label = String(previewLabel || "").trim()
      || String(pendingMidiSettings?.groups?.find(group => String(group.id) === normalizedGroupId)?.displayName || "").trim()
      || i18nText("snd.no_inst");
    setMidiInstrumentPreviewButton(button, normalizedGroupId);

    try {
      await loadDefaultSf2IfNeeded();
      if (previewToken !== midiInstrumentPreviewToken) return;
      const preview = buildMidiInstrumentPreview(pendingMidiImport.bytes, groupId, { maxSeconds: 8, tailSeconds: 0.75, performance: window.MobibardPlayerPerformance?.() !== false, fromSeconds: Number.isFinite(Number(fromSeconds)) && fromSeconds != null ? Number(fromSeconds) : undefined, skipGapSeconds: 5 });
      const ctx = await ensureAudioContext();
      if (previewToken !== midiInstrumentPreviewToken) return;
      const resolved = resolvePreviewPreset(preview);
      if (!resolved?.preset || !resolved?.soundBank) throw new Error(i18nText("snd.find_sf2_preset"));
      const prepared = resolved.isDrum
        ? prepareDrumNotes(
            ctx,
            resolved.soundBank,
            resolved.preset,
            preview.notes,
            resolved.fallbackSoundBank,
            resolved.fallbackPreset
          )
        : prepareNotes(ctx, resolved.soundBank, resolved.preset, preview.notes);
      if (!prepared.length) throw new Error(i18nText("snd.find_preview_sf2"));
      if (previewToken !== midiInstrumentPreviewToken) return;
      const gainScale = computeAutoGainScale(prepared, { windowStart: 0, windowEnd: preview.duration });
      const previewBaseTime = ctx.currentTime + 0.03;
      const result = schedulePreparedNotes(ctx, prepared, {
        baseTime: previewBaseTime,
        fromSec: 0,
        windowStart: 0,
        windowEnd: Math.max(0.5, preview.duration + 0.1),
        destination: masterGain || ctx.destination,
        activeSources: midiPreviewSources,
        scheduledIds: new Set(),
        minLeadTime: 0.01,
        gainScale
      });
      if (previewToken !== midiInstrumentPreviewToken) {
        stopMidiPreview();
        return;
      }
      showToast(i18nText("midi.previewing", [label]), "info");
      // v2: 악기 노트 줄에 빨간 재생선을 그린다.
      window.MobibardV2Roll?.previewStarted?.(normalizedGroupId, Number(preview.startSeconds) || 0, previewBaseTime, Math.max(0.5, preview.duration + 0.1), ctx, preview.timeMap);
      const stopMs = Math.max(600, Math.min(12000, (result.maxEnd - ctx.currentTime + 0.25) * 1000));
      midiPreviewTimer = window.setTimeout(() => {
        if (previewToken === midiInstrumentPreviewToken) stopMidiPreview();
      }, stopMs);
    } catch (err) {
      if (previewToken !== midiInstrumentPreviewToken) return;
      stopMidiPreview();
      showToast([i18nText("snd.inst_preview"), shortError(err)].filter(Boolean).join(": "), "error");
    }
  }

  // 파일(file://)로 열어도 보이도록 마스크 대신 인라인 SVG로 그린다.
  function midiListenIconSvg(isPlaying) {
    return isPlaying
      ? '<svg class="wb15-listen-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg>'
      : '<svg class="wb15-listen-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 4.8c0-1.05 1.15-1.7 2.06-1.17l10.02 6.2a2.55 2.55 0 0 1 0 4.34L9.06 20.37A1.36 1.36 0 0 1 7 19.2V4.8Z" fill="currentColor"/></svg>';
  }

  function setMidiInstrumentPreviewButtonIcon(button, isPlaying) {
    if (!(button instanceof HTMLElement)) return;
    const label = isPlaying ? i18nText("midi.preview_stop") : i18nText("ui.listen");
    button.innerHTML = midiListenIconSvg(isPlaying);
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  function setMidiInstrumentPreviewButton(button, groupId) {
    if (!(button instanceof HTMLElement)) return;
    midiInstrumentPreviewButton = button;
    midiInstrumentPreviewGroupId = String(groupId || "");
    setMidiInstrumentPreviewButtonIcon(button, true);
    button.classList.add("danger");
    button.setAttribute("aria-pressed", "true");
    button.disabled = false;
  }

  function resetMidiInstrumentPreviewButton() {
    if (!midiInstrumentPreviewButton) return;
    try {
      setMidiInstrumentPreviewButtonIcon(midiInstrumentPreviewButton, false);
      midiInstrumentPreviewButton.classList.remove("danger");
      midiInstrumentPreviewButton.setAttribute("aria-pressed", "false");
      midiInstrumentPreviewButton.disabled = false;
    } catch (_) {}
    midiInstrumentPreviewButton = null;
    midiInstrumentPreviewGroupId = "";
  }

  function resolveMidiBankPreset(bankMsb, bankLsb, program, options = {}) {
    const selectedPresets = Array.isArray(soundFont?.presets) ? soundFont.presets : [];
    const originalPresets = Array.isArray(defaultSoundFont?.presets) ? defaultSoundFont.presets : [];
    const msb = clampInt(Number(bankMsb) || 0, 0, 127);
    const lsb = clampInt(Number(bankLsb) || 0, 0, 127);
    const presetNumber = clampInt(Number(program) || 0, 0, 127);
    const preferDrum = Boolean(options.preferDrum);

    if (preferDrum) {
      // Percussion fallback is intentionally isolated from melodic Bank 0.
      // 1) selected SoundBank: requested drum kit
      // 2) bundled SoundBank: same drum kit
      // 3) bundled SoundBank: Standard Drum Kit (Bank 128 / Program 0)
      const selectedKit = selectedPresets.find(p => Number(p.bank) === 128 && Number(p.preset) === presetNumber) || null;
      const originalSameKit = originalPresets.find(p => Number(p.bank) === 128 && Number(p.preset) === presetNumber) || null;
      const originalStandardKit = originalPresets.find(p => Number(p.bank) === 128 && Number(p.preset) === 0) || null;

      if (selectedKit) {
        return {
          soundBank: soundFont,
          preset: selectedKit,
          isDrum: true,
          fallbackSoundBank: defaultSoundFont || null,
          fallbackPreset: originalStandardKit
        };
      }
      if (originalSameKit) {
        return {
          soundBank: defaultSoundFont,
          preset: originalSameKit,
          isDrum: true,
          fallbackSoundBank: defaultSoundFont,
          fallbackPreset: originalStandardKit
        };
      }
      if (originalStandardKit) {
        return {
          soundBank: defaultSoundFont,
          preset: originalStandardKit,
          isDrum: true,
          fallbackSoundBank: defaultSoundFont,
          fallbackPreset: originalStandardKit
        };
      }
      return null;
    }

    const exactBanks = [msb * 128 + lsb, lsb, msb];
    for (const bank of [...new Set(exactBanks)]) {
      const preset = selectedPresets.find(p => Number(p.bank) === bank && Number(p.preset) === presetNumber);
      if (preset) return { soundBank: soundFont, preset, isDrum: false, fallbackSoundBank: null, fallbackPreset: null };
    }

    // Melodic behavior is unchanged: bundled Bank 0 / same program, then Piano.
    const originalPreset = originalPresets.find(p => Number(p.bank) === 0 && Number(p.preset) === presetNumber)
      || originalPresets.find(p => Number(p.bank) === 0 && Number(p.preset) === 0)
      || null;
    return originalPreset
      ? { soundBank: soundFont, preset: originalPreset, isDrum: false, fallbackSoundBank: null, fallbackPreset: null }
      : null;
  }

  function resolveDefaultMappedPreviewPreset(preview) {
    const mapper = window.MobibardDefaultInstrumentMap;
    if (!mapper?.resolveRequest) return null;
    const previewMidi = Number.isFinite(Number(preview?.midi))
      ? Math.trunc(Number(preview.midi))
      : (Number.isFinite(Number(preview?.drumMidi))
        ? Math.trunc(Number(preview.drumMidi))
        : (Number.isFinite(Number(preview?.notes?.[0]?.midi)) ? Math.trunc(Number(preview.notes[0].midi)) : null));
    const target = mapper.resolveRequest({
      program: preview?.program,
      preset: preview?.program,
      bank: preview?.isBeat ? 128 : 0,
      midi: previewMidi,
      drumMidi: previewMidi,
      isDrum: Boolean(preview?.isBeat),
      isBeat: Boolean(preview?.isBeat),
      instrumentName: preview?.instrumentName || preview?.programText || preview?.name || "",
    });
    const bank = (soundFont?.isEmbeddedDefault || soundFont?.isMobibardCompatible) ? soundFont : defaultSoundFont;
    const presets = Array.isArray(bank?.presets) ? bank.presets : [];
    const preset = presets.find(item => Number(item?.bank) === 0 && Number(item?.preset) === Number(target?.preset))
      || presets.find(item => Number(item?.bank) === 0 && Number(item?.preset) === 0)
      || presets[0]
      || null;
    return preset && bank
      ? { soundBank: bank, preset, isDrum: false, fallbackSoundBank: null, fallbackPreset: null }
      : null;
  }

  function resolveStackPreviewPreset(preview) {
    const stack = window.MobibardSoundStack;
    if (!stack?.banks?.length) return null;
    const midi = Number.isFinite(Number(preview?.midi))
      ? Math.trunc(Number(preview.midi))
      : (Number.isFinite(Number(preview?.drumMidi)) ? Math.trunc(Number(preview.drumMidi)) : (Number.isFinite(Number(preview?.notes?.[0]?.midi)) ? Math.trunc(Number(preview.notes[0].midi)) : null));
    const picked = stack.pick({
      program: preview?.program,
      bankMsb: preview?.bankMsb,
      bankLsb: preview?.bankLsb,
      isDrum: Boolean(preview?.isBeat),
      midi,
      instrumentName: preview?.instrumentName || preview?.programText || preview?.name || "",
    });
    if (!picked?.preset || !picked?.soundBank) return null;
    if (!picked.isDrum) return { soundBank: picked.soundBank, preset: picked.preset, isDrum: false, fallbackSoundBank: null, fallbackPreset: null };
    const originals = Array.isArray(defaultSoundFont?.presets) ? defaultSoundFont.presets : [];
    const standardKit = originals.find(p => Number(p.bank) === 128 && Number(p.preset) === 0) || null;
    return { soundBank: picked.soundBank, preset: picked.preset, isDrum: true, fallbackSoundBank: defaultSoundFont || null, fallbackPreset: standardKit };
  }

  function resolvePreviewPreset(preview) {
    const stacked = resolveStackPreviewPreset(preview);
    if (stacked) return stacked;
    if (soundFontUsesMobibardMapping()) {
      const mapped = resolveDefaultMappedPreviewPreset(preview);
      if (mapped) return mapped;
    }
    return resolveMidiBankPreset(
      preview?.bankMsb,
      preview?.bankLsb,
      preview?.program,
      { preferDrum: Boolean(preview?.isBeat) }
    );
  }

  function stopMidiPreview() {
    midiInstrumentPreviewToken += 1;
    if (midiPreviewTimer) {
      clearTimeout(midiPreviewTimer);
      midiPreviewTimer = 0;
    }
    const previewStopAt = audioCtx?.currentTime || 0;
    for (const item of midiPreviewSources) {
      const gainParam = item?.gain?.gain;
      if (audioCtx && gainParam) {
        const fadeEnd = previewStopAt + 0.012;
        try {
          if (typeof gainParam.cancelAndHoldAtTime === "function") gainParam.cancelAndHoldAtTime(previewStopAt);
          else gainParam.cancelScheduledValues(previewStopAt);
          gainParam.linearRampToValueAtTime(0.0001, fadeEnd);
        } catch {}
        try { item.source?.stop(fadeEnd + 0.004); } catch {}
      } else {
        try { item.source?.stop(); } catch {}
      }
    }
    midiPreviewSources = [];
    window.MobibardV2Roll?.previewStopped?.();
    resetMidiInstrumentPreviewButton();
    resetMidiChannelPreviewButton();
    resetSplitPreviewButton();
  }

  function resetMidiChannelPreviewButton() {
    if (!midiChannelPreviewButton) return;
    try {
      midiChannelPreviewButton.textContent = midiChannelPreviewButtonText || i18nText("ui.listen");
      midiChannelPreviewButton.classList.remove("danger");
      midiChannelPreviewButton.setAttribute("aria-pressed", "false");
      midiChannelPreviewButton.disabled = false;
    } catch (_) {}
    midiChannelPreviewButton = null;
    midiChannelPreviewButtonText = "";
  }

  function resetSplitPreviewButton() {
    if (!splitPreviewButton) return;
    try {
      splitPreviewButton.textContent = splitPreviewButtonText || i18nText("ui.listen");
      splitPreviewButton.classList.remove("danger");
      splitPreviewButton.setAttribute("aria-pressed", "false");
      splitPreviewButton.disabled = false;
    } catch (_) {}
    splitPreviewButton = null;
    splitPreviewButtonText = "";
  }

  function setSplitPreviewButton(button) {
    if (!(button instanceof HTMLElement)) return;
    splitPreviewButton = button;
    splitPreviewButtonText = button.textContent || i18nText("ui.listen");
    button.textContent = i18nText("player.stop");
    button.classList.add("danger");
    button.setAttribute("aria-pressed", "true");
  }

  function updateMidiConvertSummary() {
    if (!midiConvertSummary || !pendingMidiImport) return;
    const overview = pendingMidiImport.overview || {};
    const sourceLabel = pendingMidiImport.name || getMidiImportSourceLabel(pendingMidiImport);
    const selectedChannelCount = pendingMidiSettings ? countActiveMidiExportChannels() : 0;
    midiConvertSummary.textContent = i18nText("midi.summary", [
      sourceLabel,
      formatCount(selectedChannelCount),
      formatCount(Number(overview.noteCount) || 0)
    ]);
  }

  function updateMidiConvertApplyState() {
    if (!midiConvertApply) return;
    const hasSelectedChannel = Boolean(pendingMidiSettings && countActiveMidiExportChannels() > 0);
    const disabled = midiConvertBusy || !hasSelectedChannel;
    midiConvertApply.disabled = disabled;
    midiConvertApply.setAttribute("aria-disabled", disabled ? "true" : "false");
    midiConvertApply.title = hasSelectedChannel ? "" : i18nText("arrange.include_none");
  }

  function updateMidiRoleControls() {
    if (!pendingMidiSettings) {
      updateMidiConvertApplyState();
      return;
    }
    pendingMidiSettings.partCount = countActiveMidiExportChannels();
    updateMidiConvertSummary();
    updateMidiConvertApplyState();
  }


  function rememberMidiPartSoundPreset(keys) {
    midiPartPresetKeys = normalizePresetKeyArray(keys);
    midiPartPresetName = defaultMidiSoundPresetLabel();
    saveMidiPartSoundPresetPrefs();

    // 자동인 채널만 새 자동 소리로 바꾸고, 직접 고른 채널은 그대로 둔다.
    if (partPresetAuto.some(Boolean)) {
      partPresetKeys = resolveAutoPresetKeys(partPresetKeys, partPresetAuto);
      savePartSoundPrefs();
      updateSoundPresetControls();
      return true;
    }

    updateSoundPresetControls();
    return false;
  }





  function getMidiConvertSettingsSignature(settings = pendingMidiSettings) {
    if (!settings || !pendingMidiImport) return "";
    return JSON.stringify({
      source: `${pendingMidiImport.name || ""}|${pendingMidiImport.bytes?.byteLength || pendingMidiImport.bytes?.length || 0}`,
      quantize: Number(settings.quantizeDivision) === 32 ? 32 : 64,
      drumStyle: window.MobibardPlayerDrumStyle?.() || "mabi",
      performance: window.MobibardPlayerPerformance?.() !== false,
      effects: window.MobibardPlayerEffects?.() || {},
      ...(midiSilentRaise() ? { silentRaise: midiSilentRaise() } : {}),
      channelQuantize: normalizeChannelQuantizeList(settings.channelQuantize),
      channelSlur: normalizeChannelSlurList(settings.channelSlur),
      channelSlurWindow: normalizeChannelSlurWindowList(settings.channelSlurWindow),
      channels: JSON.parse(getMidiChannelSettingsSignature(settings) || "[]")
    });
  }

  function hasPendingMidiInstrumentChanges() {
    if (!pendingMidiSettings || !midiAppliedSettingsSnapshot) return false;
    return getMidiChannelSettingsSignature(pendingMidiSettings) !== getMidiChannelSettingsSignature(midiAppliedSettingsSnapshot);
  }

  function buildQuantizeReconvertSettings() {
    const settings = cloneMidiPendingSettings(midiAppliedSettingsSnapshot || pendingMidiSettings);
    if (!settings) return null;
    settings.quantizeDivision = Number(pendingMidiSettings?.quantizeDivision) === 32 ? 32 : 64;
    settings.channelQuantize = normalizeChannelQuantizeList(pendingMidiSettings?.channelQuantize);
    settings.channelSlur = normalizeChannelSlurList(pendingMidiSettings?.channelSlur);
    settings.channelSlurWindow = normalizeChannelSlurWindowList(pendingMidiSettings?.channelSlurWindow);
    return settings;
  }

  function requestMidiConvert({ force = false, reason = "manual" } = {}) {
    if (!pendingMidiImport || !pendingMidiSettings) return;
    const normalizedReason = reason === "quantize" ? "quantize" : "manual";
    const settings = normalizedReason === "quantize" ? buildQuantizeReconvertSettings() : pendingMidiSettings;
    const signature = getMidiConvertSettingsSignature(settings);
    if (!force && signature && signature === midiLastAppliedSignature) return;
    if (midiConvertBusy) {
      midiConvertQueued = true;
      // 양자화 재계산 요청은 다음 실행에서도 확정된 악기 설정을 사용해야 한다.
      if (normalizedReason === "quantize") midiConvertQueuedReason = "quantize";
      return;
    }
    void applyMidiConvertDialog({ force, reason: normalizedReason });
  }

  function scheduleMidiConvertRequest() {
    clearTimeout(midiConvertRequestTimer);
    midiConvertRequestTimer = 0;
    try { window.dispatchEvent(new CustomEvent("mobibard:midi-settings-dirty")); } catch (_) {}
  }

  function finishMidiConvertRequest() {
    if (!midiConvertQueued) return;
    const reason = midiConvertQueuedReason === "quantize" ? "quantize" : "manual";
    midiConvertQueued = false;
    midiConvertQueuedReason = "";
    setTimeout(() => requestMidiConvert({ reason }), 0);
  }

  async function applyMidiConvertDialog({ force = false, reason = "manual" } = {}) {
    if (!pendingMidiImport) return;
    const normalizedReason = reason === "quantize" ? "quantize" : "manual";
    if (midiConvertBusy) {
      midiConvertQueued = true;
      if (normalizedReason === "quantize") midiConvertQueuedReason = "quantize";
      return;
    }
    const settingsForConvert = normalizedReason === "quantize" ? buildQuantizeReconvertSettings() : pendingMidiSettings;
    if (!settingsForConvert) return;
    const requestSignature = getMidiConvertSettingsSignature(settingsForConvert);
    if (!force && requestSignature && requestSignature === midiLastAppliedSignature) return;
    const sourceLabel = getMidiImportSourceLabel();
    const sourceType = pendingMidiImport?.sourceType || "midi";
    let options;
    try {
      options = collectMidiConvertOptions(settingsForConvert);
    } catch (err) {
      showToast([i18nText("midi.convert_fail_title", [sourceLabel]), shortError(err)].filter(Boolean).join(": "), "error");
      return;
    }

    const startedAt = performance.now();
    saveLastMidiConvertSettings(pendingMidiImport, settingsForConvert);
    stopMidiPreview();
    setMidiConvertBusy(true, i18nText("midi.converting", [sourceLabel]));
    await waitForBrowserPaint();

    try {
      stopPlayback(false);
      const { result, presetKeys: midiSoundPresetKeys } = runMidiArrangeConvert(options);
      previewPartPresetKeys = null;
      // 첫 음 앞 무음은 원곡 첫 음(배정 안 된 악기 포함)까지만 걷는다. 그 뒤로는 원곡 첫 음이 0박이다.
      const normalized = normalizeImportedFullMml(result.mml, { trimBeats: result.leadBeats });
      notifyPlayerUiSourceBaseline(normalized.mml, {
        leadBeats: Number.isFinite(result.leadBeats) ? 0 : null,
        name: pendingMidiImport.name,
        sourceType,
        sourceLabel,
        newSource: pendingMidiStartsNewSource,
        fromMidiConvert: true
      });
      rememberSuggestedMmlSaveFileName(pendingMidiImport.name);
      googleDriveMmlFileName = "";
      rememberMidiPartSoundPreset(midiSoundPresetKeys);
      // 적용한 변환 결과는 지금 구성의 "자동 (악기명)" 값으로 그대로 쓴다(따로 다시 계산하지 않는다).
      if (!options?.manual && Array.isArray(result.instIds)) {
        midiArrangeAutoPick = { sig: arrangeAutoPickSignature(), ids: result.instIds.slice(0, PART_SLOT_MAX), alt: {} };
        queueArrangeAltPicks(midiArrangeAutoPick.sig);
      }
      const midiGroupCount = Number(pendingMidiSettings?.groups?.length || 0);
      const saved = Math.max(0, Number(normalized.saved) || 0);
      midiLastAppliedSignature = requestSignature;
      midiAppliedSilentRaise = JSON.stringify(options.silentRaise || null);
      if (normalizedReason === "quantize") {
        // 확정된 악기 구성은 유지하고 양자화 값만 새 적용 상태에 반영한다.
        midiAppliedSettingsSnapshot = cloneMidiPendingSettings(settingsForConvert);
      } else {
        midiAppliedSettingsSnapshot = cloneMidiPendingSettings(pendingMidiSettings);
      }
      pendingMidiStartsNewSource = false;
      const instrumentDraftPending = hasPendingMidiInstrumentChanges();
      if (!options?.manual) renderMidiRoleList();   // 적용이 끝나면 "자동 (악기명)"을 새 결과로 보여 준다

      setMidiConvertBusy(false);
      try {
        window.dispatchEvent(new CustomEvent("mobibard:midi-convert-complete", {
          detail: {
            sourceType,
            reason: normalizedReason,
            instrumentDraftPending,
            sourceLabel,
            name: pendingMidiImport?.name || "",
            exportChannels: Number(options.partCount || 0),
            quantizeDivision: Number(options.quantizeDivision || 64),
            slurLinked: (result?.slurStats || []).map(stat => Number(stat?.linked) || 0),
            instrumentGroups: midiGroupCount,
            trackInfo: (() => {
              const groups = pendingMidiImport?.overview?.instrumentGroups || [];
              const drums = groups.filter(group => group?.isBeat || group?.isDrumNoteGroup).length;
              return { instruments: groups.length - drums, drums };
            })(),
            optimizedChars: saved,
            durationMs: Math.round((performance.now() - startedAt) * 10) / 10
          }
        }));
      } catch (_) {}
      finishMidiConvertRequest();
      return;
    } catch (err) {
      setMidiConvertBusy(false);
      showToast([i18nText("midi.convert_fail_title", [sourceLabel]), shortError(err)].filter(Boolean).join(": "), "error");
      finishMidiConvertRequest();
    }
  }

  function setMidiConvertBusy(busy, message = "") {
    midiConvertBusy = Boolean(busy);
    if (busy && message) showToast(String(message), "info");
    const controls = midiConvertDialog ? Array.from(midiConvertDialog.querySelectorAll("button, input, select")) : [];
    for (const control of controls) {
      if (busy) {
        if (!control.dataset.prevMidiBusyDisabled) {
          control.dataset.prevMidiBusyDisabled = control.disabled ? "1" : "0";
        }
        control.disabled = true;
      } else if (control.dataset.prevMidiBusyDisabled) {
        control.disabled = control.dataset.prevMidiBusyDisabled === "1";
        delete control.dataset.prevMidiBusyDisabled;
      }
    }
    // Source PlayerUi에서는 취소 버튼이 dialog 밖의 pending action bar로 이동되어 있으므로
    // 변환 중 상태를 별도로 동기화한다.
    if (midiConvertCancel) midiConvertCancel.disabled = Boolean(busy);
    if (midiConvertApply) {
      midiConvertApply.textContent = busy ? i18nText("ui.conv") : i18nText("ui.apply");
    }
    updateMidiConvertApplyState();
  }

  function waitForBrowserPaint() {
    return new Promise(resolve => {
      if (typeof requestAnimationFrame !== "function") {
        setTimeout(resolve, 0);
        return;
      }
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  async function loadUserSf2() {
    const file = sf2File?.files?.[0];
    if (!file) return;
    const previousSoundFont = soundFont;
    const previousSoundFontIsDefault = soundFontIsDefault;
    const previousSf2Name = sf2Name;
    stopPlayback(false);
    stopMidiPreview();
    setSoundFontControlsBusy(true);
    updateSoundFontUi(i18nText("snd.reading_soundbank"));
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = await parseSoundBank(bytes);
      const sbApi = window.MabiSoundBank;
      if (sbApi?.needsCompatPrompt?.(parsed, file.name, bytes)) {
        const tryCompat = await inlineConfirm(i18nText("snd.compat_try_message"), {
          title: i18nText("snd.compat_try_title"),
          confirmText: i18nText("snd.compat_try_yes")
        });
        if (tryCompat) sbApi.applyForcedCompat(parsed, file.name, bytes.byteLength);
        else sbApi.forgetForcedCompat?.();
      } else if (!parsed.isMobibardCompatible) {
        sbApi?.forgetForcedCompat?.();
      }
      soundFont = parsed;
      soundFontIsDefault = false;
      sf2Name = file.name || "SoundBank";
      updateSoundFontUi();
      if (partSoundDialog?.open) {
        draftPartPresetKeys = normalizePresetKeyArray(draftPartPresetKeys || partPresetKeys);
        renderPartSoundRows();
        updateSoundPresetControls();
      }
      try {
        const meta = await persistManualSoundBankCache(bytes, file);
        if (meta && isGoogleConnected()) void syncManualSoundBankSelectionToGoogle(bytes);
      } catch (cacheErr) {
        console.warn("[Mobibard] Failed to cache selected sound bank.", cacheErr);
      }
    } catch (err) {
      soundFont = previousSoundFont;
      soundFontIsDefault = previousSoundFontIsDefault;
      sf2Name = previousSf2Name;
      if (sf2File) sf2File.value = "";
      if (!soundFont) {
        soundFontIsDefault = true;
        sf2Name = DEFAULT_SOUND_BANK_FILE_NAME;
        try { await loadDefaultSf2IfNeeded(); } catch (_) {}
      }
      updateSoundFontUi();
      showToast([i18nText("snd.load_soundbank"), shortError(err)].filter(Boolean).join(": "), "error");
    } finally {
      setSoundFontControlsBusy(false);
    }
  }

  async function ensureDefaultSoundFont() {
    if (defaultSoundFont) return defaultSoundFont;
    defaultSoundFont = await loadEmbeddedSoundBank({ clearBase64: true });
    return defaultSoundFont;
  }

  let soundStackChangeCount = 0;
  window.MobibardSoundStack?.onChange?.(() => {
    soundStackChangeCount += 1;
    // Fonts changed while playing: continue from the same spot with the new sound.
    if (soundStackChangeCount > 1) { try { stopMidiPreview(); restartPlaybackAfterSoundChange(); } catch (_) {} }
  });

  async function loadDefaultSf2IfNeeded() {
    try { await window.MobibardSoundStack?.ready?.(); } catch (_) {}
    const original = await ensureDefaultSoundFont();
    if (!soundFont) {
      soundFont = original;
      soundFontIsDefault = true;
      sf2Name = DEFAULT_SOUND_BANK_FILE_NAME;
    }
    updateSoundFontUi();
  }

  // While the sound dialog is open, playback keeps going and picks are heard right away.
  // Cancel / closing without "적용" puts the previous sounds back.
  let partSoundOriginalKeys = null;
  let partSoundCommitted = false;

  function livePreviewDraftPartSounds() {
    if (!isPlaying || !Array.isArray(draftPartPresetKeys)) return false;
    const next = normalizePresetKeyArray(draftPartPresetKeys);
    if (next.join("|") === normalizePresetKeyArray(partPresetKeys).join("|")) return true;
    partPresetKeys = next; notifyPartInstrumentsChanged();
    rebuildSchedulePreviewSilently();
    restartPlaybackAfterSoundChange();
    return true;
  }

  function revertLivePartSounds() {
    if (partSoundCommitted || !Array.isArray(partSoundOriginalKeys)) return;
    const original = normalizePresetKeyArray(partSoundOriginalKeys);
    partSoundOriginalKeys = null;
    if (original.join("|") === normalizePresetKeyArray(partPresetKeys).join("|")) return;
    partPresetKeys = original; notifyPartInstrumentsChanged();
    rebuildSchedulePreviewSilently();
    restartPlaybackAfterSoundChange();
  }

  async function openPartSoundDialog() {
    stopMidiPreview();
    partSoundOriginalKeys = normalizePresetKeyArray(partPresetKeys);
    partSoundCommitted = false;

    // 음색 파일을 읽지 못하더라도 설정 창 자체는 항상 연다.
    // 사용자는 이 창의 "불러오기" 버튼으로 SF2/SF3/DLS 파일을 교체할 수 있어야 한다.
    if (!soundFont) {
      updateSoundFontUi(i18nText("snd.reading_soundbank"));
      try {
        await loadDefaultSf2IfNeeded();
      } catch (_) {
        soundFont = null;
        soundFontIsDefault = true;
        sf2Name = DEFAULT_SOUND_BANK_FILE_NAME;
        updateSoundFontUi();
      }
    } else {
      updateSoundFontUi();
    }

    draftPartPresetKeys = normalizePresetKeyArray(partPresetKeys);
    draftPartPresetAuto = normalizePresetAutoArray(partPresetAuto);
    draftSoundPresetBaseId = findUserSoundPresetIdByKeys(draftPartPresetKeys);
    renderPartSoundRows();
    updateSoundPresetControls();
    if (partSoundDialog?.showModal) partSoundDialog.showModal();
    else showToast([i18nText("snd.ch_settings"), i18nText("cfg.browser_fail")].filter(Boolean).join(": "), "error");
  }

  async function previewPartPreset(key, partIndex = 0, triggerButton = null) {
    const button = triggerButton instanceof HTMLElement ? triggerButton : null;
    const originalText = button?.textContent || i18nText("ui.listen");
    try {
      if (!isPlaying || !partSoundDialog?.open) stopPlayback(false);
      stopMidiPreview();
      if (button) {
        button.disabled = true;
        button.textContent = i18nText("ui.play");
      }
      await loadDefaultSf2IfNeeded();
      const stackPick = findStackPresetByKey(key);
      const preset = stackPick ? stackPick.preset : findPresetByKey(key);
      if (!preset) throw new Error(i18nText("snd.find_sf2_preset_2"));
      const ctx = await ensureAudioContext();
      const notes = buildPartPresetPreviewNotes(preset, partIndex);
      const prepared = prepareNotes(ctx, stackPick ? stackPick.soundBank : soundFont, preset, notes);
      if (!prepared.length) throw new Error(i18nText("snd.find_preview_sf2"));
      const duration = notes.reduce((m, n) => Math.max(m, n.start + n.durationSec), 0);
      const gainScale = computeAutoGainScale(prepared, { windowStart: 0, windowEnd: duration });
      const result = schedulePreparedNotes(ctx, prepared, {
        baseTime: ctx.currentTime + 0.03,
        fromSec: 0,
        windowStart: 0,
        windowEnd: Math.max(0.5, duration + 0.1),
        destination: masterGain || ctx.destination,
        activeSources: midiPreviewSources,
        scheduledIds: new Set(),
        minLeadTime: 0.01,
        gainScale
      });
      const stopMs = Math.max(650, Math.min(6000, (result.maxEnd - ctx.currentTime + 0.25) * 1000));
      midiPreviewTimer = window.setTimeout(() => stopMidiPreview(), stopMs);
    } catch (err) {
      showToast([i18nText("snd.preview_fail"), shortError(err)].filter(Boolean).join(": "), "error");
    } finally {
      if (button) {
        window.setTimeout(() => {
          button.disabled = false;
          button.textContent = originalText;
        }, 350);
      }
    }
  }

  function buildPartPresetPreviewNotes(preset, partIndex = 0) {
    const part = clampInt(Number(partIndex) || 0, 0, PART_SLOT_MAX - 1);
    if (Number(preset?.bank) === 128) {
      return PART_PREVIEW_DRUM_NOTES.map((midi, i) => ({
        id: i,
        part,
        start: i * 0.18,
        durationSec: midi === 46 ? 0.2 : 0.13,
        midi,
        volume: midi === 42 ? 10 : 13
      }));
    }

    const range = getPresetPlayableRange(preset);
    const base = choosePreviewMelodyBaseMidi(range, PART_PREVIEW_MELODY_INTERVALS);
    let start = 0;
    return PART_PREVIEW_MELODY_INTERVALS.map((interval, i) => {
      const last = i === PART_PREVIEW_MELODY_INTERVALS.length - 1;
      const durationSec = last ? 0.34 : 0.18;
      const note = {
        id: i,
        part,
        start,
        durationSec,
        midi: clampInt(base + interval, range.min, range.max),
        volume: 13
      };
      start += last ? 0.34 : 0.2;
      return note;
    });
  }

  function getPresetPlayableRange(preset) {
    const regions = Array.isArray(preset?.regions) ? preset.regions : [];
    let min = 127;
    let max = 0;
    let found = false;
    for (const region of regions) {
      const keyRange = Array.isArray(region?.keyRange) ? region.keyRange : [0, 127];
      const lo = clampInt(Number(keyRange[0]), 0, 127);
      const hi = clampInt(Number(keyRange[1]), 0, 127);
      if (hi < lo) continue;
      min = Math.min(min, lo);
      max = Math.max(max, hi);
      found = true;
    }
    return found ? { min, max } : { min: 0, max: 127 };
  }

  function choosePreviewMelodyBaseMidi(range, intervals) {
    const min = clampInt(Number(range?.min), 0, 127);
    const max = clampInt(Number(range?.max), min, 127);
    const minInterval = Math.min(...intervals);
    const maxInterval = Math.max(...intervals);
    for (const base of [60, 48, 72, 36, 84, 24, 96]) {
      if (base + minInterval >= min && base + maxInterval <= max) return base;
    }
    const centered = Math.round((min + max - minInterval - maxInterval) / 2);
    return clampInt(centered, Math.max(0, min - minInterval), Math.min(127, max - maxInterval));
  }

  function applyPartSoundDialog() {
    if (!Array.isArray(draftPartPresetKeys)) draftPartPresetKeys = defaultPartPresetKeys();
    const next = normalizePresetKeyArray(draftPartPresetKeys);
    const alreadyLive = next.join("|") === normalizePresetKeyArray(partPresetKeys).join("|");
    partPresetKeys = next; notifyPartInstrumentsChanged();
    partPresetAuto = normalizePresetAutoArray(draftPartPresetAuto || partPresetAuto);
    savePartPresetAutoPrefs();
    partSoundCommitted = true;
    partSoundOriginalKeys = null;
    savePartSoundPrefs();
    updateSoundPresetControls();
    rebuildSchedulePreviewSilently();
    partSoundDialog?.close();
    if (!alreadyLive) restartPlaybackAfterSoundChange();
  }

  function renderPartSoundRows() {
    if (!partSoundRows) return;
    const presets = getPresetOptions();
    partSoundRows.innerHTML = "";
    if (!presets.length) {
      const empty = document.createElement("div");
      empty.className = "part-sound-empty";
      empty.textContent = soundFont ? i18nText("snd.find_any") : i18nText("snd.load_or_replace");
      partSoundRows.appendChild(empty);
      return;
    }

    for (let i = 0; i < partSlots(); i++) {
      const row = document.createElement("div");
      row.className = `part-sound-row part-${i}`;
      const label = document.createElement("label");
      label.className = "part-sound-label";
      label.htmlFor = `partSoundSelect${i}`;
      label.textContent = PART_LABELS[i] || i18nText("ui.numbered", [i + 1]);

      const select = document.createElement("select");
      select.id = `partSoundSelect${i}`;
      select.dataset.partPresetIndex = String(i);
      select.setAttribute("aria-label", i18nText("aria.sound", [PART_LABELS[i]]));
      const current = sanitizePresetKey(draftPartPresetKeys?.[i] || DEFAULT_PART_PRESET_KEY);
      const availableKeys = new Set(presets.map(p => p.key));
      const selectedKey = availableKeys.has(current) ? current : (availableKeys.has(DEFAULT_PART_PRESET_KEY) ? DEFAULT_PART_PRESET_KEY : presets[0].key);
      if (draftPartPresetKeys) draftPartPresetKeys[i] = selectedKey;
      const isAuto = Boolean((draftPartPresetAuto || partPresetAuto)[i]);
      // 맨 위 "자동 (지금 자동 소리)": 고르면 이 채널은 파일에 맞춘 자동 소리를 따른다.
      const autoKey = getAutoPartPresetKeys()[i];
      const autoPreset = presets.find(p => p.key === autoKey);
      const autoOption = document.createElement("option");
      autoOption.value = PART_PRESET_AUTO_VALUE;
      autoOption.textContent = i18nText("snd.auto_channel", [autoPreset ? autoPreset.label : autoKey]);
      autoOption.selected = isAuto;
      select.appendChild(autoOption);
      const optionGroups = new Map();
      for (const preset of presets) {
        const option = document.createElement("option");
        option.value = preset.key;
        option.textContent = preset.label;
        option.selected = !isAuto && preset.key === selectedKey;
        let parent = select;
        if (preset.group) {
          if (!optionGroups.has(preset.group)) {
            const optgroup = document.createElement("optgroup");
            optgroup.label = preset.group;
            select.appendChild(optgroup);
            optionGroups.set(preset.group, optgroup);
          }
          parent = optionGroups.get(preset.group);
        }
        parent.appendChild(option);
      }
      const previewButton = document.createElement("button");
      previewButton.className = "part-sound-preview-btn soft-tool-button";
      previewButton.type = "button";
      previewButton.textContent = i18nText("ui.listen");
      previewButton.setAttribute("aria-label", i18nText("aria.preview_selected_sound", [PART_LABELS[i]]));
      previewButton.addEventListener("click", (ev) => {
        ev.preventDefault();
        void previewPartPreset(selectedPartKey(), i, previewButton);
      });
      const selectedPartKey = () => (select.value === PART_PRESET_AUTO_VALUE ? getAutoPartPresetKeys()[i] : sanitizePresetKey(select.value));

      select.addEventListener("change", () => {
        if (!draftPartPresetKeys) draftPartPresetKeys = normalizePresetKeyArray(partPresetKeys);
        if (!draftPartPresetAuto) draftPartPresetAuto = normalizePresetAutoArray(partPresetAuto);
        draftPartPresetAuto[i] = select.value === PART_PRESET_AUTO_VALUE;
        draftPartPresetKeys[i] = selectedPartKey();
        updateSoundPresetControls();
        // Playing: switch the song's sound right away. Stopped: play the short sample phrase.
        if (!livePreviewDraftPartSounds()) void previewPartPreset(selectedPartKey(), i, previewButton);
      });

      // 자동으로 되돌리기: 이 채널을 "자동 (파일에 맞춘 소리)"로 돌린다(미리듣기 소리는 내지 않음).
      const resetButton = document.createElement("button");
      resetButton.className = "part-sound-reset-btn soft-tool-button";
      resetButton.type = "button";
      resetButton.textContent = "↺";
      resetButton.title = i18nText("snd.reset_auto");
      resetButton.setAttribute("aria-label", `${PART_LABELS[i]} · ${i18nText("snd.reset_auto")}`);
      const syncReset = () => { resetButton.disabled = select.value === PART_PRESET_AUTO_VALUE; };
      resetButton.addEventListener("click", (ev) => {
        ev.preventDefault();
        if (select.value === PART_PRESET_AUTO_VALUE) return;
        select.value = PART_PRESET_AUTO_VALUE;
        if (!draftPartPresetKeys) draftPartPresetKeys = normalizePresetKeyArray(partPresetKeys);
        if (!draftPartPresetAuto) draftPartPresetAuto = normalizePresetAutoArray(partPresetAuto);
        draftPartPresetAuto[i] = true;
        draftPartPresetKeys[i] = selectedPartKey();
        updateSoundPresetControls();
        livePreviewDraftPartSounds();
        syncReset();
      });
      select.addEventListener("change", syncReset);
      syncReset();

      const control = document.createElement("div");
      control.className = "part-sound-control";
      control.appendChild(select);
      control.appendChild(resetButton);
      control.appendChild(previewButton);

      row.appendChild(label);
      row.appendChild(control);
      partSoundRows.appendChild(row);
    }
  }

  // Presets of SoundFonts added in the shared list use "bank:preset@fontId".
  function parseStackPresetKey(value) {
    const m = String(value == null ? "" : value).trim().match(/^(\d{1,5}):(\d{1,3})@([A-Za-z0-9_-]+)$/);
    return m ? { bank: clampInt(Number(m[1]), 0, 16383), preset: clampInt(Number(m[2]), 0, 127), id: m[3] } : null;
  }

  function findStackPresetByKey(value) {
    const parsed = parseStackPresetKey(value);
    if (!parsed) return null;
    const bank = window.MobibardSoundStack?.banks?.find(item => item.stackId === parsed.id);
    const preset = bank?.presets?.find(p => Number(p.bank) === parsed.bank && Number(p.preset) === parsed.preset);
    return bank && preset ? { soundBank: bank, preset } : null;
  }

  function sanitizePresetKey(value) {
    const stackKey = parseStackPresetKey(value);
    if (stackKey) return `${stackKey.bank}:${stackKey.preset}@${stackKey.id}`;
    const text = String(value == null ? DEFAULT_PART_PRESET_KEY : value).trim();
    const m = text.match(/^(\d{1,5}):(\d{1,5})$/);
    if (!m) return DEFAULT_PART_PRESET_KEY;
    const bank = clampInt(Number(m[1]), 0, 16383);
    const preset = clampInt(Number(m[2]), 0, 127);
    return `${bank}:${preset}`;
  }

  function presetKey(preset) {
    return `${clampInt(Number(preset?.bank ?? 0), 0, 16383)}:${clampInt(Number(preset?.preset ?? 0), 0, 127)}`;
  }

  function getPresetOptions() {
    if (!soundFont || !Array.isArray(soundFont.presets)) return [];
    const seen = new Set();
    return soundFont.presets
      .filter(p => p && Array.isArray(p.regions) && p.regions.length && (typeof soundFont.hasAudiblePreset !== "function" || soundFont.hasAudiblePreset(p)))
      .slice()
      .sort((a, b) => (a.bank - b.bank) || (a.preset - b.preset) || String(a.name || "").localeCompare(String(b.name || "")))
      .filter(p => {
        const key = presetKey(p);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(p => ({ key: presetKey(p), label: formatPresetLabel(p) }))
      .concat(getStackPresetOptions());
  }

  // Instruments of the SoundFonts added in the SoundFont dialog, grouped by font name.
  function getStackPresetOptions() {
    const options = [];
    for (const bank of window.MobibardSoundStack?.banks || []) {
      const seen = new Set();
      (bank.presets || [])
        .filter(p => p && Array.isArray(p.regions) && p.regions.length && (typeof bank.hasAudiblePreset !== "function" || bank.hasAudiblePreset(p)))
        .slice()
        .sort((a, b) => (a.bank - b.bank) || (a.preset - b.preset))
        .forEach(p => {
          const key = `${presetKey(p)}@${bank.stackId}`;
          if (seen.has(key)) return;
          seen.add(key);
          options.push({ key, label: formatPresetLabel(p), group: bank.stackName || "SoundFont" });
        });
    }
    return options;
  }

  function formatPresetLabel(preset) {
    const bank = clampInt(Number(preset?.bank ?? 0), 0, 16383);
    const program = clampInt(Number(preset?.preset ?? 0), 0, 127);
    const name = String(preset?.name || i18nText("snd.unnamed_preset")).trim();
    const num = String(program + 1).padStart(3, "0");
    return bank === 0 ? `${num} ${name}` : `Bank ${bank} · ${num} ${name}`;
  }

  function findPresetByKey(key) {
    if (!soundFont) return null;
    const [bankText, presetText] = sanitizePresetKey(key).split(":");
    const bank = Number(bankText);
    const program = Number(presetText);
    return soundFont.presets.find(p => p.bank === bank && p.preset === program)
      || (bank === 0 ? soundFont.findPreset(program) : null)
      || null;
  }

  // Shared SoundFont list: ask the user's fonts (top = highest priority) for the MobiBard instrument this part
  // uses; when none of them has it, the bundled bank / current default handling stays in charge.
  function getPartBankPreset(partIndex) {
    const ownKey = (previewPartPresetKeys || partPresetKeys)[clampInt(Number(partIndex), 0, PART_SLOT_MAX - 1)];
    const chosen = findStackPresetByKey(ownKey);
    if (chosen) return chosen;
    const base = getPartPreset(partIndex);
    if (!base) return null;
    const stack = window.MobibardSoundStack;
    if (stack?.banks?.length && soundFontUsesMobibardMapping()) {
      const key = (previewPartPresetKeys || partPresetKeys)[clampInt(Number(partIndex), 0, PART_SLOT_MAX - 1)] || DEFAULT_PART_PRESET_KEY;
      const m = /^(\d+):(\d+)$/.exec(String(key));
      if (m && Number(m[1]) === 0 && Number(m[2]) <= 13) {
        const picked = stack.pick({ targetPreset: Number(m[2]) });
        if (picked?.preset && picked?.soundBank) return { soundBank: picked.soundBank, preset: picked.preset };
      }
    }
    return { soundBank: soundFont, preset: base };
  }

  function getPartPreset(partIndex) {
    const key = (previewPartPresetKeys || partPresetKeys)[clampInt(Number(partIndex), 0, PART_SLOT_MAX - 1)] || DEFAULT_PART_PRESET_KEY;
    return findPresetByKey(key) || soundFont?.findPreset(0) || soundFont?.presets?.[0] || null;
  }

  function computeAutoGainScale(prepared, options = {}) {
    const list = Array.isArray(prepared) ? prepared : [];
    if (!list.length) return 1;
    const windowStart = Number.isFinite(Number(options.windowStart)) ? Number(options.windowStart) : 0;
    const windowEnd = Number.isFinite(Number(options.windowEnd)) ? Number(options.windowEnd) : Infinity;
    const events = [];
    for (const n of list) {
      const start = Number(n?.start);
      const end = Number(n?.noteEnd ?? (Number(n?.start) + Number(n?.durationSec || 0)));
      const gain = Math.max(0, Number(n?.gainValue) || 0);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= windowStart || start >= windowEnd || gain <= 0) continue;
      events.push({ t: Math.max(start, windowStart), deltaCount: 1 });
      events.push({ t: Math.min(end, windowEnd), deltaCount: -1 });
    }
    if (!events.length) return 1;
    events.sort((a, b) => a.t - b.t || a.deltaCount - b.deltaCount);
    let simultaneous = 0;
    let peakSimultaneous = 0;
    for (const ev of events) {
      simultaneous += ev.deltaCount;
      if (simultaneous > peakSimultaneous) peakSimultaneous = simultaneous;
    }
    if (peakSimultaneous <= 3) return 1;

    // 1~3개 동시 발음은 원음을 유지하고, 4개 이상부터만 완만하게 낮춘다.
    const scale = Math.sqrt(3 / peakSimultaneous);
    return Math.max(0.35, Math.min(1, scale));
  }

  function prepareNotesWithPartPresets(ctx, notes) {
    const prepared = [];
    const list = Array.isArray(notes) ? notes : [];
    for (let part = 0; part < PART_SLOT_MAX; part++) {
      // 음소거 채널도 미리 준비한다. 재생 중 음소거 해제 시 재스케줄 없이 즉시 소리가 나야 한다.
      const partNotes = list.filter(n => Number(n.part) === part);
      if (!partNotes.length) continue;
      const bankPreset = getPartBankPreset(part);
      if (!bankPreset) continue;
      prepared.push(...prepareNotes(ctx, bankPreset.soundBank, bankPreset.preset, partNotes));
    }
    prepared.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi);
    for (let i = 0; i < prepared.length; i++) prepared[i].id = i;
    return prepared;
  }


  function prepareOriginalMidiNotes(ctx, notes) {
    const prepared = [];
    const byPreset = new Map();
    for (const note of (Array.isArray(notes) ? notes : [])) {
      const part = clampInt(Number(note?.part ?? note?.channel ?? 0), 0, PART_SLOT_MAX - 1);
      if (partMuteStates[part]) continue;
      const resolved = resolvePreviewPreset(note);
      if (!resolved?.preset || !resolved?.soundBank) continue;
      const sourceTag = resolved.soundBank === soundFont ? "selected" : (resolved.soundBank === defaultSoundFont ? "default" : `stack${resolved.soundBank?.stackId || ""}`);
      const key = `${sourceTag}:${resolved.preset.bank}:${resolved.preset.preset}:${note.isBeat ? 1 : 0}`;
      if (!byPreset.has(key)) byPreset.set(key, { ...resolved, notes: [] });
      byPreset.get(key).notes.push({ ...note, part });
    }
    for (const item of byPreset.values()) {
      if (item.isDrum) {
        prepared.push(...prepareDrumNotes(
          ctx,
          item.soundBank,
          item.preset,
          item.notes,
          item.fallbackSoundBank,
          item.fallbackPreset
        ));
      } else {
        prepared.push(...prepareNotes(ctx, item.soundBank, item.preset, item.notes));
      }
    }
    prepared.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi);
    for (let index = 0; index < prepared.length; index++) prepared[index].id = index;
    return prepared;
  }

  function buildTemporalIndex(items) {
    const list = Array.from(items || []).slice().sort((a, b) => (Number(a?.start) || 0) - (Number(b?.start) || 0));
    const starts = new Array(list.length);
    const prefixMaxEnd = new Array(list.length);
    let maxEnd = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < list.length; i++) {
      const start = Math.max(0, Number(list[i]?.start) || 0);
      const end = start + Math.max(0, Number(list[i]?.durationSec) || 0);
      starts[i] = start;
      maxEnd = Math.max(maxEnd, end);
      prefixMaxEnd[i] = maxEnd;
    }
    return { list, starts, prefixMaxEnd };
  }

  function firstTemporalOverlapIndex(index, windowStart) {
    const prefix = index?.prefixMaxEnd || [];
    const target = Number(windowStart) || 0;
    let lo = 0;
    let hi = prefix.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (prefix[mid] >= target - 0.0000001) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  function firstTemporalStartAtOrAfter(index, windowEnd) {
    const starts = index?.starts || [];
    const target = Number(windowEnd) || 0;
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] >= target - 0.0000001) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  function temporalWindow(index, windowStart, windowEnd) {
    if (!index?.list?.length) return { list: [], start: 0, end: 0 };
    const start = firstTemporalOverlapIndex(index, windowStart);
    const end = firstTemporalStartAtOrAfter(index, windowEnd);
    return { list: index.list, start, end: Math.max(start, end) };
  }

  function ensureScheduleTemporalIndexes() {
    if (scheduleTemporalIndexVersion === scheduleCacheVersion) {
      return { notes: scheduleNoteTemporalIndex, rests: scheduleRestTemporalIndex };
    }
    scheduleTemporalIndexVersion = scheduleCacheVersion;
    scheduleNoteTemporalIndex = buildTemporalIndex(scheduleCache?.notes || []);
    scheduleRestTemporalIndex = buildTemporalIndex(scheduleCache?.rests || []);
    return { notes: scheduleNoteTemporalIndex, rests: scheduleRestTemporalIndex };
  }

  function rebuildPreparedPlaybackIndex() {
    preparedPlaybackPrefixMaxEnd = new Array(preparedNotes.length);
    let maxEnd = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < preparedNotes.length; i++) {
      maxEnd = Math.max(maxEnd, Number(preparedNotes[i]?.noteEnd) || Number(preparedNotes[i]?.start) || 0);
      preparedPlaybackPrefixMaxEnd[i] = maxEnd;
    }
  }

  function findFirstPreparedOverlapIndex(time) {
    const target = Math.max(0, Number(time) || 0);
    let lo = 0;
    let hi = preparedPlaybackPrefixMaxEnd.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (preparedPlaybackPrefixMaxEnd[mid] > target + 0.0001) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  function preparePlaybackNotes(ctx, notes) {
    return playbackMidiOriginalOverride
      ? prepareOriginalMidiNotes(ctx, notes)
      : prepareNotesWithPartPresets(ctx, notes);
  }

  function areAllScheduledNotesMuted(notes) {
    const list = Array.isArray(notes) ? notes : [];
    return list.length > 0 && list.every(n => {
      const part = clampInt(Number(n?.part ?? 0), 0, PART_SLOT_MAX - 1);
      return Boolean(partMuteStates[part]);
    });
  }

  async function playFromCurrent() {
    try {
      stopMidiPreview();
      stopPlayback(false);
      cancelScheduledEditorDerivedRefresh();
      await loadDefaultSf2IfNeeded();
      scheduleCache = createScheduleFromEditor();
      scheduleCacheVersion++;
      updateTempoMarkers(scheduleCache.tempoMarkers, scheduleCache.duration);
      requestTimelineActivityRefresh(true);
      if (scheduleCache.notes.length === 0) throw new Error(i18nText("mml.no_notes"));
      if (currentOffset >= scheduleCache.duration - 0.05) currentOffset = 0;
      const ctx = await ensureAudioContext();
      if (!soundFont.presets?.length) throw new Error(i18nText("snd.find_avail"));
      preparedNotes = preparePlaybackNotes(ctx, scheduleCache.notes);
      rebuildPreparedPlaybackIndex();
      playbackScheduleCursor = findFirstPreparedOverlapIndex(currentOffset);
      playbackAutoGainScale = computeAutoGainScale(preparedNotes, { windowStart: 0, windowEnd: scheduleCache.duration || 0 });
      const allScheduledNotesMuted = areAllScheduledNotesMuted(scheduleCache.notes);
      if (preparedNotes.length === 0 && !allScheduledNotesMuted) throw new Error(i18nText("mml.no_audible"));

      const baseTime = ctx.currentTime + PLAY_START_DELAY;
      activeSources = [];
      scheduledNoteIds = new Set();
      playContextStart = baseTime;
      playOffsetStart = currentOffset;
      isPlaying = true;
      updatePlayButton();
      updateProgressUi(currentOffset, scheduleCache.duration);
      schedulePlaybackWindow();
      startProgressLoop();
    } catch (err) {
      stopPlayback(false);
      showToast([i18nText("play.fail"), shortError(err)].filter(Boolean).join(": "), "error");
    }
  }

  function schedulePlaybackWindow() {
    if (!isPlaying || !audioCtx || !scheduleCache) return;
    if (schedulerTimer) clearTimeout(schedulerTimer);

    const nowOffset = getCurrentPlaybackOffset();
    const duration = scheduleCache.duration || 0;
    if (duration > 0 && nowOffset >= duration - 0.01) {
      finishPlayback();
      return;
    }

    const windowStart = Math.max(playOffsetStart, nowOffset - 0.03);
    const windowEnd = Math.min(duration, nowOffset + SCHEDULE_AHEAD_SEC * playbackSpeed);
    const scheduled = schedulePreparedNotes(audioCtx, preparedNotes, {
      baseTime: playContextStart,
      fromSec: playOffsetStart,
      playbackSpeed,
      windowStart,
      windowEnd,
      startIndex: playbackScheduleCursor,
      destination: masterGain || audioCtx.destination,
      destinationsByPart: partPlaybackGains,
      activeSources,
      scheduledIds: scheduledNoteIds,
      minLeadTime: 0.018,
      gainScale: playbackAutoGainScale
    });
    if (Number.isInteger(scheduled?.nextIndex)) playbackScheduleCursor = scheduled.nextIndex;

    schedulerTimer = setTimeout(schedulePlaybackWindow, SCHEDULE_INTERVAL_MS);
  }

  function invalidateEditorDerivedState() {
    editorContentVersion++;
    scheduleTemporalIndexVersion = -1;
    pianoRollTempoMapCacheVersion = -1;
    editorAnalysisCache = {
      source: "",
      parts: null,
      parsed: null,
      schedule: null,
      volumeCounts: null
    };
    if (!playbackSourceOverride) playbackAnalysisCache = { source: "", schedule: null };
    mainHighlightRenderSignature = "";
    partHighlightRenderSignatures = Array.from({ length: PART_SLOT_MAX }, () => "");
  }

  function getEditorDerivedState({ needSchedule = false, needVolumeCounts = false } = {}) {
    const source = normalizeMmlForDisplay(mainMml?.value || "");
    if (editorAnalysisCache.source !== source) {
      editorAnalysisCache = {
        source,
        parts: null,
        parsed: null,
        schedule: null,
        volumeCounts: null
      };
    }

    if (!editorAnalysisCache.parts) {
      const parts = splitMmlParts(source).slice(0, partSlots()).map(normalizePartText);
      while (parts.length < partSlots()) parts.push("");
      editorAnalysisCache.parts = parts;
    }

    if ((needSchedule || needVolumeCounts) && !editorAnalysisCache.parsed) {
      editorAnalysisCache.parsed = parseMabinogiMml(source);
    }

    if (needSchedule && !editorAnalysisCache.schedule) {
      const scheduled = buildSchedule(editorAnalysisCache.parsed);
      const noteDuration = (scheduled.notes || []).reduce((m, n) => Math.max(m, n.start + n.durationSec), 0);
      const restDuration = (scheduled.rests || []).reduce((m, r) => Math.max(m, r.start + r.durationSec), 0);
      const duration = Math.max(Number(scheduled.duration) || 0, noteDuration, restDuration);
      editorAnalysisCache.schedule = { ...scheduled, duration };
    }

    if (needVolumeCounts && !editorAnalysisCache.volumeCounts) {
      const counts = Array(16).fill(0);
      for (const part of (editorAnalysisCache.parsed?.parts || [])) {
        for (const note of (part.notes || [])) {
          const volume = clampInt(Number(note.volume ?? 8), 0, 15);
          counts[volume]++;
        }
      }
      editorAnalysisCache.volumeCounts = counts;
    }

    return editorAnalysisCache;
  }

  let audioOggExportBusy = false;

  function defaultAudioSaveFileName() {
    const source = String(defaultLocalSaveFileName() || "mobibard-player.txt");
    return source.replace(/\.[^.]+$/, "") + ".ogg";
  }

  async function exportCurrentMmlAudioOgg() {
    if (audioOggExportBusy) return false;
    const exporter = window.MobibardAudioExport;
    if (!exporter?.renderAndDownloadOgg) {
      showToast(i18nText("audio.export_failed"), "error");
      return false;
    }

    audioOggExportBusy = true;
    const oldText = audioSaveBtn?.textContent || "";
    // The audio button now lives inside the 저장 menu; show progress on the menu button too.
    const saveMenuButton = $("saveMenuButton");
    if (saveMenuButton) {
      saveMenuButton.dataset.busy = "1";
      saveMenuButton.textContent = i18nText("audio.exporting_ogg");
    }
    if (audioSaveBtn) {
      audioSaveBtn.disabled = true;
      audioSaveBtn.textContent = i18nText("audio.exporting_ogg");
    }
    showToast(i18nText("audio.exporting_ogg"), "info");

    try {
      await loadDefaultSf2IfNeeded();
      normalizeTextareaCommands(mainMml);
      const schedule = getEditorDerivedState({ needSchedule: true }).schedule;
      const duration = Math.max(0, Number(schedule?.duration) || 0);
      if (!schedule || !(schedule.notes || []).length || duration <= 0) {
        throw new Error(i18nText("mml.no_notes"));
      }

      await exporter.renderAndDownloadOgg({
        fileName: defaultAudioSaveFileName(),
        durationSec: duration,
        tailSec: 0.18,
        vbrQuality: 5,
        render: async (context) => {
          const prepared = prepareNotesWithPartPresets(context, schedule.notes || []);
          if (!prepared.length) throw new Error(i18nText("mml.no_audible"));
          const gainScale = computeAutoGainScale(prepared, { windowStart: 0, windowEnd: duration });
          const master = context.createGain();
          master.gain.value = 1;
          master.connect(context.destination);
          // Attach notes window by window during rendering (see MobibardAudioExport.scheduleInWindows).
          const baseTime = 0.01;
          const scheduledIds = new Set();
          const activeSources = [];
          let startIndex = 0;
          const scheduleSongWindow = (fromSec, toSec) => {
            const result = schedulePreparedNotes(context, prepared, {
              baseTime,
              fromSec: 0,
              windowStart: Math.max(0, fromSec - baseTime),
              windowEnd: Number.isFinite(toSec) ? Math.min(duration + 0.001, toSec - baseTime) : duration + 0.001,
              destination: master,
              minLeadTime: 0.005,
              playbackSpeed: 1,
              gainScale,
              scheduledIds,
              activeSources,
              startIndex,
            });
            if (Number.isFinite(result?.nextIndex)) startIndex = result.nextIndex;
          };
          if (typeof exporter.scheduleInWindows === "function") {
            exporter.scheduleInWindows(context, { durationSec: duration + baseTime, schedule: scheduleSongWindow });
          } else {
            scheduleSongWindow(0, Infinity);
          }
        },
      });
      showToast(i18nText("audio.export_done"));
      return true;
    } catch (error) {
      console.error("OGG audio export failed", error);
      showToast(`${i18nText("audio.export_failed")} ${shortError(error)}`.trim(), "error");
      return false;
    } finally {
      audioOggExportBusy = false;
      if (audioSaveBtn) {
        audioSaveBtn.disabled = false;
        audioSaveBtn.textContent = oldText || i18nText("audio.export_ogg");
      }
      if (saveMenuButton) {
        delete saveMenuButton.dataset.busy;
        saveMenuButton.textContent = i18nText("ui.save");
      }
    }
  }

  // 저장 > MIDI 저장: the visible (optimized) MML as a standard MIDI file. Each part gets the
  // instrument chosen for playback; MobiBard default presets are mapped to GM programs.
  async function saveMidiFile() {
    const midiApi = window.MabiMmlMidi;
    if (!midiApi) {
      showToast(i18nText("file.save_midi_failed"), "error");
      return false;
    }
    let text = "";
    try {
      text = getFullMmlForExport().text;
    } catch (err) {
      showToast([i18nText("file.save_midi_failed"), i18nText("mml.optimize_error_detail", [shortError(err)])].filter(Boolean).join(": "), "error");
      return false;
    }
    if (!String(text || "").trim()) {
      showToast([i18nText("file.save_midi_failed"), i18nText("mml.empty")].filter(Boolean).join(": "), "error");
      return false;
    }
    try {
      const instruments = Array.from({ length: PART_SLOT_MAX }, (_, index) => {
        const [bank, program] = sanitizePresetKey(partPresetKeys[index] || DEFAULT_PART_PRESET_KEY).split(":").map(Number);
        return { bank, program };
      });
      const partNames = Array.from({ length: PART_SLOT_MAX }, (_, index) => PART_LABELS[index]);
      const fileName = midiApi.midiFileName(defaultLocalSaveFileName());
      const { bytes } = midiApi.buildMidiFromMml(text, {
        title: fileName.replace(/\.mid$/i, ""),
        instruments,
        embeddedDefault: !soundFont || Boolean(soundFont.isEmbeddedDefault),
        partNames,
        maxParts: PART_SLOT_MAX,
      });
      const saved = await midiApi.saveMidiBytes(bytes, fileName, { description: "MIDI" });
      if (saved) showToast(i18nText("file.saved_midi"), "success");
      return saved;
    } catch (err) {
      showToast(err?.code === "no-notes"
        ? [i18nText("file.save_midi_failed"), i18nText("mml.empty")].filter(Boolean).join(": ")
        : [i18nText("file.save_midi_failed"), shortError(err)].filter(Boolean).join(": "), "error");
      return false;
    }
  }

  function createScheduleFromEditor() {
    if (playbackMidiOriginalOverride) {
      const originalSchedule = getPlayerUiOriginalMidiSchedule();
      if (!originalSchedule) throw new Error(i18nText("midi.err_no_preview_notes"));
      return originalSchedule;
    }
    if (!playbackSourceOverride) {
      normalizeTextareaCommands(mainMml);
      return getEditorDerivedState({ needSchedule: true }).schedule;
    }

    const source = normalizeMmlForDisplay(playbackSourceOverride);
    if (playbackAnalysisCache.source !== source || !playbackAnalysisCache.schedule) {
      const parsed = parseMabinogiMml(source);
      const scheduled = buildSchedule(parsed);
      const noteDuration = (scheduled.notes || []).reduce((max, note) => Math.max(max, Number(note.start) + Number(note.durationSec || 0)), 0);
      const restDuration = (scheduled.rests || []).reduce((max, rest) => Math.max(max, Number(rest.start) + Number(rest.durationSec || 0)), 0);
      const duration = Math.max(Number(scheduled.duration) || 0, noteDuration, restDuration);
      playbackAnalysisCache = { source, schedule: { ...scheduled, duration } };
    }
    return playbackAnalysisCache.schedule;
  }

  function stopPlayback(updateOffset = true) {
    stopSeekPreviewAudio();
    for (const t of activeTimers) clearTimeout(t);
    activeTimers = [];
    if (schedulerTimer) clearTimeout(schedulerTimer);
    schedulerTimer = 0;
    if (seekRestartTimer) clearTimeout(seekRestartTimer);
    seekRestartTimer = 0;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (audioCtx && isPlaying && updateOffset) currentOffset = getCurrentPlaybackOffset();
    const stopAt = audioCtx?.currentTime || 0;
    for (const item of activeSources) {
      const gainParam = item?.gain?.gain;
      if (audioCtx && gainParam) {
        const fadeEnd = stopAt + 0.012;
        try {
          if (typeof gainParam.cancelAndHoldAtTime === "function") gainParam.cancelAndHoldAtTime(stopAt);
          else gainParam.cancelScheduledValues(stopAt);
          gainParam.linearRampToValueAtTime(0.0001, fadeEnd);
        } catch {}
        try { item.source.stop(fadeEnd + 0.004); } catch {}
      } else {
        try { item.source.stop(); } catch {}
      }
    }
    activeSources = [];
    preparedPlaybackPrefixMaxEnd = [];
    playbackScheduleCursor = 0;
    scheduledNoteIds = new Set();
    playbackAutoGainScale = 1;
    isPlaying = false;
    updatePlayButton();
    if (scheduleCache) updateProgressUi(currentOffset, scheduleCache.duration);
  }

  function finishPlayback() {
    const shouldLoop = Boolean(loopPlayback?.checked) && Boolean(scheduleCache?.duration);
    stopPlayback(false);
    if (shouldLoop) {
      currentOffset = 0;
      updateProgressUi(0, scheduleCache?.duration || 0);
      setTimeout(() => {
        if (loopPlayback?.checked) void playFromCurrent();
      }, 20);
      return;
    }
    currentOffset = scheduleCache?.duration || 0;
    updateProgressUi(currentOffset, scheduleCache?.duration || 0);
  }

  async function rewindToStart() {
    const wasPlaying = isPlaying;
    stopPlayback(false);
    currentOffset = 0;
    const duration = scheduleCache?.duration || Number(progressSlider.max) || 0;
    updateProgressUi(0, duration);
    if (wasPlaying) await playFromCurrent();
  }

  function quantizePlaybackTime(value) {
    return Math.round(Math.max(0, Number(value) || 0) * 100) / 100;
  }

  function stopSeekPreviewSources() {
    const stopAt = audioCtx?.currentTime || 0;
    for (const item of seekPreviewSources) {
      try {
        const gainParam = item?.gain?.gain;
        if (audioCtx && gainParam) {
          gainParam.cancelScheduledValues(stopAt);
          gainParam.setTargetAtTime(0.0001, stopAt, 0.008);
          item.source.stop(stopAt + 0.035);
        } else {
          item?.source?.stop?.();
        }
      } catch (_) {}
    }
    seekPreviewSources = [];
  }

  function stopSeekPreviewAudio() {
    if (seekPreviewTimer) clearTimeout(seekPreviewTimer);
    seekPreviewTimer = 0;
    seekPreviewToken++;
    stopSeekPreviewSources();
  }

  function queueSeekPreview(offset) {
    if (isPlaying) return;
    const bucket = Math.round(Math.max(0, Number(offset) || 0) * 24);
    if (bucket === seekPreviewLastBucket) return;
    seekPreviewLastBucket = bucket;
    if (seekPreviewTimer) clearTimeout(seekPreviewTimer);
    const token = ++seekPreviewToken;
    seekPreviewTimer = setTimeout(() => {
      seekPreviewTimer = 0;
      void auditionSeekPosition(offset, token);
    }, 34);
  }

  async function auditionSeekPosition(offset, token) {
    try {
      await loadDefaultSf2IfNeeded();
      if (token !== seekPreviewToken || isPlaying) return;
      const ctx = await ensureAudioContext();
      if (token !== seekPreviewToken || isPlaying || !soundFont?.presets?.length) return;
      if (!scheduleCache) {
        scheduleCache = createScheduleFromEditor();
        scheduleCacheVersion++;
        requestTimelineActivityRefresh(true);
      }
      const time = Math.max(0, Number(offset) || 0);
      const noteIndex = ensureScheduleTemporalIndexes().notes;
      const activeWindow = temporalWindow(noteIndex, time - 0.025, time + 0.0451);
      let candidates = [];
      for (let index = activeWindow.start; index < activeWindow.end; index++) {
        const note = activeWindow.list[index];
        const part = clampInt(Number(note?.part ?? 0), 0, PART_SLOT_MAX - 1);
        if (partMuteStates[part] || Number(note?.volume ?? 0) <= 0) continue;
        const start = Math.max(0, Number(note?.start) || 0);
        const end = start + Math.max(0, Number(note?.durationSec) || 0);
        if (start <= time + 0.045 && end >= time - 0.025) candidates.push(note);
      }
      if (!candidates.length) {
        const futureWindow = temporalWindow(noteIndex, time - 0.000001, time + 0.1201);
        for (let index = futureWindow.start; index < futureWindow.end; index++) {
          const note = futureWindow.list[index];
          const part = clampInt(Number(note?.part ?? 0), 0, PART_SLOT_MAX - 1);
          const start = Math.max(0, Number(note?.start) || 0);
          if (!partMuteStates[part] && Number(note?.volume ?? 0) > 0 && start >= time && start <= time + 0.12) candidates.push(note);
        }
      }
      candidates.sort((a, b) => Math.abs((Number(a.start) || 0) - time) - Math.abs((Number(b.start) || 0) - time));
      const unique = [];
      const seen = new Set();
      for (const note of candidates) {
        const key = `${Number(note?.part) || 0}:${Number(note?.midi) || 0}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(note);
        if (unique.length >= 10) break;
      }
      if (!unique.length || token !== seekPreviewToken) return;
      const previewNotes = unique.map((note, index) => ({
        ...note,
        id: index,
        start: 0,
        durationSec: Math.max(0.08, Math.min(0.18, Number(note?.durationSec) || 0.12))
      }));
      const prepared = preparePlaybackNotes(ctx, previewNotes);
      if (!prepared.length || token !== seekPreviewToken) return;
      stopSeekPreviewSources();
      const seekPreviewResult = schedulePreparedNotes(ctx, prepared, {
        baseTime: ctx.currentTime + 0.012,
        fromSec: 0,
        playbackSpeed: 1,
        windowStart: 0,
        windowEnd: 0.2,
        destination: masterGain || ctx.destination,
        destinationsByPart: partPlaybackGains,
        activeSources: seekPreviewSources,
        minLeadTime: 0.008,
        gainScale: 0.58
      });
      if (seekPreviewResult?.count) {
        window.dispatchEvent(new CustomEvent("mobibard:seek-audition", {
          detail: { offset: time, noteCount: seekPreviewResult.count }
        }));
      }
    } catch (_) {}
  }

  function resetPlaybackTimelineForNewContext() {
    // A newly loaded/restored state is a new playback context. Do not carry the
    // previous song's seek position or pending seek-preview state forward.
    if (seekRestartTimer) clearTimeout(seekRestartTimer);
    seekRestartTimer = 0;
    stopSeekPreviewAudio();
    seekPreviewLastBucket = -1;
    isSeeking = false;
    if (isPlaying) stopPlayback(false);
    currentOffset = 0;
    playOffsetStart = 0;
    playContextStart = 0;
    playbackScheduleCursor = 0;
    clearPlaybackCodeHighlight();
    const duration = Math.max(0, Number(scheduleCache?.duration) || Number(progressSlider?.max) || 0);
    updateProgressUi(0, duration);
  }

  // source-baseline is also consumed by the layout shell in a separate IIFE.
  // Keep playback reset in the player-app scope and run it in capture phase so
  // every new source (local file, Drive, paste, etc.) is reset before the
  // layout shell starts applying the new MML.
  window.addEventListener("mobibard:source-baseline", event => {
    if (event?.detail?.newSource === true) resetPlaybackTimelineForNewContext();
  }, true);
  window.addEventListener("mobibard:playback-context-reset", () => {
    resetPlaybackTimelineForNewContext();
  }, true);

  function handleSeekInput(restart) {
    const duration = scheduleCache?.duration || Number(progressSlider.max) || 0;
    currentOffset = Math.max(0, Math.min(duration, quantizePlaybackTime(progressSlider.value)));
    updateProgressUi(currentOffset, duration);
    if (restart) stopSeekPreviewAudio();
    else queueSeekPreview(currentOffset);
    if (restart && isPlaying) {
      clearTimeout(seekRestartTimer);
      const seekTo = currentOffset;
      seekRestartTimer = setTimeout(() => {
        currentOffset = seekTo;
        void playFromCurrent();
      }, 10);
    }
  }

  function startProgressLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    const tick = () => {
      if (!isPlaying) return;
      const duration = scheduleCache?.duration || 0;
      if (!isSeeking) currentOffset = getCurrentPlaybackOffset();
      if (duration > 0) {
        if (!isSeeking) updateProgressUi(currentOffset, duration);
        if (currentOffset >= duration - 0.01) {
          finishPlayback();
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function getCurrentPlaybackOffset() {
    if (!audioCtx || !isPlaying) return currentOffset;
    if (audioCtx.currentTime < playContextStart) return playOffsetStart;
    const elapsed = Math.max(0, audioCtx.currentTime - playContextStart) * playbackSpeed;
    const duration = scheduleCache?.duration || Infinity;
    return Math.max(0, Math.min(duration, playOffsetStart + elapsed));
  }

  function getTimelineActivityIntervals() {
    if (timelineActivityIntervalsVersion === scheduleCacheVersion) return timelineActivityIntervals;
    timelineActivityIntervalsVersion = scheduleCacheVersion;
    timelineActivityIntervals = Array.from({ length: PART_SLOT_MAX }, () => []);

    const notes = Array.isArray(scheduleCache?.notes) ? scheduleCache.notes : [];
    for (const note of notes) {
      const part = clampInt(Number(note?.part ?? 0), 0, PART_SLOT_MAX - 1);
      const volume = Number(note?.volume ?? 0);
      if (!(volume > 0)) continue;
      const start = Math.max(0, Number(note?.start) || 0);
      const duration = Math.max(0, Number(note?.durationSec) || 0);
      if (!(duration > 0)) continue;
      const midi = Math.max(0, Math.min(127, Math.round(Number(note?.midi) || 60)));
      timelineActivityIntervals[part].push({ start, end: start + duration, midi });
    }

    // Notes are drawn at their pitch height; touching notes of the same pitch are merged.
    let minMidi = Infinity;
    let maxMidi = -Infinity;
    const mergeGapSec = 0.004;
    for (let part = 0; part < PART_SLOT_MAX; part++) {
      const source = timelineActivityIntervals[part];
      source.sort((a, b) => a.midi - b.midi || a.start - b.start || a.end - b.end);
      const merged = [];
      for (const interval of source) {
        if (interval.midi < minMidi) minMidi = interval.midi;
        if (interval.midi > maxMidi) maxMidi = interval.midi;
        const previous = merged[merged.length - 1];
        if (previous && previous.midi === interval.midi && interval.start <= previous.end + mergeGapSec) {
          if (interval.end > previous.end) previous.end = interval.end;
        } else {
          merged.push({ start: interval.start, end: interval.end, midi: interval.midi });
        }
      }
      timelineActivityIntervals[part] = merged;
    }
    timelineActivityIntervals.minMidi = Number.isFinite(minMidi) ? minMidi : 60;
    timelineActivityIntervals.maxMidi = Number.isFinite(maxMidi) ? maxMidi : 72;
    return timelineActivityIntervals;
  }

  function timelinePartColor(part) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(`--part${part % PART_SLOT_MAX}`).trim();
    return raw || ["#dc2626", "#16a34a", "#2563eb", "#b58105", "#0891b2", "#c026d3"][part % 6];
  }

  function renderTimelineActivity(force = false) {
    if (!(timelineActivityCanvas instanceof HTMLCanvasElement)) return;
    const rect = timelineActivityCanvas.getBoundingClientRect();
    const cssWidth = Math.max(1, rect.width || timelineActivityCanvas.clientWidth || 1);
    const cssHeight = Math.max(1, rect.height || timelineActivityCanvas.clientHeight || 1);
    const dpr = Math.max(1, Math.min(3, Number(window.devicePixelRatio) || 1));
    const duration = Math.max(0, Number(scheduleCache?.duration) || Number(progressSlider?.max) || 0);
    const theme = document.documentElement.dataset.theme || "light";
    const muteSignature = partMuteStates.map(value => value ? "1" : "0").join("");
    const signature = `${scheduleCacheVersion}|${Math.round(cssWidth)}x${Math.round(cssHeight)}|${duration.toFixed(4)}|${theme}|${muteSignature}|${dpr}`;
    if (!force && signature === timelineActivityRenderSignature) return;
    timelineActivityRenderSignature = signature;

    const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
    const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
    if (timelineActivityCanvas.width !== pixelWidth) timelineActivityCanvas.width = pixelWidth;
    if (timelineActivityCanvas.height !== pixelHeight) timelineActivityCanvas.height = pixelHeight;
    const ctx = timelineActivityCanvas.getContext("2d", { alpha: true });
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    if (!(duration > 0)) return;

    // Notes are placed by pitch (high notes on top) instead of one fixed lane per part.
    const intervalsByPart = getTimelineActivityIntervals();
    const lowMidi = intervalsByPart.minMidi;
    const highMidi = Math.max(lowMidi + 12, intervalsByPart.maxMidi);
    const padY = 2;
    const usable = Math.max(4, cssHeight - padY * 2);
    const step = usable / (highMidi - lowMidi + 1);
    const lineWidth = Math.max(1.2, Math.min(2.4, step * 1.2));
    const pixelMergeGap = 0.85;

    ctx.lineCap = "butt";
    for (let part = 0; part < PART_SLOT_MAX; part++) {
      const intervals = intervalsByPart[part] || [];
      if (!intervals.length) continue;
      ctx.strokeStyle = timelinePartColor(part);
      ctx.globalAlpha = partMuteStates[part] ? 0.24 : 0.9;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();

      let pendingStart = -1;
      let pendingEnd = -1;
      let pendingY = 0;
      const flush = () => {
        if (pendingStart < 0) return;
        const x1 = Math.max(0, Math.min(cssWidth, pendingStart));
        const x2 = Math.max(x1 + 0.8, Math.min(cssWidth, pendingEnd));
        ctx.moveTo(x1, pendingY);
        ctx.lineTo(x2, pendingY);
        pendingStart = -1;
        pendingEnd = -1;
      };

      for (const interval of intervals) {
        const start = Math.max(0, Math.min(duration, Number(interval.start) || 0));
        const end = Math.max(start, Math.min(duration, Number(interval.end) || start));
        const x1 = start / duration * cssWidth;
        const x2 = end / duration * cssWidth;
        const y = padY + (highMidi - interval.midi + 0.5) * step;
        if (pendingStart >= 0 && y === pendingY && x1 <= pendingEnd + pixelMergeGap) {
          if (x2 > pendingEnd) pendingEnd = x2;
        } else {
          flush();
          pendingStart = x1;
          pendingEnd = x2;
          pendingY = y;
        }
      }
      flush();
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function requestTimelineActivityRefresh(force = false) {
    if (force) timelineActivityRenderSignature = "";
    if (timelineActivityRefreshRaf) return;
    timelineActivityRefreshRaf = window.requestAnimationFrame(() => {
      timelineActivityRefreshRaf = 0;
      renderTimelineActivity(force);
    });
  }

  function installTimelineActivityRefreshHooks() {
    if (!(timelineActivityCanvas instanceof HTMLCanvasElement)) return;
    if (typeof ResizeObserver === "function") {
      timelineActivityResizeObserver = new ResizeObserver(() => requestTimelineActivityRefresh(true));
      timelineActivityResizeObserver.observe(timelineActivityCanvas);
    } else {
      window.addEventListener("resize", () => requestTimelineActivityRefresh(true), { passive: true });
    }
    requestTimelineActivityRefresh(true);
  }

  function updateProgressUi(current, duration) {
    const d = Math.max(0, Number(duration) || 0);
    const c = Math.max(0, Math.min(d, Number(current) || 0));
    progressSlider.max = d > 0 ? String(d) : "0";
    progressSlider.step = "0.01";
    progressSlider.value = String(quantizePlaybackTime(c));
    progressSlider.disabled = d <= 0;
    playInfo.textContent = `${formatTime(c)} / ${formatTime(d)}`;
    updateActiveTempoMarker(c);
    updatePlaybackCodeHighlight(c);
    updatePianoRoll(c, d);
  }

  function rebuildSchedulePreviewSilently() {
    const previousDuration = Math.max(0, Number(scheduleCache?.duration) || Number(progressSlider?.max) || 0);
    const liveOffset = isPlaying ? getCurrentPlaybackOffset() : currentOffset;
    const previousOffset = Math.max(0, Math.min(previousDuration || Number.POSITIVE_INFINITY, Number(liveOffset) || 0));
    const previousRatio = previousDuration > 0 ? previousOffset / previousDuration : 0;
    try {
      scheduleCache = createScheduleFromEditor();
      scheduleCacheVersion++;
      const nextDuration = Math.max(0, Number(scheduleCache.duration) || 0);
      currentOffset = previousDuration > 0
        ? Math.max(0, Math.min(nextDuration, previousRatio * nextDuration))
        : Math.max(0, Math.min(nextDuration, previousOffset));
      if (pendingKeepBeat != null && !isPlaying) {
        currentOffset = Math.max(0, Math.min(nextDuration, pianoRollBeatToSeconds(pendingKeepBeat, getPianoRollTempoMap())));
      }
      pendingKeepBeat = null;
      updateProgressUi(currentOffset, nextDuration);
      updateTempoMarkers(scheduleCache.tempoMarkers, nextDuration);
      requestTimelineActivityRefresh(true);
    } catch (_) {
      scheduleCache = null;
      scheduleCacheVersion++;
      currentOffset = 0;
      updateProgressUi(0, 0);
      updateTempoMarkers([], 0);
      requestTimelineActivityRefresh(true);
    }
  }

  function updateTempoMarkers(markers, duration) {
    if (!tempoMarkerLayer) return;
    tempoMarkerLayer.innerHTML = "";
    const d = Math.max(0, Number(duration) || 0);
    if (d <= 0 || !Array.isArray(markers) || markers.length === 0) return;

    const used = new Map();
    for (const [markerIndex, marker] of markers.entries()) {
      const time = Math.max(0, Math.min(d, Number(marker.time) || 0));
      const bpm = Math.max(1, Math.round(Number(marker.bpm) || 0));
      const percent = Math.max(0, Math.min(100, time / d * 100));
      const key = `${Math.round(percent * 10)}:${bpm}`;
      if (used.has(key)) continue;
      used.set(key, true);

      const el = document.createElement("span");
      el.className = "tempo-marker";
      if (percent < 6) el.classList.add("near-start");
      if (percent > 86) el.classList.add("near-end");
      el.style.left = `${percent}%`;
      el.dataset.time = String(time);
      el.dataset.bpm = String(bpm);
      el.dataset.beat = String(Math.max(0, Number(marker.beat) || 0));
      el.dataset.markerIndex = String(markerIndex);
      el.title = i18nText("tempo.marker_title", [bpm, formatTime(time)]);
      const label = document.createElement("button");
      label.type = "button";
      label.className = "tempo-marker-label";
      label.textContent = `T${bpm}`;
      label.setAttribute("aria-label", i18nText("tempo.marker_aria", [bpm, formatTime(time)]));
      el.appendChild(label);
      tempoMarkerLayer.appendChild(el);
    }
    updateActiveTempoMarker(currentOffset);
  }

  function updateActiveTempoMarker(current) {
    if (!tempoMarkerLayer) return;
    const markers = Array.from(tempoMarkerLayer.querySelectorAll(".tempo-marker"));
    if (markers.length === 0) return;
    const c = Math.max(0, Number(current) || 0);
    let active = markers[0];
    let bestTime = -Infinity;
    for (const marker of markers) {
      const t = Number(marker.dataset.time || 0);
      marker.classList.remove("active");
      if (t <= c + 0.02 && t >= bestTime) {
        bestTime = t;
        active = marker;
      }
    }
    if (active) active.classList.add("active");
  }

  function handleTempoMarkerLayerClick(event) {
    if (playbackSourceOverride || playbackMidiOriginalOverride) return;
    const labelElement = event?.target?.closest?.(".tempo-marker-label");
    const markerElement = labelElement?.closest?.(".tempo-marker");
    if (!labelElement || !markerElement || !tempoMarkerLayer?.contains(markerElement)) return;
    event.preventDefault();
    event.stopPropagation();
    const index = Number(markerElement.dataset.markerIndex);
    const markers = Array.isArray(scheduleCache?.tempoMarkers) ? scheduleCache.tempoMarkers : [];
    const marker = Number.isInteger(index) ? markers[index] : null;
    openTempoEditDialog(marker || {
      beat: Number(markerElement.dataset.beat) || 0,
      time: Number(markerElement.dataset.time) || 0,
      bpm: Number(markerElement.dataset.bpm) || 120
    });
  }

  async function openTempoEditDialog(marker) {
    if (!marker) return;

    tempoEditResumePlayback = Boolean(isPlaying);
    if (tempoEditResumePlayback) {
      stopPlayback(true);
      tempoEditResumeOffset = Math.max(0, Number(currentOffset) || 0);
    } else {
      tempoEditResumeOffset = Math.max(0, Number(currentOffset) || 0);
    }

    const bpm = normalizeTempoBpm(marker.bpm);
    selectedTempoMarker = { ...marker, bpm };
    if (tempoEditBpm) tempoEditBpm.value = String(bpm);
    if (tempoEditRecalc) tempoEditRecalc.checked = false;
    syncTempoEditApplyState();
    // 재생롤 우클릭 "템포 추가"도 같은 창을 쓴다(제목·설명만 바꾸고, 노트 재계산은 숨김).
    const inserting = Boolean(marker.insert);
    const heading = tempoEditDialog?.querySelector("h3");
    if (heading) heading.textContent = i18nText(inserting ? "tempo.add_title" : "tempo.edit");
    const recalcRow = tempoEditRecalc?.closest("label");
    if (recalcRow) recalcRow.hidden = inserting;
    if (tempoEditContext) {
      const part = Number.isInteger(marker.part) && marker.part >= 0 ? PART_LABELS[marker.part] : i18nText("tempo.default");
      tempoEditContext.textContent = inserting
        ? i18nText("tempo.add_context", [formatTime(Math.max(0, Number(marker.time) || 0))])
        : i18nText("tempo.edit_context", [formatTime(Math.max(0, Number(marker.time) || 0)), bpm, part]);
    }
    if (tempoEditDialog?.showModal) {
      tempoEditDialog.showModal();
      tempoEditBpm?.focus();
      tempoEditBpm?.select?.();
      return;
    }
    const answer = await inlinePrompt(i18nText("tempo.prompt", [bpm]), String(bpm));
    if (answer == null) {
      selectedTempoMarker = null;
      resumePlaybackAfterTempoEdit();
      return;
    }
    applyTempoEdit(answer, selectedTempoMarker);
    selectedTempoMarker = null;
    resumePlaybackAfterTempoEdit();
  }

  function resumePlaybackAfterTempoEdit() {
    if (!tempoEditResumePlayback) return;
    const resumeOffset = Math.max(0, Number(tempoEditResumeOffset) || 0);
    tempoEditResumePlayback = false;
    tempoEditResumeOffset = 0;

    const duration = Math.max(0, Number(scheduleCache?.duration) || Number(progressSlider?.max) || 0);
    currentOffset = duration > 0 ? Math.min(resumeOffset, duration) : resumeOffset;
    if (scheduleCache) updateProgressUi(currentOffset, duration);

    setTimeout(() => {
      if (!isPlaying && !tempoEditDialog?.open) void playFromCurrent();
    }, 20);
  }

  function normalizeTempoEditBpmInput() {
    if (!tempoEditBpm) return;
    tempoEditBpm.value = String(normalizeTempoBpm(tempoEditBpm.value));
    syncTempoEditApplyState();
  }

  // The update button stays disabled while the value equals the marker's current tempo.
  function syncTempoEditApplyState() {
    if (!tempoEditApply) return;
    const raw = String(tempoEditBpm?.value ?? "").trim();
    const current = Number(selectedTempoMarker?.bpm);
    const same = Boolean(selectedTempoMarker) && raw !== "" && Number(raw) === current;
    tempoEditApply.disabled = same;
    // 템포 추가: 바로 앞 템포와 같으면 넣을 필요가 없다고 알려 준다.
    let hint = document.getElementById("tempoEditSameHint");
    if (!hint && tempoEditContext) {
      hint = document.createElement("p");
      hint.id = "tempoEditSameHint";
      hint.className = "dialog-small tempo-edit-same-hint";
      tempoEditContext.after(hint);
    }
    if (hint) {
      const show = same && Boolean(selectedTempoMarker?.insert);
      hint.hidden = !show;
      hint.textContent = show ? i18nText("tempo.same_as_previous", [current]) : "";
    }
  }

  function normalizeTempoBpm(value) {
    let bpm = Math.round(Number(value));
    if (!Number.isFinite(bpm)) bpm = 120;
    return clampInt(bpm, 32, 255);
  }

  function applyTempoEditFromDialog() {
    if (!selectedTempoMarker) {
      tempoEditDialog?.close();
      return;
    }
    normalizeTempoEditBpmInput();
    if (tempoEditApply?.disabled) return;
    const bpm = normalizeTempoBpm(tempoEditBpm?.value);
    const marker = selectedTempoMarker;
    const recalc = Boolean(tempoEditRecalc?.checked);
    tempoEditSuppressCloseResume = true;
    tempoEditDialog?.close();
    try {
      applyTempoEdit(bpm, marker, { recalc });
    } finally {
      tempoEditSuppressCloseResume = false;
      resumePlaybackAfterTempoEdit();
    }
  }

  // 템포를 고친 뒤 재생 위치: 같은 박(마디 위치)에 그대로 둔다. 악보를 다시 읽는 일이 뒤에 오면 그때 다시 맞춘다.
  var pendingKeepBeat = null;
  function restorePlaybackOffset(offset) {
    try { pendingKeepBeat = pianoRollSecondsToBeat(Math.max(0, Number(offset) || 0), tempoKeepMapBefore || getPianoRollTempoMap()); } catch (_) { pendingKeepBeat = null; }
    tempoKeepMapBefore = null;
    applyPendingKeepBeat();
  }
  var tempoKeepMapBefore = null;
  function applyPendingKeepBeat() {
    if (pendingKeepBeat == null || !scheduleCache) return;
    const duration = Math.max(0, Number(scheduleCache.duration) || 0);
    const time = pianoRollBeatToSeconds(pendingKeepBeat, getPianoRollTempoMap());
    currentOffset = duration > 0 ? Math.min(Math.max(0, time), duration) : 0;
    updateProgressUi(currentOffset, duration);
  }

  // 템포 추가·삭제(재생롤 우클릭): 지금 결과 MML을 바로 고치고, 옵션을 다시 적용해도 남도록 기록한다.
  function applyTempoStructureEdit(kind, beat, bpm, time) {
    const structure = window.MobibardTempoStructure;
    if (!structure) return;
    stopPlayback(false);
    try {
      const source = normalizeMmlForDisplay(mainMml?.value || "");
      tempoKeepMapBefore = getPianoRollTempoMap();
      const updated = structure.apply(source, { kind, beat, bpm });
      if (updated === source) {
        showToast(i18nText(kind === "insert" ? "tempo.add_title" : "tempo.delete_title"), "info");
        return;
      }
      // 템포를 고쳐도 재생 위치(와 재생롤 보기)는 그대로 둔다.
      const keepOffset = Math.max(0, Number(currentOffset) || 0);
      setMainMml(updated);
      try {
        window.dispatchEvent(new CustomEvent("mobibard:tempo-structure-committed", { detail: { kind, beat: Number(beat) || 0, bpm: Number(bpm) || 0 } }));
      } catch (_) {}
      restorePlaybackOffset(keepOffset);
      showToast(kind === "insert"
        ? i18nText("tempo.added", [formatTime(Math.max(0, Number(time) || 0)), bpm])
        : i18nText("tempo.deleted", [formatTime(Math.max(0, Number(time) || 0))]), "info");
    } catch (err) {
      showToast([i18nText("tempo.edit_2"), shortError(err)].filter(Boolean).join(": "), "error");
    }
  }

  function applyTempoEdit(value, marker, { recalc = false } = {}) {
    if (marker?.insert) {
      applyTempoStructureEdit("insert", Number(marker.beat) || 0, normalizeTempoBpm(value), marker.time);
      return;
    }
    const bpm = normalizeTempoBpm(value);
    const beforeBpm = normalizeTempoBpm(marker?.bpm);
    if (bpm === beforeBpm) {
      showToast([i18nText("tempo.edit"), i18nText("tempo.no_change", [beforeBpm])].filter(Boolean).join(": "), "info");
      return;
    }

    stopPlayback(false);
    try {
      const source = normalizeMmlForDisplay(mainMml?.value || "");
      let updated = replaceTempoMarkerCommand(source, marker, bpm);
      // "노트 재계산": rescale the note lengths of this tempo span so they keep their real length.
      let recalcResult = null;
      var keepTempoEditOffset = Math.max(0, Number(currentOffset) || 0);
      tempoKeepMapBefore = getPianoRollTempoMap();
      if (recalc && typeof window.MabiMml?.rescaleMmlTempoSegment === "function") {
        recalcResult = window.MabiMml.rescaleMmlTempoSegment(updated, {
          startBeat: Number(marker?.beat) || 0,
          fromBpm: beforeBpm,
          toBpm: bpm
        });
        updated = recalcResult.mml;
      }
      setMainMml(updated);
      try {
        window.dispatchEvent(new CustomEvent("mobibard:tempo-edit-committed", {
          detail: {
            bpm,
            beforeBpm,
            recalc: Boolean(recalcResult),
            sourceBefore: source,
            marker: {
              beat: Number(marker?.beat) || 0,
              part: Number.isInteger(marker?.part) ? marker.part : -1,
              explicit: Boolean(marker?.explicit),
              globalSourceStart: Number.isFinite(marker?.globalSourceStart) ? marker.globalSourceStart : -1,
              globalSourceEnd: Number.isFinite(marker?.globalSourceEnd) ? marker.globalSourceEnd : -1
            }
          }
        }));
      } catch (_) {}
      restorePlaybackOffset(keepTempoEditOffset);
      if (recalcResult) {
        showToast(formatTempoRecalcToast(beforeBpm, bpm, recalcResult), "info");
      } else {
        showToast([i18nText("tempo.edit"), i18nText("tempo.changed", [formatTime(Math.max(0, Number(marker?.time) || 0)), beforeBpm, bpm])].filter(Boolean).join(": "), "info");
      }
    } catch (err) {
      showToast([i18nText("tempo.edit_2"), shortError(err)].filter(Boolean).join(": "), "error");
    }
  }

  function formatTempoRecalcToast(beforeBpm, bpm, result) {
    const parts = [
      i18nText("tempo.recalc_change", [beforeBpm, bpm]),
      i18nText("tempo.recalc_count", [Number(result?.changedNotes) || 0])
    ];
    const delta = Number(result?.delta) || 0;
    if (Number.isFinite(result?.endBeat) && Math.abs(delta) > 1e-7) {
      const beats = Number(delta.toFixed(4));
      parts.push(i18nText("tempo.recalc_shift", [`${beats > 0 ? "+" : ""}${beats}`]));
    }
    if (Number.isFinite(result?.maxErrorMs)) {
      parts.push(i18nText("tempo.recalc_error", [result.maxErrorMs < 1 ? "<1" : String(Math.round(result.maxErrorMs))]));
    }
    return parts.join(" · ");
  }

  function replaceTempoMarkerCommand(source, marker, bpm) {
    const text = String(source || "");
    const start = Number(marker?.globalSourceStart);
    const end = Number(marker?.globalSourceEnd);
    if (Boolean(marker?.explicit) && Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= text.length) {
      const token = text.slice(start, end);
      if (!/^T\d+$/i.test(token)) throw new Error(i18nText("mml.locate_tempo_cmd"));
      return `${text.slice(0, start)}T${bpm}${text.slice(end)}`;
    }

    if (Math.abs(Number(marker?.beat) || 0) <= 1e-7) {
      const header = text.match(/^\s*MML\s*@/i);
      if (header) return `${text.slice(0, header[0].length)}T${bpm}${text.slice(header[0].length)}`;
      return `MML@T${bpm}${text.replace(/^\s*MML\s*@/i, "").replace(/;\s*$/, "")};`;
    }
    throw new Error(i18nText("mml.locate_tempo_cmd_2"));
  }

  function ensurePartPlaybackGains() {
    if (!audioCtx || !masterGain) return;
    if (partPlaybackGains.length === PART_SLOT_MAX && partPlaybackGains.every(Boolean)) return;
    for (const node of partPlaybackGains) {
      try { node?.disconnect(); } catch {}
    }
    partPlaybackGains = Array.from({ length: PART_SLOT_MAX }, (_, part) => {
      const gain = audioCtx.createGain();
      gain.gain.value = partMuteStates[part] ? 0 : 1;
      gain.connect(masterGain);
      return gain;
    });
    applySpatialRouting();
  }

  // 공간 사운드: 켜져 있으면 6개 파트를 공간 엔진(스피커/청자)으로 보내고, 꺼져 있으면 기존처럼 마스터로 보낸다.
  function applySpatialRouting() {
    if (!audioCtx || !masterGain || partPlaybackGains.length !== PART_SLOT_MAX) return;
    const SA = window.MobibardSpatialAudio;
    const config = spatialRoom?.getConfig?.();
    if (SA && config?.enabled) {
      if (!spatialEngine || spatialEngineCtx !== audioCtx) {
        try { spatialEngine?.dispose(); } catch {}
        spatialEngine = SA.createEngine({ context: audioCtx, destination: masterGain });
        spatialEngineCtx = audioCtx;
      }
      spatialEngine.setConfig(config);
      partPlaybackGains.forEach((gain, part) => {
        try { gain.disconnect(); } catch {}
        gain.connect(spatialEngine.channelInput(String(part + 1)));
      });
    } else {
      partPlaybackGains.forEach(gain => {
        try { gain.disconnect(); } catch {}
        gain.connect(masterGain);
      });
      if (spatialEngine) { try { spatialEngine.dispose(); } catch {} spatialEngine = null; spatialEngineCtx = null; }
    }
  }
  function initSpatialRoom() {
    const button = $("spatialRoomBtn");
    if (!window.MobibardSpatialRoom || !button || spatialRoom) return;
    spatialRoom = window.MobibardSpatialRoom.create({
      storageKey: `${PREF_PREFIX}spatialRoomV1`,
      // 같은 곡(원본 MML)이면 스피커 채널 선택을 기억한다.
      getSongKey: () => window.MobibardPlayerLayout?.originalMml || null,
      getSpeakerLevels: () => spatialEngine?.getLevels?.() || null,
      getLang: () => document.documentElement.lang || "ko",
      getChannels: () => Array.from({ length: partSlots() }, (_, index) => ({ id: String(index + 1), name: PART_LABELS[index] })),
      onChange: () => { applySpatialRouting(); updateSpatialButton(); },
      onListener: listener => { if (spatialEngine) spatialEngine.setListener(listener); },
      onVisibility: () => updateSpatialButton(),
      // 룸 안의 재생 컨트롤은 기존 재생 UI를 그대로 조작한다(같은 동작·같은 저장).
      transport: {
        getState: () => ({
          playing: Boolean(isPlaying),
          loop: Boolean(loopPlayback?.checked),
          position: Number(progressSlider?.value) || 0,
          duration: Number(progressSlider?.max) || 0,
          volume: Number(volumeSlider?.value ?? 100),
          speed: Number(speedSlider?.value ?? 1),
          bpm: currentSpatialBpm(),
        }),
        togglePlay: () => playToggleBtn?.click(),
        toStart: () => rewindBtn?.click(),
        toEnd: () => setRangeValue(progressSlider, Number(progressSlider?.max) || 0, ["input", "change"]),
        setLoop: value => { if (loopPlayback) { loopPlayback.checked = Boolean(value); loopPlayback.dispatchEvent(new Event("change", { bubbles: true })); } },
        seek: seconds => setRangeValue(progressSlider, seconds, ["input", "change"]),
        setVolume: percent => setRangeValue(volumeSlider, percent, ["input", "change"]),
        setSpeed: speed => setRangeValue(speedSlider, speed, ["input", "change"]),
      },
    });
    // 현재 재생 위치의 템포(배속 반영). 캐릭터 지휘 속도에 쓴다.
    function currentSpatialBpm() {
      try {
        const map = getPianoRollTempoMap() || [];
        const position = Number(progressSlider?.value) || 0;
        let bpm = 120;
        for (const tempo of map) { if (tempo.time > position + 1e-6) break; bpm = Number(tempo.bpm) || bpm; }
        return bpm * (Number(playbackSpeed) || 1);
      } catch { return 120; }
    }
    function setRangeValue(input, value, events) {
      if (!input || input.disabled) return;
      input.value = String(value);
      for (const type of events) input.dispatchEvent(new Event(type, { bubbles: true }));
    }
    const label = () => spatialRoom.text("open");
    const updateSpatialButton = () => {
      button.title = label(); button.setAttribute("aria-label", label());
      // 색 표시는 창 열림이 아니라 "공간 사운드로 듣기" 켜짐 여부를 따른다.
      button.setAttribute("aria-pressed", String(spatialRoom.isEnabled()));
      button.classList.toggle("active", spatialRoom.isEnabled());
    };
    button.addEventListener("click", () => spatialRoom.toggle());
    window.addEventListener("mobibard:languagechange", () => { updateSpatialButton(); spatialRoom.refresh(); });
    updateSpatialButton();
  }

  // Safari/iOS: an "interrupted" context or a resume() that never settles means the context is stuck.
  function discardStuckAudioContext() {
    try { audioCtx?.close?.(); } catch (_) {}
    audioCtx = null;
    masterGain = null;
    partPlaybackGains = [];
  }

  async function resumeAudioContextOrRebuild() {
    if (audioCtx.state === "running") return;
    // Outside a user gesture a suspended context is only waiting for autoplay permission: keep it.
    const inGesture = Boolean(navigator.userActivation?.isActive);
    await Promise.race([
      Promise.resolve(audioCtx.resume()).catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 600))
    ]);
    if (audioCtx.state === "running") return;
    if (audioCtx.state !== "interrupted" && !inGesture) { await audioCtx.resume(); return; }
    discardStuckAudioContext();
    await ensureAudioContext();
  }

  async function ensureAudioContext() {
    if (audioCtx?.state === "interrupted") discardStuckAudioContext();
    if (!audioCtx || audioCtx.state === "closed") {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error(i18nText("audio.unsupported_web"));
      try {
        if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback";
      } catch (_) {}
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.connect(audioCtx.destination);
      partPlaybackGains = [];
    }
    if (!masterGain) {
      masterGain = audioCtx.createGain();
      masterGain.connect(audioCtx.destination);
      partPlaybackGains = [];
    }
    ensurePartPlaybackGains();
    applyPartMuteAudioGains({ instant: true });
    if (audioCtx.state !== "running") await resumeAudioContextOrRebuild();
    applyOutputVolume();
    return audioCtx;
  }

  function applyPlaybackSpeed(restartPlaying = true) {
    if (!speedSlider) return;
    const wasPlaying = isPlaying;
    const oldSpeed = playbackSpeed;
    if (wasPlaying) currentOffset = getCurrentPlaybackOffset();
    const raw = Number(speedSlider.value || 1);
    playbackSpeed = Math.max(0.75, Math.min(1.5, Number.isFinite(raw) ? raw : 1));
    speedSlider.value = playbackSpeed.toFixed(2).replace(/\.00$/, "");
    if (speedValue) speedValue.textContent = `${playbackSpeed.toFixed(2)}x`;
    if (speedControlButton) {
      const label = `${i18nText("play.speed")} ${playbackSpeed.toFixed(2)}x`;
      speedControlButton.setAttribute("aria-label", label);
      speedControlButton.title = label;
    }
    writePref("speed", playbackSpeed.toFixed(2));
    if (wasPlaying && restartPlaying && Math.abs(oldSpeed - playbackSpeed) > 0.0001) {
      clearTimeout(seekRestartTimer);
      seekRestartTimer = setTimeout(() => void playFromCurrent(), 20);
    }
  }

  function resetPlaybackSpeed() {
    if (!speedSlider) return;
    speedSlider.value = "1";
    applyPlaybackSpeed(true);
  }

  function resetOutputVolume() {
    if (!volumeSlider) return;
    volumeSlider.value = "100";
    applyOutputVolume();
  }

  function applyOutputVolume() {
    const percent = clampInt(Number(volumeSlider.value || 100), 0, 150);
    volumeSlider.value = String(percent);
    volumeValue.textContent = `${percent}%`;
    if (volumeControlButton) {
      const muted = percent === 0;
      if (volumeControlIcon) volumeControlIcon.textContent = muted ? "🔇" : "🔊";
      volumeControlButton.classList.toggle("volume-muted", muted);
      volumeControlButton.setAttribute("aria-pressed", muted ? "true" : "false");
      const label = `${i18nText("vol.label")} ${percent}%`;
      volumeControlButton.setAttribute("aria-label", label);
      volumeControlButton.title = label;
    }
    writePref("volume", String(percent));
    if (masterGain && audioCtx && audioCtx.state !== "closed") {
      const now = audioCtx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(percent / 100, now, 0.015);
    }
  }

  function updatePlayButton() {
    const label = isPlaying ? i18nText("player.stop") : i18nText("player.play");
    if (isPlaying) playToggleBtn.innerHTML = '<span class="shared-transport-icon shared-icon-stop" aria-hidden="true"></span>';
    else playToggleBtn.innerHTML = '<span class="shared-transport-icon shared-icon-play" aria-hidden="true"></span>';
    playToggleBtn.setAttribute("aria-label", label);
    playToggleBtn.title = label;
    playToggleBtn.classList.toggle("danger", isPlaying);
  }

  function setMainMml(text) {
    syncing = true;
    mainMml.value = normalizeMmlForDisplay(text);
    syncing = false;
    syncPartsFromMain({ generatedByPlayerUi: true });
  }

  const EDITOR_DERIVED_REFRESH_DEBOUNCE_MS = 120;
  let previewRefreshFrame = 0;
  let previewRefreshTimer = 0;

  function cancelScheduledEditorDerivedRefresh() {
    if (previewRefreshFrame) cancelAnimationFrame(previewRefreshFrame);
    if (previewRefreshTimer) clearTimeout(previewRefreshTimer);
    previewRefreshFrame = 0;
    previewRefreshTimer = 0;
  }

  function runEditorDerivedRefresh() {
    updateVisibleHighlight();
    rebuildSchedulePreviewSilently();
  }

  function scheduleEditorDerivedRefresh(delayMs = EDITOR_DERIVED_REFRESH_DEBOUNCE_MS) {
    cancelScheduledEditorDerivedRefresh();
    previewRefreshFrame = requestAnimationFrame(() => {
      previewRefreshFrame = 0;
      previewRefreshTimer = window.setTimeout(() => {
        previewRefreshTimer = 0;
        runEditorDerivedRefresh();
      }, Math.max(0, Number(delayMs) || 0));
    });
  }

  function schedulePlayerUiPreviewRefresh() {
    scheduleEditorDerivedRefresh(0);
  }

  function seedEditorPartsCache(parts) {
    editorAnalysisCache.source = normalizeMmlForDisplay(mainMml?.value || "");
    editorAnalysisCache.parts = Array.from({ length: partSlots() }, (_, index) => normalizePartText(parts?.[index] || ""));
  }

  function syncPartsFromMain({ generatedByPlayerUi = false } = {}) {
    if (syncing) return;
    syncing = true;
    try {
      if (!generatedByPlayerUi) mainMml.value = normalizeMmlForDisplay(mainMml.value);
      const parts = splitMmlParts(mainMml.value).slice(0, partSlots()).map(normalizePartText);
      while (parts.length < partSlots()) parts.push("");
      partTexts.forEach((t, i) => { t.value = parts[i] || ""; });
      invalidateEditorDerivedState();
      seedEditorPartsCache(parts);
      updateCharCount();
      if (generatedByPlayerUi) schedulePlayerUiPreviewRefresh();
      else scheduleEditorDerivedRefresh();
    } finally {
      syncing = false;
    }
  }

  function syncMainFromParts() {
    if (syncing) return;
    syncing = true;
    try {
      partTexts.forEach(normalizeTextareaCommands);
      const parts = partTexts.map(t => t.value);
      mainMml.value = normalizeMmlForDisplay(composeMml(parts, { preserveEmpty: true, partCount: partSlots() }));
      invalidateEditorDerivedState();
      seedEditorPartsCache(parts);
      updateCharCount();
      scheduleEditorDerivedRefresh();
    } finally {
      syncing = false;
    }
  }

  function selectTab(name) {
    activeTabName = name || "main";
    tabs.forEach(t => t.classList.toggle("active", t.dataset.tab === activeTabName));
    panels.forEach(p => p.hidden = p.dataset.panel !== activeTabName);
    updatePartMuteControl();
    updateCharCount();
    updatePlaybackCodeHighlight(currentOffset);
    updateVisibleHighlight();
  }

  function getCurrentPartTexts(partCount = partSlots()) {
    const count = Math.max(1, Math.min(PART_SLOT_MAX, Number(partCount) || 6));
    return getEditorDerivedState().parts.slice(0, count);
  }

  function updateCharCount() {
    if (!charCount) return;
    const parts = getCurrentPartTexts(6);

    if (activeTabName === "main") {
      const counts = parts.map(part => part.length);
      const total = counts.reduce((sum, count) => sum + count, 0);
      charCount.className = "char-count char-count-all";
      charCount.replaceChildren();

      const totalLine = document.createElement("div");
      totalLine.className = "char-count-total";
      totalLine.textContent = i18nText("ui.char_count", [formatCount(total)]);

      const partLine = document.createElement("div");
      partLine.className = "char-count-parts";
      counts.forEach((count, idx) => {
        if (idx > 0) {
          const separator = document.createElement("span");
          separator.className = "char-count-separator";
          separator.textContent = "/";
          partLine.append(separator);
        }
        const channelCount = document.createElement("span");
        channelCount.className = `char-count-channel part-count-${idx}`;
        channelCount.textContent = formatCount(count);
        channelCount.title = i18nText("ui.part_chars", [PART_LABELS[idx], formatCount(count)]);
        partLine.append(channelCount);
      });
      const unit = document.createElement("span");
      unit.className = "char-count-unit";
      unit.textContent = i18nText("ui.chars");
      partLine.append(unit);

      charCount.append(totalLine, partLine);
      charCount.setAttribute("aria-label", i18nText("ui.char_summary", [formatCount(total), counts.map(formatCount).join(", ")]));
      return;
    }

    const m = /^part(\d+)$/.exec(activeTabName || "");
    const idx = m ? Number(m[1]) : 0;
    const partCount = (parts[idx] || "").length;
    charCount.textContent = i18nText("ui.char_count", [formatCount(partCount)]);
    charCount.className = `char-count part-count-${idx}`;
    charCount.setAttribute("aria-label", i18nText("ui.part_chars", [PART_LABELS[idx] || i18nText("ui.channel"), formatCount(partCount)]));
  }

  function formatCount(value) {
    return Math.max(0, Number(value) || 0).toLocaleString(document.documentElement.lang || undefined);
  }


  async function openPasteMmlDialog() {
    if (!pasteMmlDialog?.showModal) return;
    if (pasteMmlStatus) pasteMmlStatus.textContent = "";
    if (pasteMmlText) pasteMmlText.value = "";
    pasteMmlDialog.showModal();
    requestAnimationFrame(() => pasteMmlText?.focus());
    try {
      if (navigator.clipboard?.readText) {
        const clipboardText = await navigator.clipboard.readText();
        if (pasteMmlText && !pasteMmlText.value && String(clipboardText || "").trim()) {
          pasteMmlText.value = clipboardText;
          pasteMmlText.select();
        }
      }
    } catch (_) {}
  }

  async function applyPasteMmlDialog() {
    let text = String(pasteMmlText?.value || "");
    if (!text.trim()) {
      if (pasteMmlStatus) pasteMmlStatus.textContent = i18nText("mml.paste_empty");
      return;
    }
    try {
      const prepared = await prepareIrregularLengthPaste(text);
      if (!prepared) return;
      text = prepared.text;
      let pasted = "";
      const looksLikeFullMml = /^\s*mml\s*@/i.test(text) || text.includes(",");
      if (looksLikeFullMml) {
        try {
          pasted = normalizeImportedFullMml(text).mml;
        } catch (_) {
          pasted = normalizeMmlForDisplay(text);
        }
      } else {
        const parts = [normalizePartText(text), "", "", "", "", ""];
        pasted = normalizeMmlForDisplay(composeMml(parts, { preserveEmpty: true, partCount: partSlots() }));
      }
      if (!pasted.trim()) throw new Error(i18nText("mml.paste_empty"));
      setPlayerUiOriginalMidiImport(null);
      notifyPlayerUiSourceBaseline(pasted, {
        name: i18nText("mml.pasted_name"),
        sourceType: "mml",
        sourceLabel: "MML",
        newSource: true
      });
      clearSuggestedMmlSaveFileName();
      googleDriveMmlFileName = "";
      pasteMmlDialog?.close();
    } catch (error) {
      if (pasteMmlStatus) pasteMmlStatus.textContent = shortError(error);
    }
  }

  async function handleEditorMmlPaste(event) {
    const textarea = event.currentTarget;
    if (!(textarea instanceof HTMLTextAreaElement)) return;
    const pastedText = event.clipboardData?.getData?.("text/plain");
    if (pastedText == null) return;

    let info;
    try {
      info = analyzeIrregularMmlLengths(pastedText);
    } catch (_) {
      return;
    }
    if (!info?.count) return;

    let convertedText;
    try {
      convertedText = normalizeIrregularMmlLengths(pastedText).mml;
    } catch (err) {
      showToast([i18nText("err.paste"), i18nText("mml.irregular_convert_failed", [shortError(err)])].filter(Boolean).join(": "), "error");
      return;
    }

    // 붙여넣은 조각만 자동 보정한다. 기존 편집 내용에 사용자가 직접 입력해 둔
    // 비정규 박자는 경고 상태로 그대로 유지한다.
    event.preventDefault();
    const before = String(textarea.value || "");
    const start = Number.isInteger(textarea.selectionStart) ? textarea.selectionStart : before.length;
    const end = Number.isInteger(textarea.selectionEnd) ? textarea.selectionEnd : start;
    const next = before.slice(0, start) + convertedText + before.slice(end);

    textarea.value = next;
    const caret = Math.min(next.length, start + convertedText.length);
    try { textarea.setSelectionRange(caret, caret); } catch {}
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    clearSuggestedMmlSaveFileName();
    googleDriveMmlFileName = "";
  }

  async function prepareIrregularLengthPaste(text) {
    const original = String(text || "");
    let info;
    try {
      info = analyzeIrregularMmlLengths(original);
    } catch (_) {
      return { text: original, converted: false };
    }
    if (!info?.count) return { text: original, converted: false };

    try {
      const converted = normalizeIrregularMmlLengths(original);
      return { text: converted.mml, converted: converted.changed, info: converted };
    } catch (err) {
      showToast([i18nText("err.paste"), i18nText("mml.irregular_convert_failed", [shortError(err)])].filter(Boolean).join(": "), "error");
      return { text: original, converted: false };
    }
  }

  async function copyVisibleMml() {
    let text;
    try {
      // 최종 복사: 소리가 없는 V0 음은 쉼표로 바꾼다.
      text = normalizeMmlForCopy(optimizeMml(window.MabiOptimizer.removeSilentNotesMml(mainMml?.value || "").mml).mml);
    } catch (err) {
      showToast([i18nText("err.copy"), i18nText("mml.optimize_error_detail", [shortError(err)])].filter(Boolean).join(": "), "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      trackScoreCopy("all");
      showToast(i18nText("st.copy_done"));
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      ta.style.top = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        const copied = document.execCommand("copy");
        if (!copied) throw new Error("copy failed");
        trackScoreCopy("all");
        showToast(i18nText("st.copy_done"));
      } catch (err) {
        showToast([i18nText("err.copy"), i18nText("mml.auto_copying")].filter(Boolean).join(": "), "error");
      } finally {
        ta.remove();
      }
    }
  }

  async function saveVisibleMml() {
    let exportData;
    try {
      exportData = getFullMmlForExport();
    } catch (err) {
      showToast([i18nText("err.save"), i18nText("mml.optimize_error_detail", [shortError(err)])].filter(Boolean).join(": "), "error");
      return;
    }
    if (!exportData.text.trim()) {
      showToast([i18nText("err.save"), i18nText("mml.empty")].filter(Boolean).join(": "), "error");
      return;
    }

    const defaultName = normalizeProjectSaveFileName(defaultLocalSaveFileName());
    const makeBlob = name => new Blob([buildEditorProjectText(exportData, name)], { type: "application/json;charset=utf-8" });

    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: defaultName,
          types: [{
            description: i18nText("file.editor_project"),
            accept: { "application/json": [".json"] }
          }]
        });
        const blob = makeBlob(handle.name || defaultName);
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        flashButton(saveBtn, i18nText("st.save_done"));
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
        showToast([i18nText("err.save"), shortError(err)].filter(Boolean).join(": "), "error");
        return;
      }
    }

    const entered = await inlinePrompt(
      i18nText("file.save_name_prompt"),
      defaultName,
      { title: i18nText("ui.save"), confirmText: i18nText("ui.save") }
    );
    if (entered == null) return;
    const fileName = normalizeProjectSaveFileName(entered.trim() || defaultName);
    downloadBlob(makeBlob(fileName), fileName);
    flashButton(saveBtn, i18nText("st.save_done"));
  }

  // 저장하는 프로젝트는 다시 편집하는 파일이라 V0 음을 그대로 둔다(MIDI 저장은 mml-midi.js가 뺀다).
  function getFullMmlForExport() {
    // 병렬 악보: 악보 A · B를 두 줄(MML@...; 두 개)로 저장한다. 다시 불러오면 병렬 악보로 열린다.
    if (partSlots() > 6 && typeof window.MobibardScoreMml === "function") {
      const scores = [0, 1].map(index => normalizeMmlForCopy(optimizeMml(window.MobibardScoreMml(mainMml?.value || "", index)).mml));
      const kept = scores[1] !== "MML@;" ? scores : [scores[0]];
      return { text: kept.join("\n"), scores: kept };
    }
    const text = normalizeMmlForCopy(optimizeMml(mainMml?.value || "").mml);
    return { text, scores: [text] };
  }

  // 로컬 · 구글 저장: 지금 MML을 Editor 프로젝트로 만든다. 채널 이름은 파트 이름, 악기는 채널별 재생 소리다.
  function buildEditorProjectText(exportData, fileName) {
    const api = window.MabiEditorProject;
    if (!api?.fromMml) throw new Error("Editor project module is unavailable");
    const keys = normalizePresetKeyArray(partPresetKeys);
    const channels = exportData.scores.map((_, scoreIndex) => Array.from({ length: 6 }, (_, part) => {
      const slot = scoreIndex * 6 + part;
      const [bankText, programText] = sanitizePresetKey(keys[slot]).replace(/@.*$/, "").split(":");
      const bank = Number(bankText) || 0;
      const program = Number(programText) || 0;
      // 사운드폰트를 아직 안 불러왔으면 기본 악기표(MobiBard 프리셋 0~14)의 이름을 쓴다.
      const target = bank === 0 ? (window.MobibardDefaultInstrumentMap?.targets || []).find(item => Number(item.preset) === program) : null;
      const instrument = findPresetByKey(keys[slot])?.name || target?.name || "";
      return { name: PART_LABELS[slot], bank, program, instrument };
    }));
    const name = String(fileName || "").replace(/\.mmlproj(\.json)?$/i, "");
    return api.toJson(api.fromMml({ scores: exportData.scores, name, channels }));
  }

  function openSavedProjectMml(text, name, button, label) {
    const loaded = readMmlTextFile(text);
    try {
      setMainMml(normalizeImportedFullMml(loaded).mml);
    } catch (optErr) {
      setMainMml(loaded);
      showToast([i18nText("mml.opt_skip"), i18nText("mml.opt_skip_file", [shortError(optErr)])].filter(Boolean).join(": "), "info");
    }
    notifyPlayerUiSourceBaseline(mainMml.value, { name, sourceType: "txt", sourceLabel: "MML", newSource: true });
    rememberSuggestedMmlSaveFileName(name);
    showLoadedChannelCount(button, label, mainMml.value);
  }

  // 저장해 둔 Editor 프로젝트에 MML 원문(sourceMml)이 있으면 그 MML로 다시 연다. 없으면(Editor에서 다시 저장 등) null.
  function savedProjectSourceMml(bytes, name) {
    if (!window.MabiEditorProject?.isProjectName?.(name)) return null;
    try {
      const project = window.MabiEditorProject.decode(bytes);
      const mml = String(project?.sourceMml || "").trim();
      return mml || null;
    } catch (_) {
      return null;
    }
  }

  function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function flashButton(button, text) {
    const old = button.textContent;
    button.textContent = text;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { button.textContent = old; }, 1000);
  }

  function normalizeTextareaCommands(textarea) {
    const before = textarea.value;
    const after = textarea === mainMml ? normalizeMmlForDisplay(before) : normalizePartText(before);
    if (before === after) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    textarea.value = after;
    try { textarea.setSelectionRange(start, end); } catch {}
  }

  function normalizePartText(text) {
    return normalizeCommandCase(String(text || "")
      .replace(/^\s*mml\s*@/i, "")
      .replace(/;\s*$/g, ""))
      .trim();
  }

  function normalizeCommandCase(text) {
    return String(text || "").replace(/[A-Za-z]/g, ch => {
      const lower = ch.toLowerCase();
      if ("tolv".includes(lower)) return lower.toUpperCase();
      if ("rnabcdefg".includes(lower)) return lower;
      return ch;
    });
  }

  // 악보 두 장(MML@...; MML@...;)을 붙여 넣으면 악보 A를 6칸으로 채운 뒤 악보 B를 이어 12채널로 읽는다.
  function joinMmlScoreBlocks(text) {
    const source = String(text || "");
    const blocks = source.match(/MML\s*@[^;]*;?/gi);
    if (!blocks || blocks.length < 2) return null;
    const lists = blocks.slice(0, 2).map(block => block.replace(/^MML\s*@/i, "").replace(/;\s*$/, "").split(",").map(x => normalizePartText(x)).slice(0, 6));
    while (lists[0].length < 6) lists[0].push("");
    return lists[0].concat(lists[1]);
  }

  function normalizeMmlForDisplay(text) {
    let s = String(text || "").replace(/^\s*mml\s*@/i, "MML@");
    let parts = joinMmlScoreBlocks(s);
    if (!parts) {
      const m = s.match(/^\s*MML@([\s\S]*?)(;?)\s*$/i);
      if (m) parts = m[1].split(",").map(x => normalizePartText(x));
      else parts = [normalizePartText(s)];
    }
    // 악보 B(채널 7~12)에 내용이 있으면 병렬 악보가 꺼져 있어도 지우지 않는다(켜는 것은 작업대가 정한다).
    const count = parts.slice(6, PART_SLOT_MAX).some(Boolean) ? PART_SLOT_MAX : partSlots();
    parts = parts.slice(0, count);
    while (parts.length < count) parts.push("");
    return `MML@${parts.join(",")};`;
  }

  function normalizeMmlForCopy(text) {
    const parts = splitMmlParts(normalizeMmlForDisplay(text)).map(normalizePartText).filter(Boolean);
    return `MML@${parts.join(",")};`;
  }

  function getActiveEditorPartIndex() {
    const match = /^part(\d+)$/.exec(activeTabName || "");
    if (!match) return -1;
    const index = Number(match[1]);
    return Number.isInteger(index) && index >= 0 && index < partSlots() ? index : -1;
  }

  function getScoreSplitMarkers() {
    try {
      const markers = window.MobibardPlayerLayout?.getScoreSplitMarkers?.();
      return Array.isArray(markers) ? markers : [];
    } catch (_) {
      return [];
    }
  }

  function getCodeScoreSplitMarkers(partIndex = null) {
    try {
      const markers = window.MobibardPlayerLayout?.getCodeScoreSplitMarkers?.(partIndex);
      return Array.isArray(markers) ? markers : [];
    } catch (_) {
      return [];
    }
  }

  function scoreSplitMarkerSignature(markers) {
    return (markers || []).map(marker => `${marker.id}:${marker.partIndex ?? -1}:${marker.position ?? ""}:${Math.round((Number(marker.time) || 0) * 1000)}`).join("|");
  }

  function scoreSplitMarkerById(id) {
    const numeric = Math.max(1, Math.round(Number(id) || 1));
    return getScoreSplitMarkers().find(marker => Number(marker?.id) === numeric) || null;
  }

  function scrollVisibleCodeToScoreSplitMarker(markerId) {
    const id = Math.max(1, Math.round(Number(markerId) || 1));
    updateVisibleHighlight();
    const partIndex = getActiveEditorPartIndex();
    const highlight = partIndex >= 0 ? partMmlHighlights[partIndex] : mainMmlHighlight;
    const textarea = partIndex >= 0 ? partTexts[partIndex] : mainMml;
    if (!highlight || !textarea) return;
    const candidates = Array.from(highlight.querySelectorAll(`.mml-split-marker[data-score-split-id="${id}"]`));
    if (!candidates.length) return;
    let target = candidates[0];
    if (partIndex < 0) {
      const activeChannel = Number(window.MobibardPlayerLayout?.activeChannel);
      if (Number.isInteger(activeChannel) && activeChannel >= 0) {
        target = candidates.find(item => Number(item.dataset.scoreSplitPart) === activeChannel) || target;
      }
    }
    textarea.scrollTop = Math.max(0, Number(target.offsetTop) - textarea.clientHeight * 0.38);
    textarea.scrollLeft = Math.max(0, Number(target.offsetLeft) - textarea.clientWidth * 0.28);
    if (partIndex >= 0) syncPartHighlightScroll(partIndex);
    else syncHighlightScroll();
    target.classList.add("is-target");
    window.setTimeout(() => target.classList.remove("is-target"), 900);
  }

  function navigateToScoreSplitMarker(marker, { openCode = false } = {}) {
    if (!marker) return;
    const duration = Math.max(0, Number(scheduleCache?.duration) || Number(progressSlider?.max) || 0);
    if (!playbackSourceOverride && !playbackMidiOriginalOverride && duration > 0) {
      const time = Math.max(0, Math.min(duration, Number(marker.time) || 0));
      progressSlider.value = String(quantizePlaybackTime(time));
      handleSeekInput(true);
    }
    requestPianoRollRefresh(true);
    if (!openCode) return;
    window.MobibardPlayerLayout?.activateWorkspaceTab?.("code");
    requestAnimationFrame(() => {
      updateVisibleHighlight();
      scrollVisibleCodeToScoreSplitMarker(marker.id);
    });
  }

  function handleCodeScoreSplitMarkerClick(event) {
    const target = event?.target?.closest?.(".mml-split-marker");
    if (!target) return;
    const marker = scoreSplitMarkerById(Number(target.dataset.scoreSplitId));
    if (!marker) return;
    event.preventDefault();
    event.stopPropagation();
    navigateToScoreSplitMarker(marker, { openCode: false });
  }

  function handleCodeScoreSplitMarkerKeydown(event) {
    if (event?.key !== "Enter" && event?.key !== " ") return;
    const target = event?.target?.closest?.(".mml-split-marker");
    if (!target) return;
    const marker = scoreSplitMarkerById(Number(target.dataset.scoreSplitId));
    if (!marker) return;
    event.preventDefault();
    event.stopPropagation();
    navigateToScoreSplitMarker(marker, { openCode: false });
  }

  function codeRangeSignature(ranges) {
    return (ranges || []).map(range => `${range.start}:${range.end}`).join("|");
  }

  function updateVisibleHighlight() {
    const codePanel = document.querySelector('[data-workspace-panel="code"]');
    if (codePanel?.hidden) return;
    if (activeTabName === "main") {
      updateMainHighlight();
      return;
    }
    const index = getActiveEditorPartIndex();
    if (index >= 0) updatePartHighlight(index);
  }

  function updateMainHighlight() {
    if (!mainMmlHighlight || activeTabName !== "main") return;
    const splitMarkers = getCodeScoreSplitMarkers(null);
    const signature = `${editorContentVersion}|${codeRangeSignature(activePlaybackMainRanges)}|${scoreSplitMarkerSignature(splitMarkers)}`;
    if (signature !== mainHighlightRenderSignature) {
      mainMmlHighlight.innerHTML = renderColoredMml(mainMml.value, activePlaybackMainRanges, splitMarkers) + "\n";
      mainHighlightRenderSignature = signature;
    }
    syncHighlightScroll();
  }

  function syncHighlightScroll() {
    if (!mainMmlHighlight) return;
    mainMmlHighlight.scrollTop = mainMml.scrollTop;
    mainMmlHighlight.scrollLeft = mainMml.scrollLeft;
  }

  function updatePartHighlight(index) {
    if (activeTabName !== `part${index}`) return;
    const highlight = partMmlHighlights[index];
    const textarea = partTexts[index];
    if (!highlight || !textarea) return;
    const splitMarkers = getCodeScoreSplitMarkers(index);
    const signature = `${editorContentVersion}|${codeRangeSignature(activePlaybackPartRanges[index] || [])}|${scoreSplitMarkerSignature(splitMarkers)}`;
    if (signature !== partHighlightRenderSignatures[index]) {
      highlight.innerHTML = renderPartWithErrors(textarea.value, activePlaybackPartRanges[index] || [], splitMarkers) + "\n";
      partHighlightRenderSignatures[index] = signature;
    }
    syncPartHighlightScroll(index);
  }

  function syncPartHighlightScroll(index) {
    const highlight = partMmlHighlights[index];
    const textarea = partTexts[index];
    if (!highlight || !textarea) return;
    highlight.scrollTop = textarea.scrollTop;
    highlight.scrollLeft = textarea.scrollLeft;
  }

  function getVisiblePianoRollNotes() {
    const notes = Array.isArray(scheduleCache?.notes) ? scheduleCache.notes : [];
    const signature = [
      scheduleCacheVersion,
      notes.length,
      partMuteStates.map(v => v ? "1" : "0").join("")
    ].join("|");
    if (signature === pianoRollVisibleCacheSignature) return pianoRollVisibleCache;

    pianoRollVisibleCacheSignature = signature;
    pianoRollVisibleCache = [];
    for (const note of notes) {
      const part = clampInt(Number(note?.part ?? 0), 0, PART_SLOT_MAX - 1);
      const midi = Number(note?.midi);
      if (!Number.isFinite(midi)) continue;
      pianoRollVisibleCache.push({
        silent: Number(note?.volume ?? 0) <= 0,   // V0 음: 소리는 없지만 볼륨을 올리면 나므로 점선으로 보여 준다
        start: Math.max(0, Number(note?.start) || 0),
        durationSec: Math.max(0.02, Number(note?.durationSec) || 0.02),
        midi: clampInt(midi, 0, 127),
        part,
        slur: Boolean(note?.slur),
        muted: Boolean(partMuteStates[part])
      });
    }
    pianoRollVisibleCache.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi);
    // 슬러 이음선: 같은 채널에서 바로 앞 음과 맞붙은 슬러 음이면 앞 음 높이를 미리 기록한다(화면 창 밖의 앞 음도 이어지도록).
    const lastByPart = new Map();
    for (const note of pianoRollVisibleCache) {
      const last = lastByPart.get(note.part);
      note.slurFromMidi = note.slur && last && last.midi !== note.midi && Math.abs(last.end - note.start) < 0.01 ? last.midi : null;
      lastByPart.set(note.part, { midi: note.midi, end: note.start + note.durationSec });
    }
    pianoRollTemporalIndex = buildTemporalIndex(pianoRollVisibleCache);
    pianoRollRangeCache = getPianoRollRange(pianoRollVisibleCache);
    return pianoRollVisibleCache;
  }

  function getPianoRollRange(notes) {
    if (!notes.length) return { min: 48, max: 71 };

    let rawMin = 127;
    let rawMax = 0;
    for (const note of notes) {
      const midi = clampInt(Number(note.midi) || 0, 0, 127);
      rawMin = Math.min(rawMin, midi);
      rawMax = Math.max(rawMax, midi);
    }

    // 건반 폭은 옥타브 수에 의해 결정된다. 예전 계산은 한 옥타브짜리 곡도
    // 최소 범위를 맞춘 뒤 다시 C~B로 반올림하면서 3옥타브까지 늘어날 수 있었고,
    // 그 결과 흰/검은 건반과 세로 레인이 필요 이상으로 눌려 보였다.
    // 점유한 옥타브를 먼저 구한 뒤 부족한 옥타브만 정확히 보충한다.
    const minOctaves = Math.max(1, Math.ceil(PIANO_ROLL_MIN_KEY_SPAN / 12));
    const minOctaveIndex = 0;
    const maxOctaveIndex = Math.floor(127 / 12);
    let firstOctave = Math.floor(rawMin / 12);
    let lastOctave = Math.floor(rawMax / 12);
    const occupiedOctaves = Math.max(1, lastOctave - firstOctave + 1);
    const extraOctaves = Math.max(0, minOctaves - occupiedOctaves);

    firstOctave -= Math.floor(extraOctaves / 2);
    lastOctave += Math.ceil(extraOctaves / 2);

    if (firstOctave < minOctaveIndex) {
      lastOctave = Math.min(maxOctaveIndex, lastOctave + (minOctaveIndex - firstOctave));
      firstOctave = minOctaveIndex;
    }
    if (lastOctave > maxOctaveIndex) {
      firstOctave = Math.max(minOctaveIndex, firstOctave - (lastOctave - maxOctaveIndex));
      lastOctave = maxOctaveIndex;
    }

    const min = Math.max(0, firstOctave * 12);
    const max = Math.min(127, lastOctave * 12 + 11);
    return { min, max };
  }

  function getPianoRollKeyHeight() {
    if (!pianoRoll) return pianoRollExpanded ? 38 : 30;
    const raw = getComputedStyle(pianoRoll).getPropertyValue("--piano-key-h");
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : (pianoRollExpanded ? 38 : 30);
  }

  function noteNameForMidi(midi) {
    const n = clampInt(Number(midi) || 0, 0, 127);
    return `${PIANO_NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
  }

  function getPianoPitch(midi) {
    return ((clampInt(Number(midi) || 0, 0, 127) % 12) + 12) % 12;
  }

  function isPianoBlackKey(midi) {
    return PIANO_BLACK_KEY_PITCHES.has(getPianoPitch(midi));
  }


  function getPianoRollLayout(minMidi, maxMidi) {
    const min = clampInt(Number(minMidi) || 0, 0, 127);
    const max = clampInt(Number(maxMidi) || 0, 0, 127);
    const pitchCount = Math.max(1, max - min + 1);
    const pitchWidth = 100 / pitchCount;

    const getLaneMetrics = (midi) => {
      const n = clampInt(Number(midi) || 0, min, max);
      const left = (n - min) * pitchWidth;
      return {
        left,
        width: pitchWidth,
        center: left + pitchWidth / 2
      };
    };

    const previousWhiteDistance = [1, 0, 2, 0, 2, 1, 0, 2, 0, 2, 0, 2];
    const nextWhiteDistance = [2, 0, 2, 0, 1, 2, 0, 2, 0, 2, 0, 1];
    const blackWidth = pitchWidth * PIANO_BLACK_KEY_WIDTH_IN_PITCH_LANES;

    const getKeyMetrics = (midi) => {
      const n = clampInt(Number(midi) || 0, min, max);
      const lane = getLaneMetrics(n);
      const black = isPianoBlackKey(n);
      if (black) {
        const width = Math.min(100, blackWidth);
        const left = Math.max(0, Math.min(100 - width, lane.center - width / 2));
        return { black, left, width, center: lane.center };
      }

      const pitch = getPianoPitch(n);
      const leftRaw = lane.center - (previousWhiteDistance[pitch] * pitchWidth / 2);
      const rightRaw = lane.center + (nextWhiteDistance[pitch] * pitchWidth / 2);
      const left = Math.max(0, leftRaw);
      const right = Math.min(100, rightRaw);
      return {
        black,
        left,
        width: Math.max(0, right - left),
        center: lane.center
      };
    };

    return { pitchWidth, blackWidth, getLaneMetrics, getKeyMetrics };
  }

  function buildPianoRollDataSignature(notes, duration) {
    const first = notes[0] || null;
    const last = notes[notes.length - 1] || null;
    const splitOptions = window.MobibardPlayerLayout?.options?.split || {};
    return [
      scheduleCacheVersion,
      notes.length,
      Math.round((Number(duration) || 0) * 1000),
      pianoRollExpanded ? 1 : 0,
      partMuteStates.map(v => v ? "1" : "0").join(""),
      Math.round(Number(pianoRollCanvas?.clientWidth) || 0),
      Math.round(Number(pianoRollCanvas?.clientHeight) || 0),
      document.documentElement.dataset.theme || "light",
      `${editorContentVersion}:${splitOptions.maxChars || 2400}:${splitOptions.searchPercent || 50}`,
      first ? `${Math.round(first.start * 1000)}:${first.midi}:${first.part}` : "-",
      last ? `${Math.round(last.start * 1000)}:${last.midi}:${last.part}` : "-"
    ].join("|");
  }

  function getCanvasCssVar(name, fallback, element = document.documentElement) {
    try {
      const value = getComputedStyle(element).getPropertyValue(name).trim();
      return value || fallback;
    } catch (_) {
      return fallback;
    }
  }

  function preparePianoRollCanvas() {
    if (!(pianoRollCanvas instanceof HTMLCanvasElement)) return null;
    const rect = pianoRollCanvas.getBoundingClientRect();
    const cssWidth = Math.max(1, rect.width || pianoRollCanvas.clientWidth || 1);
    const cssHeight = Math.max(1, rect.height || pianoRollCanvas.clientHeight || 1);
    const dpr = Math.max(1, Math.min(2, Number(window.devicePixelRatio) || 1));
    const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
    const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
    if (pianoRollCanvas.width !== pixelWidth || pianoRollCanvas.height !== pixelHeight) {
      pianoRollCanvas.width = pixelWidth;
      pianoRollCanvas.height = pixelHeight;
    }
    const ctx = pianoRollCanvas.getContext("2d", { alpha: true });
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    return { ctx, width: cssWidth, height: cssHeight };
  }

  function drawRoundRect(ctx, x, y, width, height, radius) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawPianoKeyLabel(ctx, midi, x, y, width, height, activePart, colors) {
    if (getPianoPitch(midi) !== 0) return;
    const label = noteNameForMidi(midi);
    const match = /^([A-G]#?)(-?\d+)$/.exec(label);
    const textColor = activePart == null ? colors.whiteText : "#ffffff";
    ctx.save();
    ctx.fillStyle = textColor;
    ctx.globalAlpha = activePart == null ? 0.96 : 1;
    ctx.textBaseline = "alphabetic";

    if (width < 32 && match) {
      const fontSize = Math.max(8.5, Math.min(12, height * 0.36));
      const lineHeight = Math.max(7.5, fontSize * 0.86);
      const textX = x + Math.max(2, width * 0.08);
      const bottom = y + height - 4;
      ctx.font = `950 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "left";
      ctx.fillText(match[1], textX, bottom - lineHeight);
      ctx.fillText(match[2], textX, bottom);
    } else {
      const fontSize = Math.max(8, Math.min(11, height * 0.31, width * 0.46));
      ctx.font = `950 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(label, x + width / 2, y + height - 4);
    }
    ctx.restore();
  }

  function buildPianoRollCanvasColors() {
    const dark = document.documentElement.dataset.theme === "dark";
    return {
      dark,
      line: getCanvasCssVar("--line", dark ? "#334155" : "#d1d5db"),
      accent: getCanvasCssVar("--accent", dark ? "#818cf8" : "#4f46e5"),
      tempo: getCanvasCssVar("--wb4-tempo", "#23865b"),
      tempoActive: getCanvasCssVar("--wb4-tempo-active", "#3abf7c"),
      tempoLabelBg: getCanvasCssVar("--wb4-tempo-label-bg", dark ? "rgba(35, 134, 91, .18)" : "rgba(35, 134, 91, .12)"),
      tempoLabelActiveBg: getCanvasCssVar("--wb4-tempo-label-active-bg", dark ? "rgba(58, 191, 124, .22)" : "rgba(58, 191, 124, .16)"),
      splitMarker: getCanvasCssVar("--score-split-marker", dark ? "#f472b6" : "#e11d8d"),
      splitMarkerBg: getCanvasCssVar("--score-split-marker-bg", dark ? "rgba(244, 114, 182, .18)" : "rgba(225, 29, 141, .13)"),
      splitMarkerText: getCanvasCssVar("--score-split-marker-text", dark ? "#fce7f3" : "#9d174d"),
      activeLine: getCanvasCssVar("--active-code-line", dark ? "rgba(74, 222, 128, 0.95)" : "rgba(22, 163, 74, 0.92)"),
      mutedLine: dark ? "rgba(226, 232, 240, 0.82)" : "rgba(51, 65, 85, 0.72)",
      mutedMark: dark ? "rgba(248, 250, 252, 0.88)" : "rgba(30, 41, 59, 0.78)",
      whiteA: getCanvasCssVar("--piano-white-key-bg-a", "#ffffff", pianoRoll),
      whiteB: getCanvasCssVar("--piano-white-key-bg-b", dark ? "#dbeafe" : "#eef2f7", pianoRoll),
      whiteText: getCanvasCssVar("--piano-white-key-text", dark ? "#172033" : "#334155", pianoRoll),
      whiteLine: getCanvasCssVar("--piano-white-key-line", dark ? "rgba(15, 23, 42, .42)" : "rgba(100, 116, 139, .36)", pianoRoll),
      gridLine: dark ? "rgba(148, 163, 184, 0.16)" : "rgba(100, 116, 139, 0.22)",
      blackLane: dark ? "rgba(255, 255, 255, 0.035)" : "rgba(15, 23, 42, 0.035)",
      blackA: "#020617",
      blackB: "#111827",
      parts: Array.from({ length: PART_SLOT_MAX }, (_, i) => getCanvasCssVar(`--part${i}`, ["#dc2626", "#16a34a", "#2563eb", "#b58105", "#0891b2", "#c026d3"][i % 6]))
    };
  }

  function getPianoRollTempoMap() {
    if (pianoRollTempoMapCacheVersion === scheduleCacheVersion) return pianoRollTempoMapCache;
    const source = Array.isArray(scheduleCache?.tempoMap) && scheduleCache.tempoMap.length
      ? scheduleCache.tempoMap
      : (Array.isArray(scheduleCache?.tempoMarkers) ? scheduleCache.tempoMarkers : []);
    const sorted = source
      .map((tempo) => ({
        beat: Math.max(0, Number(tempo?.beat) || 0),
        time: Math.max(0, Number(tempo?.time) || 0),
        bpm: Math.max(1, Number(tempo?.bpm) || 120)
      }))
      .sort((a, b) => a.beat - b.beat || a.time - b.time);

    const result = [];
    for (const tempo of sorted) {
      const previous = result[result.length - 1];
      if (previous && Math.abs(previous.beat - tempo.beat) < 1e-7) result[result.length - 1] = tempo;
      else result.push(tempo);
    }
    if (!result.length || result[0].beat > 1e-7) result.unshift({ beat: 0, time: 0, bpm: 120 });
    pianoRollTempoMapCacheVersion = scheduleCacheVersion;
    pianoRollTempoMapCache = result;
    return pianoRollTempoMapCache;
  }

  function pianoRollBeatToSeconds(beat, tempoMap) {
    const target = Math.max(0, Number(beat) || 0);
    const map = Array.isArray(tempoMap) && tempoMap.length ? tempoMap : [{ beat: 0, time: 0, bpm: 120 }];
    let segment = map[0];
    for (let i = 1; i < map.length; i++) {
      if (map[i].beat > target + 1e-9) break;
      segment = map[i];
    }
    return segment.time + Math.max(0, target - segment.beat) * 60 / segment.bpm;
  }

  function pianoRollSecondsToBeat(seconds, tempoMap) {
    const target = Math.max(0, Number(seconds) || 0);
    const map = Array.isArray(tempoMap) && tempoMap.length ? tempoMap : [{ beat: 0, time: 0, bpm: 120 }];
    let segment = map[0];
    for (let i = 1; i < map.length; i++) {
      if (map[i].time > target + 1e-9) break;
      segment = map[i];
    }
    return segment.beat + Math.max(0, target - segment.time) * segment.bpm / 60;
  }

  function drawPianoRollCanvasGrid(ctx, width, fallAreaHeight, keyLayout, minMidi, maxMidi, current, visibleEnd, pxPerSec, tempoMap, colors) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, fallAreaHeight);
    ctx.clip();

    // 피아노롤 본문은 건반의 물리적인 흰/검은 폭이 아니라 균등한 12반음 레인을 사용한다.
    // 검은음도 흰음과 같은 레인 폭을 가지므로 노트 중심 간격과 두께가 모두 일정하다.
    for (let midi = minMidi; midi <= maxMidi; midi++) {
      if (!isPianoBlackKey(midi)) continue;
      const lane = keyLayout.getLaneMetrics(midi);
      const x = lane.left * width / 100;
      const w = lane.width * width / 100;
      ctx.fillStyle = colors.blackLane;
      ctx.fillRect(x, 0, w, fallAreaHeight);
    }

    // 모든 반음의 경계를 같은 간격으로 그린다. C 경계만 옥타브 구분을 위해 강조한다.
    for (let midi = minMidi; midi <= maxMidi; midi++) {
      const lane = keyLayout.getLaneMetrics(midi);
      const x = lane.left * width / 100;
      ctx.strokeStyle = getPianoPitch(midi) === 0 ? colors.accent : colors.gridLine;
      ctx.lineWidth = getPianoPitch(midi) === 0 ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.max(0.5, Math.min(width - 0.5, Math.round(x) + 0.5)), 0);
      ctx.lineTo(Math.max(0.5, Math.min(width - 0.5, Math.round(x) + 0.5)), fallAreaHeight);
      ctx.stroke();
    }

    const finalLane = keyLayout.getLaneMetrics(maxMidi);
    const right = (finalLane.left + finalLane.width) * width / 100;
    ctx.strokeStyle = colors.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.min(width - 0.5, Math.max(0.5, Math.round(right) - 0.5)), 0);
    ctx.lineTo(Math.min(width - 0.5, Math.max(0.5, Math.round(right) - 0.5)), fallAreaHeight);
    ctx.stroke();

    // L4는 1박이다. 각 정수 박자의 실제 시간을 템포맵으로 환산해
    // 건반 윗선에서 시작하고 재생 시간에 따라 아래로 흐르는 격자를 그린다.
    const firstBeat = Math.max(0, Math.ceil(pianoRollSecondsToBeat(current, tempoMap) - 1e-7));
    const lastBeat = Math.floor(pianoRollSecondsToBeat(visibleEnd, tempoMap) + 1e-7);
    for (let beat = firstBeat; beat <= lastBeat; beat++) {
      const time = pianoRollBeatToSeconds(beat, tempoMap);
      if (time < current - 1e-7 || time > visibleEnd + 1e-7) continue;
      const y = fallAreaHeight - ((time - current) * pxPerSec);
      const strong = beat % 4 === 0;
      ctx.strokeStyle = strong ? colors.line : colors.gridLine;
      ctx.globalAlpha = strong ? 0.58 : 0.34;
      ctx.lineWidth = strong ? 1.15 : 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.max(0.5, Math.min(fallAreaHeight - 0.5, Math.round(y) + 0.5)));
      ctx.lineTo(width, Math.max(0.5, Math.min(fallAreaHeight - 0.5, Math.round(y) + 0.5)));
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPianoRollCanvasTempoLines(ctx, width, fallAreaHeight, markers, current, visibleEnd, pxPerSec, colors) {
    if (!Array.isArray(markers) || !markers.length) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, fallAreaHeight);
    ctx.clip();

    for (const marker of markers) {
      const time = Math.max(0, Number(marker?.time) || 0);
      if (time < current - 0.03 || time > visibleEnd + 0.03) continue;
      const bpm = Math.max(1, Math.round(Number(marker?.bpm) || 120));
      const rawY = fallAreaHeight - ((time - current) * pxPerSec);
      if (rawY < -1 || rawY > fallAreaHeight + 1) continue;
      const y = Math.max(0.5, Math.min(fallAreaHeight - 0.5, Math.round(rawY) + 0.5));
      const active = Math.abs(time - current) <= 0.035;
      const lineColor = active ? colors.tempoActive : colors.tempo;

      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = active ? 1.5 : 1;
      ctx.setLineDash(active ? [] : [7, 4]);
      ctx.shadowColor = lineColor;
      ctx.shadowBlur = active ? 3 : 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
      ctx.restore();

      const label = `T${bpm}`;
      const hovered = marker === pianoRollHoveredTempoMarker;
      ctx.save();
      ctx.font = `950 11px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      const labelWidth = Math.ceil(ctx.measureText(label).width) + 12;
      const labelHeight = 17;
      const baseLabelX = 5;
      const baseLabelY = Math.max(2, Math.min(fallAreaHeight - labelHeight - 2, y - labelHeight - 2));
      const labelX = hovered ? baseLabelX - 1 : baseLabelX;
      const labelY = hovered ? Math.max(1, baseLabelY - 1) : baseLabelY;
      const drawWidth = hovered ? labelWidth + 2 : labelWidth;
      const drawHeight = hovered ? labelHeight + 2 : labelHeight;
      if (hovered) {
        ctx.shadowColor = lineColor;
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 1;
      }
      ctx.fillStyle = active ? colors.tempoLabelActiveBg : colors.tempoLabelBg;
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = hovered ? 1.6 : 1.15;
      drawRoundRect(ctx, labelX, labelY, drawWidth, drawHeight, hovered ? 7 : 5);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.stroke();
      ctx.fillStyle = lineColor;
      ctx.fillText(label, baseLabelX + 6, baseLabelY + labelHeight / 2 + 0.25);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawPianoRollCanvasNotes(ctx, width, fallAreaHeight, keyLayout, visibleNotes, current, pxPerSec, colors) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, fallAreaHeight);
    ctx.clip();

    const limit = pianoRollExpanded ? 1800 : 720;
    for (const { end, noteDuration, midi, part, active, muted, slurFromMidi } of visibleNotes.slice(0, limit)) {
      const lane = keyLayout.getLaneMetrics(midi);
      const laneWidth = lane.width * width / 100;
      const noteWidth = Math.max(2, laneWidth * PIANO_ROLL_NOTE_WIDTH_RATIO);
      const center = lane.center * width / 100;
      const x = Math.max(0, Math.min(width - noteWidth, center - noteWidth / 2));
      const y = fallAreaHeight - ((end - current) * pxPerSec);
      const h = Math.max(1.2, noteDuration * pxPerSec);
      if (y > fallAreaHeight || y + h < 0) continue;
      const r = pianoRollExpanded ? 5 : 4;
      ctx.save();
      ctx.globalAlpha = muted ? (active ? 0.42 : 0.27) : (active ? 0.98 : 0.86);
      ctx.fillStyle = colors.parts[part] || colors.parts[0];
      drawRoundRect(ctx, x, y, noteWidth, h, r);
      ctx.fill();
      ctx.globalAlpha = muted ? 0.9 : (active ? 0.95 : 0.28);
      ctx.lineWidth = muted ? 1.4 : (active ? 2 : 1);
      ctx.strokeStyle = muted ? colors.mutedLine : (active ? colors.activeLine : "rgba(255, 255, 255, 0.55)");
      if (muted) ctx.setLineDash([Math.max(2, noteWidth * 0.28), 2.5]);
      ctx.stroke();
      ctx.restore();
      if (slurFromMidi != null) {
        // 슬러(이음): 앞 노트의 중심에서 이 노트의 시작점까지 이음선을 긋는다.
        const prevLane = keyLayout.getLaneMetrics(slurFromMidi);
        const prevCenter = prevLane.center * width / 100;
        const yy = y + h;
        ctx.save();
        ctx.globalAlpha = muted ? 0.45 : 0.95;
        ctx.strokeStyle = "#ffb52e";
        ctx.fillStyle = "#ffb52e";
        ctx.lineWidth = 1.5;
        ctx.lineCap = "round";
        // 앞 노트 뒤쪽 끝부분 → 이 노트 앞쪽 시작부분을 포물선으로 잇는다.
        const gap = Math.max(3, Math.min(10, h * 0.3));
        const y1 = yy + gap;
        const y2 = yy - Math.min(gap, h * 0.5);
        const bulge = Math.max(6, Math.abs(center - prevCenter) * 0.25);
        ctx.save();
        ctx.strokeStyle = "rgba(120, 62, 0, 0.8)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(prevCenter, y1);
        ctx.quadraticCurveTo((prevCenter + center) / 2, yy - bulge * 2, center, y2);
        ctx.stroke();
        ctx.restore();
        ctx.beginPath();
        ctx.moveTo(prevCenter, y1);
        ctx.quadraticCurveTo((prevCenter + center) / 2, yy - bulge * 2, center, y2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(prevCenter, y1, 1.8, 0, Math.PI * 2);
        ctx.arc(center, y2, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function measurePianoRollSplitLabelWidth(label) {
    const text = String(label || "S1");
    const fallback = Math.max(27, 7 * text.length + 12);
    if (!(pianoRollCanvas instanceof HTMLCanvasElement)) return fallback;
    const ctx = pianoRollCanvas.getContext("2d");
    if (!ctx) return fallback;
    ctx.save();
    ctx.font = `950 10px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const width = Math.ceil(ctx.measureText(text).width) + 12;
    ctx.restore();
    return Math.max(27, width);
  }

  function drawPianoRollCanvasSplitMarkers(ctx, width, fallAreaHeight, markers, current, visibleEnd, pxPerSec, colors) {
    if (!Array.isArray(markers) || !markers.length) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, fallAreaHeight);
    ctx.clip();
    for (const marker of markers) {
      const time = Math.max(0, Number(marker?.time) || 0);
      if (time < current - 0.03 || time > visibleEnd + 0.03) continue;
      const rawY = fallAreaHeight - ((time - current) * pxPerSec);
      if (rawY < -1 || rawY > fallAreaHeight + 1) continue;
      const y = Math.max(0.5, Math.min(fallAreaHeight - 0.5, Math.round(rawY) + 0.5));
      const hovered = Number(pianoRollHoveredSplitMarker?.id) === Number(marker?.id);
      ctx.save();
      ctx.globalAlpha = hovered ? 1 : 0.78;
      ctx.strokeStyle = colors.splitMarker;
      ctx.lineWidth = hovered ? 2.4 : 1.8;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
      ctx.restore();

      const label = String(marker?.label || `S${marker?.id || 1}`);
      const labelWidth = measurePianoRollSplitLabelWidth(label);
      const labelHeight = 17;
      const labelX = Math.max(4, width - labelWidth - 5);
      const labelY = Math.max(2, Math.min(fallAreaHeight - labelHeight - 2, y - labelHeight - 2));
      ctx.save();
      ctx.globalAlpha = hovered ? 1 : 0.94;
      ctx.fillStyle = colors.splitMarkerBg;
      ctx.strokeStyle = colors.splitMarker;
      ctx.lineWidth = hovered ? 1.8 : 1.25;
      drawRoundRect(ctx, labelX, labelY, labelWidth, labelHeight, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = colors.splitMarkerText;
      ctx.font = `950 10px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, labelX + labelWidth / 2, labelY + labelHeight / 2 + 0.25);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawMutedPianoKeyMark(ctx, x, y, width, height, colors) {
    if (width < 3 || height < 6) return;
    ctx.save();
    ctx.strokeStyle = colors.mutedMark;
    ctx.lineWidth = Math.max(1.2, Math.min(2, width * 0.08));
    ctx.globalAlpha = 0.92;
    ctx.beginPath();
    ctx.moveTo(x + width * 0.22, y + height * 0.2);
    ctx.lineTo(x + width * 0.78, y + height * 0.8);
    ctx.stroke();
    ctx.restore();
  }

  function drawPianoRollCanvasKeyboard(ctx, width, keyY, keyHeight, keyLayout, minMidi, maxMidi, activeKeyParts, colors) {
    ctx.save();
    ctx.lineWidth = 1;

    for (let midi = minMidi; midi <= maxMidi; midi++) {
      if (isPianoBlackKey(midi)) continue;
      const metrics = keyLayout.getKeyMetrics(midi);
      const x = metrics.left * width / 100;
      const w = metrics.width * width / 100;
      const activeKey = activeKeyParts.get(midi) || null;
      const activePart = activeKey?.part;
      const activeMuted = Boolean(activeKey?.muted);
      const gradient = ctx.createLinearGradient(0, keyY, 0, keyY + keyHeight);
      gradient.addColorStop(0, colors.whiteA);
      gradient.addColorStop(1, colors.whiteB);
      ctx.save();
      ctx.globalAlpha = activeMuted ? 0.42 : 1;
      ctx.fillStyle = activePart == null ? gradient : (colors.parts[activePart] || colors.parts[0]);
      ctx.fillRect(x, keyY, w, keyHeight);
      ctx.restore();
      ctx.strokeStyle = colors.whiteLine;
      ctx.strokeRect(x + 0.5, keyY + 0.5, Math.max(0, w - 1), Math.max(0, keyHeight - 1));
      ctx.fillStyle = "rgba(15, 23, 42, 0.07)";
      ctx.fillRect(x, keyY + keyHeight - Math.max(4, keyHeight * 0.18), w, Math.max(3, keyHeight * 0.18));
      if (activeMuted) drawMutedPianoKeyMark(ctx, x, keyY, w, keyHeight, colors);
    }

    for (let midi = minMidi; midi <= maxMidi; midi++) {
      if (!isPianoBlackKey(midi)) continue;
      const metrics = keyLayout.getKeyMetrics(midi);
      const x = metrics.left * width / 100;
      const w = metrics.width * width / 100;
      const h = keyHeight * PIANO_BLACK_KEY_HEIGHT_RATIO;
      const activeKey = activeKeyParts.get(midi) || null;
      const activePart = activeKey?.part;
      const activeMuted = Boolean(activeKey?.muted);
      const gradient = ctx.createLinearGradient(0, keyY, 0, keyY + h);
      gradient.addColorStop(0, colors.blackA);
      gradient.addColorStop(1, colors.blackB);
      ctx.save();
      ctx.globalAlpha = activeMuted ? 0.46 : 1;
      ctx.fillStyle = activePart == null ? gradient : (colors.parts[activePart] || colors.parts[0]);
      drawRoundRect(ctx, x, keyY, w, h, Math.min(4, w / 2));
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
      ctx.stroke();
      if (activeMuted) drawMutedPianoKeyMark(ctx, x, keyY, w, h, colors);
    }

    for (let midi = minMidi; midi <= maxMidi; midi++) {
      if (isPianoBlackKey(midi)) continue;
      const metrics = keyLayout.getKeyMetrics(midi);
      const activeKey = activeKeyParts.get(midi) || null;
      drawPianoKeyLabel(
        ctx,
        midi,
        metrics.left * width / 100,
        keyY,
        metrics.width * width / 100,
        keyHeight,
        activeKey?.part,
        colors
      );
    }
    ctx.restore();
  }

  function updatePianoRoll(currentSec, durationSec, force = false) {
    // v2: 가로 피아노롤(js/horizontal-roll.js)이 있으면 그쪽이 그린다.
    if (window.MobibardV2Roll) { window.MobibardV2Roll.render(currentSec, durationSec, force); return; }
    if (!pianoRoll || !pianoRollCanvas) return;

    const notes = getVisiblePianoRollNotes();
    const duration = Math.max(0, Number(durationSec) || 0);
    const current = Math.max(0, Math.min(duration || Infinity, Number(currentSec) || 0));
    const bucket = Math.floor(current * (pianoRollExpanded ? 36 : 24));
    const dataSignature = buildPianoRollDataSignature(notes, duration);
    if (!force && bucket === pianoRollLastRenderBucket && dataSignature === pianoRollLastDataSignature) return;
    pianoRollLastRenderBucket = bucket;
    pianoRollLastDataSignature = dataSignature;

    const canvas = preparePianoRollCanvas();
    if (!canvas) return;
    const { ctx, width, height: stageHeight } = canvas;

    if (!notes.length || duration <= 0) {
      if (pianoRollEmpty) pianoRollEmpty.hidden = false;
      if (pianoRollRangeLabel) pianoRollRangeLabel.textContent = i18nText("roll.title");
      return;
    }

    if (pianoRollEmpty) pianoRollEmpty.hidden = true;
    const range = pianoRollRangeCache || getPianoRollRange(notes);
    pianoRollKeyMin = range.min;
    pianoRollKeyMax = range.max;
    const keyLayout = getPianoRollLayout(pianoRollKeyMin, pianoRollKeyMax);
    const keyHeight = Math.min(getPianoRollKeyHeight(), Math.max(18, stageHeight * 0.72));
    const fallAreaHeight = Math.max(12, stageHeight - keyHeight);
    const fallWindow = pianoRollExpanded ? PIANO_ROLL_FALL_WINDOW_EXPANDED : PIANO_ROLL_FALL_WINDOW_COLLAPSED;
    const pxPerSec = fallAreaHeight / fallWindow;
    const visibleEnd = current + fallWindow;
    const activeKeyParts = new Map();
    const visibleNotes = [];
    const pianoWindow = temporalWindow(pianoRollTemporalIndex || buildTemporalIndex(notes), current, visibleEnd + 0.0001);

    const lastNoteByPart = new Map();
    for (let noteIndex = pianoWindow.start; noteIndex < pianoWindow.end; noteIndex++) {
      const note = pianoWindow.list[noteIndex];
      const start = Math.max(0, Number(note.start) || 0);
      const noteDuration = Math.max(0.02, Number(note.durationSec) || 0.02);
      const end = start + noteDuration;
      const partKey = Number(note.part ?? 0);
      const lastNote = lastNoteByPart.get(partKey);
      lastNoteByPart.set(partKey, { midi: Number(note.midi) || 0, end });
      const slurFromMidi = note.slurFromMidi != null ? note.slurFromMidi
        : (note.slur && lastNote && lastNote.midi !== (Number(note.midi) || 0) && Math.abs(lastNote.end - start) < 0.01 ? lastNote.midi : null);
      // 노트의 아래쪽 끝은 발음 시작점, 위쪽 끝은 발음 종료점이다.
      // 시작점이 건반 구분선에 닿는 순간 소리가 나고, 종료점이 구분선을 지나면 완전히 사라진다.
      if (end <= current) continue;
      const midi = clampInt(Number(note.midi) || 0, 0, 127);
      if (midi < pianoRollKeyMin || midi > pianoRollKeyMax) continue;
      const part = clampInt(Number(note.part ?? 0), 0, PART_SLOT_MAX - 1);
      const muted = Boolean(note.muted);
      const active = start <= current + 0.012 && end >= current - 0.026;
      if (active) {
        const previous = activeKeyParts.get(midi);
        // 같은 건반에 음소거/재생 채널이 동시에 있으면 실제로 들리는 채널을 우선 표시한다.
        if (!previous || (previous.muted && !muted)) activeKeyParts.set(midi, { part, muted });
      }
      visibleNotes.push({ start, end, noteDuration, midi, part, active, muted, slurFromMidi });
    }

    const colors = buildPianoRollCanvasColors();
    const tempoMap = getPianoRollTempoMap();
    drawPianoRollCanvasGrid(
      ctx,
      width,
      fallAreaHeight,
      keyLayout,
      pianoRollKeyMin,
      pianoRollKeyMax,
      current,
      visibleEnd,
      pxPerSec,
      tempoMap,
      colors
    );
    drawPianoRollCanvasNotes(ctx, width, fallAreaHeight, keyLayout, visibleNotes, current, pxPerSec, colors);
    drawPianoRollCanvasTempoLines(
      ctx,
      width,
      fallAreaHeight,
      scheduleCache?.tempoMarkers || [],
      current,
      visibleEnd,
      pxPerSec,
      colors
    );
    drawPianoRollCanvasSplitMarkers(
      ctx,
      width,
      fallAreaHeight,
      (!playbackSourceOverride && !playbackMidiOriginalOverride) ? getScoreSplitMarkers() : [],
      current,
      visibleEnd,
      pxPerSec,
      colors
    );
    drawPianoRollCanvasKeyboard(ctx, width, fallAreaHeight, keyHeight, keyLayout, pianoRollKeyMin, pianoRollKeyMax, activeKeyParts, colors);

    ctx.save();
    ctx.strokeStyle = colors.tempoActive;
    ctx.lineWidth = 2;
    ctx.shadowColor = colors.tempoActive;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(0, fallAreaHeight + 0.5);
    ctx.lineTo(width, fallAreaHeight + 0.5);
    ctx.stroke();
    ctx.restore();

    if (pianoRollRangeLabel) {
      const shown = visibleNotes.length;
      const total = notes.length;
      pianoRollRangeLabel.textContent = `${noteNameForMidi(pianoRollKeyMin)}–${noteNameForMidi(pianoRollKeyMax)} · ${shown}/${total}`;
    }
  }

  function updatePlaybackCodeHighlight(currentSec) {
    if (playbackSourceOverride || playbackMidiOriginalOverride) {
      clearPlaybackCodeHighlight();
      return;
    }
    const noteList = Array.isArray(scheduleCache?.notes) ? scheduleCache.notes : [];
    const restList = Array.isArray(scheduleCache?.rests) ? scheduleCache.rests : [];
    if (!noteList.length && !restList.length) {
      clearPlaybackCodeHighlight();
      return;
    }

    const current = Math.max(0, Number(currentSec) || 0);
    const scanBucket = Math.floor(current * 30);
    const scanSignature = `${scheduleCacheVersion}|${activeTabName}|${noteList.length}|${restList.length}|${partMuteStates.map(v => v ? "1" : "0").join("")}`;
    if (scanBucket === activePlaybackScanBucket && scanSignature === activePlaybackScanSignature) return;
    activePlaybackScanBucket = scanBucket;
    activePlaybackScanSignature = scanSignature;
    const temporalIndexes = ensureScheduleTemporalIndexes();
    const noteWindow = temporalWindow(temporalIndexes.notes, current - ACTIVE_CODE_RELEASE_SEC, current + ACTIVE_CODE_LOOKAHEAD_SEC + 0.0001);
    const restWindow = temporalWindow(temporalIndexes.rests, current - ACTIVE_CODE_RELEASE_SEC, current + ACTIVE_CODE_LOOKAHEAD_SEC + 0.0001);
    const mainRanges = [];
    const partRanges = Array.from({ length: PART_SLOT_MAX }, () => []);
    const activePartIndex = getActiveEditorPartIndex();
    const collectMainRanges = activeTabName === "main";

    const collectSourceRanges = (item, part) => {
      const sourceRanges = Array.isArray(item.sourceRanges) && item.sourceRanges.length
        ? item.sourceRanges
        : [{ start: item.sourceStart, end: item.sourceEnd, globalStart: item.globalSourceStart, globalEnd: item.globalSourceEnd }];

      for (const range of sourceRanges) {
        const partStart = Number(range?.start);
        const partEnd = Number(range?.end);
        const globalStart = Number(range?.globalStart);
        const globalEnd = Number(range?.globalEnd);
        if (part === activePartIndex && Number.isFinite(partStart) && Number.isFinite(partEnd) && partEnd > partStart) {
          partRanges[part].push({ start: partStart, end: partEnd });
        }
        if (collectMainRanges && Number.isFinite(globalStart) && Number.isFinite(globalEnd) && globalEnd > globalStart) {
          mainRanges.push({ start: globalStart, end: globalEnd });
        }
      }
    };

    const isCurrentItem = (item) => {
      const start = Number(item.start) || 0;
      const end = start + Math.max(0, Number(item.durationSec) || 0);
      return current + ACTIVE_CODE_LOOKAHEAD_SEC >= start && current <= end + ACTIVE_CODE_RELEASE_SEC;
    };

    for (let noteIndex = noteWindow.start; noteIndex < noteWindow.end; noteIndex++) {
      const note = noteWindow.list[noteIndex];
      const part = clampInt(Number(note?.part ?? 0), 0, PART_SLOT_MAX - 1);
      if (partMuteStates[part]) continue;
      if (Number(note?.volume ?? 0) <= 0) continue;
      if (!isCurrentItem(note)) continue;
      collectSourceRanges(note, part);
    }

    for (let restIndex = restWindow.start; restIndex < restWindow.end; restIndex++) {
      const rest = restWindow.list[restIndex];
      const part = clampInt(Number(rest?.part ?? 0), 0, PART_SLOT_MAX - 1);
      if (partMuteStates[part]) continue;
      if (!isCurrentItem(rest)) continue;
      collectSourceRanges(rest, part);
    }

    const compactMain = compactCodeRanges(mainRanges);
    const compactParts = partRanges.map(compactCodeRanges);
    const signature = buildActiveCodeSignature(compactMain, compactParts);
    if (signature === activePlaybackCodeSignature) return;

    activePlaybackCodeSignature = signature;
    activePlaybackMainRanges = compactMain;
    activePlaybackPartRanges = compactParts;
    updateVisibleHighlight();
  }

  function clearPlaybackCodeHighlight() {
    if (!activePlaybackCodeSignature && activePlaybackMainRanges.length === 0 && activePlaybackPartRanges.every(r => !r.length)) return;
    activePlaybackCodeSignature = "";
    activePlaybackScanBucket = -1;
    activePlaybackScanSignature = "";
    activePlaybackMainRanges = [];
    activePlaybackPartRanges = Array.from({ length: PART_SLOT_MAX }, () => []);
    updateVisibleHighlight();
  }

  function compactCodeRanges(ranges) {
    const sorted = Array.from(ranges || [])
      .map(r => ({ start: Math.max(0, Math.floor(Number(r.start) || 0)), end: Math.max(0, Math.ceil(Number(r.end) || 0)) }))
      .filter(r => r.end > r.start)
      .sort((a, b) => a.start - b.start || a.end - b.end);
    const out = [];
    for (const range of sorted) {
      const last = out[out.length - 1];
      if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
      else out.push({ ...range });
    }
    return out;
  }

  function buildActiveCodeSignature(mainRanges, partRanges) {
    const main = (mainRanges || []).map(r => `m${r.start}:${r.end}`).join("|");
    const parts = (partRanges || []).map((ranges, i) => ranges.map(r => `p${i}:${r.start}:${r.end}`).join("|")).join("|");
    return `${main}#${parts}`;
  }

  function renderColoredMml(text, activeRanges = [], splitMarkers = []) {
    const s = normalizeMmlForDisplay(text);
    const classes = createClassBuckets(s.length);
    const at = s.indexOf("@");
    const lastSemi = s.lastIndexOf(";");
    const hasHeader = /^\s*MML\s*@/i.test(s) && at >= 0;
    const bodyStart = hasHeader ? at + 1 : 0;
    const bodyEnd = lastSemi >= bodyStart ? lastSemi : s.length;

    if (hasHeader) addRangeClass(classes, 0, bodyStart, "mml-prefix");
    if (lastSemi >= bodyStart) addRangeClass(classes, bodyEnd, s.length, "mml-suffix");
    for (let i = bodyStart; i < bodyEnd; i++) {
      if (s[i] === ",") addRangeClass(classes, i, i + 1, "mml-separator");
    }

    const detailedParts = typeof splitMmlPartsDetailed === "function" ? splitMmlPartsDetailed(s).slice(0, PART_SLOT_MAX) : [];
    detailedParts.forEach((info, index) => {
      const partClass = `ch${index}`;
      addRangeClass(classes, info.sourceStart, info.sourceEnd, partClass);
      const invalid = findInvalidPartChars(info.text);
      invalid.forEach(pos => addRangeClass(classes, info.sourceStart + pos, info.sourceStart + pos + 1, "invalid-code"));
      const irregularRanges = findIrregularPartRanges(info.text);
      for (const range of irregularRanges) addRangeClass(classes, info.sourceStart + range.start, info.sourceStart + range.end, "irregular-length-code");
      const tempoRanges = findTempoHighlightRanges(info.text, invalid);
      for (const range of tempoRanges) addRangeClass(classes, info.sourceStart + range.start, info.sourceStart + range.end, "tempo-code");
    });

    for (const range of activeRanges || []) addRangeClass(classes, range.start, range.end, "mml-active-code");
    return renderClassedText(s, classes, splitMarkers);
  }

  function renderPartWithErrors(part, activeRanges = [], splitMarkers = []) {
    const text = String(part || "");
    const classes = createClassBuckets(text.length);
    const invalid = findInvalidPartChars(text);
    invalid.forEach(pos => addRangeClass(classes, pos, pos + 1, "invalid-code"));
    const irregularRanges = findIrregularPartRanges(text);
    for (const range of irregularRanges) addRangeClass(classes, range.start, range.end, "irregular-length-code");
    const tempoRanges = findTempoHighlightRanges(text, invalid);
    for (const range of tempoRanges) addRangeClass(classes, range.start, range.end, "tempo-code");
    for (const range of activeRanges || []) addRangeClass(classes, range.start, range.end, "mml-active-code");
    return renderClassedText(text, classes, splitMarkers);
  }

  window.__mobibardRenderSourceHighlight = (text, index) => (
    index < 0 ? renderColoredMml(text, [], []) : renderPartWithErrors(text, [], [])
  );

  function createClassBuckets(length) {
    return Array.from({ length: Math.max(0, Number(length) || 0) }, () => []);
  }

  function addRangeClass(classes, start, end, className) {
    if (!className || !classes?.length) return;
    const from = Math.max(0, Math.min(classes.length, Math.floor(Number(start) || 0)));
    const to = Math.max(from, Math.min(classes.length, Math.ceil(Number(end) || 0)));
    for (let i = from; i < to; i++) {
      if (!classes[i].includes(className)) classes[i].push(className);
    }
  }

  function renderScoreSplitMarker(marker) {
    const id = Math.max(1, Math.round(Number(marker?.id) || 1));
    const partIndex = Number.isInteger(marker?.partIndex) ? marker.partIndex : -1;
    const time = Math.max(0, Number(marker?.time) || 0);
    const label = escapeHtml(String(marker?.label || `S${id}`));
    const title = escapeHtml(`${label} · ${formatTime(time)}`);
    return `<span class="mml-split-marker" data-score-split-id="${id}" data-score-split-part="${partIndex}" data-score-split-time="${time}" title="${title}" role="button" tabindex="0" aria-label="${title}"><span class="mml-split-marker-label">${label}</span></span>`;
  }

  function renderClassedText(text, classes, splitMarkers = []) {
    const s = String(text || "");
    if (!s) return "";
    const markerMap = new Map();
    for (const marker of splitMarkers || []) {
      const position = Math.max(0, Math.min(s.length, Math.round(Number(marker?.position) || 0)));
      if (!markerMap.has(position)) markerMap.set(position, []);
      markerMap.get(position).push(marker);
    }
    for (const list of markerMap.values()) {
      list.sort((a, b) => Number(a?.id || 0) - Number(b?.id || 0) || Number(a?.partIndex || 0) - Number(b?.partIndex || 0));
    }

    let out = "";
    let runStart = 0;
    let runKey = (classes[0] || []).join(" ");
    const flush = (to) => {
      if (to <= runStart) return;
      const chunk = escapeHtml(s.slice(runStart, to));
      out += runKey ? `<span class="${runKey}">${chunk}</span>` : chunk;
      runStart = to;
    };
    const appendMarkers = position => {
      const list = markerMap.get(position);
      if (!list?.length) return;
      for (const marker of list) out += renderScoreSplitMarker(marker);
    };

    appendMarkers(0);
    for (let i = 1; i < s.length; i++) {
      if (markerMap.has(i)) {
        flush(i);
        appendMarkers(i);
        runKey = (classes[i] || []).join(" ");
      }
      const key = (classes[i] || []).join(" ");
      if (key === runKey) continue;
      flush(i);
      runKey = key;
    }
    flush(s.length);
    appendMarkers(s.length);
    return out;
  }

  function findTempoHighlightRanges(part, invalid = new Set()) {
    const text = String(part || "");
    const ranges = [];
    const re = /[tT]\s*\d+/g;
    let match;
    while ((match = re.exec(text))) {
      const start = match.index;
      const end = start + match[0].length;
      let hasInvalid = false;
      for (let i = start; i < end; i++) {
        if (invalid.has(i)) { hasInvalid = true; break; }
      }
      if (!hasInvalid) ranges.push({ start, end });
    }
    return ranges;
  }

  function findIrregularPartRanges(part) {
    try {
      const info = analyzeIrregularMmlLengths(String(part || ""));
      return (info?.occurrences || [])
        .map(item => ({
          start: Math.max(0, Number(item?.start) || 0),
          end: Math.max(0, Number(item?.end) || 0)
        }))
        .filter(range => range.end > range.start);
    } catch (_) {
      return [];
    }
  }

  function findInvalidPartChars(part) {
    const s = String(part || "");
    const invalid = new Set();
    let i = 0;

    const mark = (from, to) => {
      const end = Math.max(from + 1, to);
      for (let p = Math.max(0, from); p < Math.min(s.length, end); p++) invalid.add(p);
    };
    const skipSpace = () => { while (i < s.length && /\s/.test(s[i])) i++; };
    const readNumberRange = () => {
      const start = i;
      while (i < s.length && /\d/.test(s[i])) i++;
      return { start, end: i, text: s.slice(start, i), value: i > start ? Number(s.slice(start, i)) : null };
    };
    const readDots = () => { while (s[i] === ".") i++; };
    const readLength = (cmdStart, explicitRequired) => {
      const n = readNumberRange();
      if (n.value == null) {
        if (explicitRequired) mark(cmdStart, i);
        readDots();
        return;
      }
      if (!Number.isFinite(n.value) || n.value <= 0) mark(n.start, n.end);
      readDots();
    };
    const isNote = ch => "cdefgab".includes(ch);
    const hasTieTargetAhead = from => {
      let j = from;
      const skipAheadSpace = () => { while (j < s.length && /\s/.test(s[j])) j++; };
      const readAheadDigits = () => {
        const start = j;
        while (j < s.length && /\d/.test(s[j])) j++;
        return j > start;
      };

      while (j < s.length) {
        skipAheadSpace();
        if (j >= s.length) return false;

        const raw = s[j];
        const lower = raw.toLowerCase();
        if (isNote(lower) || lower === "r" || lower === "n") return true;

        if (raw === ">" || raw === "<") {
          j++;
          continue;
        }

        if ("tolv".includes(lower)) {
          j++;
          if (!readAheadDigits()) return false;
          if (lower === "l") {
            while (s[j] === ".") j++;
          }
          continue;
        }

        return false;
      }
      return false;
    };

    while (i < s.length) {
      skipSpace();
      if (i >= s.length) break;
      const start = i;
      const ch = s[i];
      const lower = ch.toLowerCase();

      if (isNote(lower)) {
        if (ch !== lower) mark(start, start + 1);
        i++;
        if (s[i] === "+" || s[i] === "#" || s[i] === "-") i++;
        readLength(start, false);
      } else if (lower === "r") {
        if (ch !== "r") mark(start, start + 1);
        i++;
        readLength(start, false);
      } else if (lower === "n") {
        if (ch !== "n") mark(start, start + 1);
        i++;
        const n = readNumberRange();
        if (n.value == null) mark(start, i);
        else if (n.value < 0 || n.value > 127) mark(n.start, n.end);
        readDots();
      } else if (lower === "t") {
        if (ch !== "T") mark(start, start + 1);
        i++;
        const n = readNumberRange();
        if (n.value == null) mark(start, i);
        else if (n.value < 32 || n.value > 255) mark(n.start, n.end);
      } else if (lower === "o") {
        if (ch !== "O") mark(start, start + 1);
        i++;
        const n = readNumberRange();
        if (n.value == null) mark(start, i);
        else if (n.value < 0 || n.value > 9) mark(n.start, n.end);
      } else if (lower === "l") {
        if (ch !== "L") mark(start, start + 1);
        i++;
        const n = readNumberRange();
        if (n.value == null || !Number.isFinite(n.value) || n.value <= 0) mark(n.start === n.end ? start : n.start, n.end);
        readDots();
      } else if (lower === "v") {
        if (ch !== "V") mark(start, start + 1);
        i++;
        const n = readNumberRange();
        if (n.value == null) mark(start, i);
        else if (n.value < 0 || n.value > 15) mark(n.start, n.end);
      } else if (ch === ">" || ch === "<") {
        i++;
      } else if (ch === "&") {
        i++;
        if (!hasTieTargetAhead(i)) mark(start, start + 1);
      } else if (ch === "." || ch === "+" || ch === "#" || ch === "-" || ch === "[" || ch === "]" || ch === ";" || ch === ",") {
        mark(start, start + 1);
        i++;
      } else if (/\d/.test(ch)) {
        const n = readNumberRange();
        mark(n.start, n.end);
      } else {
        mark(start, start + 1);
        i++;
      }
    }
    return invalid;
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  }


  window.MobibardMidiEditor = {
    hasSource() { return Boolean(pendingMidiImport && pendingMidiSettings); },
    // 확정된 악기 구성은 두고 다시 변환한다(드럼 재해석 켬/끔).
    reconvert() { requestMidiConvert({ force: true, reason: "quantize" }); },
    isDirty() {
      // 악기 선택 확인은 채널/악기 배정 변경에만 사용한다. 양자화 변경은
      // 별도로 즉시 재계산되므로 여기의 dirty 상태에 포함하지 않는다.
      return hasPendingMidiInstrumentChanges();
    },
    async buildPendingPreviewMml() {
      if (!pendingMidiImport || !pendingMidiSettings) return "";
      const options = collectMidiConvertOptions();
      await waitForBrowserPaint();
      const { result, presetKeys } = runMidiArrangeConvert(options);
      previewPartPresetKeys = presetKeys;
      return normalizeImportedFullMml(result.mml, { trimBeats: result.leadBeats }).mml;
    },
    cancelPending() {
      if (!pendingMidiSettings || !midiAppliedSettingsSnapshot) return false;
      pendingMidiSettings = cloneMidiPendingSettings(midiAppliedSettingsSnapshot);
      previewPartPresetKeys = null;
      updateMidiConvertSummary();
      updateMidiQuantizeToggle();
      renderMidiRoleList();
      renderActiveMidiInstrumentList();
      updateMidiRoleControls();
      try { window.dispatchEvent(new CustomEvent("mobibard:midi-settings-cancelled")); } catch (_) {}
      return true;
    },
    exportSessionState() {
      if (!pendingMidiImport || !pendingMidiSettings) return null;
      return {
        version: 1,
        pendingMidiImport: cloneMidiImportData(pendingMidiImport),
        pendingMidiSettings: cloneMidiPendingSettings(pendingMidiSettings),
        appliedSettings: cloneMidiPendingSettings(midiAppliedSettingsSnapshot || pendingMidiSettings),
        lastAppliedSignature: midiLastAppliedSignature,
        sectionOpenState: Object.fromEntries(
          MIDI_INSTRUMENT_CATEGORY_ORDER
            .filter(category => midiInstrumentSectionOpenState.has(category))
            .map(category => [category, midiInstrumentSectionOpenState.get(category) !== false])
        )
      };
    },
    restoreSessionState(snapshot) { return restoreMidiPlayerUiSnapshot(snapshot); }
  };
};
