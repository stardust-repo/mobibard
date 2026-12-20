(() => {
  "use strict";

  const {
    clamp,
    clampInt,
    shortError,
    base64ToUint8Array,
    parseMabinogiMml,
    buildSchedule,
    composeMml,
    parseMidi: parseMidiDocument,
    normalizeMidiTempoEvents,
    parseSoundBank: parseSoundBankSource,
    loadDefaultSoundBank,
    findSoundBankPreset,
    prepareNotes,
    schedulePreparedNotes,
  } = window.MobiBeatsPlugins;
  const Source = window.MobiBeatsSource;
  // 다국어(js/i18n.js): T("한국어 {0}", [값]) · N(숫자)
  const I18N = window.MobiBeatsI18n || { t: (text) => text, number: (value) => Number(value || 0).toLocaleString(I18N.locale), locale: "ko-KR", apply() {}, lang: "ko" };
  const T = (text, values) => I18N.t(text, values);
  const N = (value) => I18N.number(value);

  const APP_VERSION = "6.4.0";
  const PART_LABELS = ["멜로디", "화음1", "화음2", "화음3", "화음4", "화음5"];
  const KEY_CONFIGS = {
    4: [
      { code: "KeyD", label: "D" },
      { code: "KeyF", label: "F" },
      { code: "KeyJ", label: "J" },
      { code: "KeyK", label: "K" }
    ],
    5: [
      { code: "KeyD", label: "D" },
      { code: "KeyF", label: "F" },
      { code: "Space", label: "SPACE" },
      { code: "KeyJ", label: "J" },
      { code: "KeyK", label: "K" }
    ],
    6: [
      { code: "KeyS", label: "S" },
      { code: "KeyD", label: "D" },
      { code: "KeyF", label: "F" },
      { code: "KeyJ", label: "J" },
      { code: "KeyK", label: "K" },
      { code: "KeyL", label: "L" }
    ]
  };
  const LANE_COLORS = ["#53d9ff", "#8d91ff", "#d778ff", "#ff72bd", "#ffb35e", "#67eea2"];
  const JUDGE_WINDOWS = Object.freeze({
    Perfect: 0.055,
    Great: 0.09,
    GoodEarly: 0.18,
    GoodLate: 0.26
  });
  const JUDGE_WEIGHTS = Object.freeze({ Perfect: 1.5, Great: 1, Good: 0.8, Miss: 0 });
  const LONG_NOTE_SCORE_MULTIPLIER = 2;
  const DIFFICULTY_LABELS = Object.freeze({ easy: "EASY", normal: "NORMAL", hard: "HARD" });
  const DIFFICULTY_PROFILES = Object.freeze({
    // maxGroupsPerSec: 1초 창 안에 둘 수 있는 입력(동시 노트 묶음) 수. minGroupGap: 묶음 사이 최소 간격(초).
    easy: { minGroupGap: 0.2, maxGroupsPerSec: 2.6, maxChord: 1 },
    normal: { minGroupGap: 0.13, maxGroupsPerSec: 4.4, maxChord: 2 },
    hard: { minGroupGap: 0, maxGroupsPerSec: Infinity, maxChord: 6 }
  });
  const NOTE_SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  const LONG_NOTE_BEATS = 2;
  // 마비노기는 모든 음을 3초 뒤에 놓는다(공용 MabiUtils 값). 장노트도 소리가 나는 동안까지만 잡는다.
  const MAX_SUSTAIN_SEC = Number(window.MabiUtils?.MABI_MAX_SUSTAIN_SECONDS) || 3;
  const MIN_LONG_NOTE_SEC = 0.45;
  const PERCUSSION_KINDS = Object.freeze({ drum: "drum", metal: "metal" });
  const LONG_RELEASE_GRACE = 0.12;
  const MISSED_NOTE_FALL_PX_PER_SEC = 360;
  const HIT_EFFECT_DURATION = 0.44;
  const HOLD_EFFECT_DURATION = 0.32;
  const LONG_COMPLETE_EFFECT_DURATION = 0.56;
  const MISS_EFFECT_DURATION = 0.22;
  const MAX_ACTIVE_HIT_EFFECTS = 6;
  const TAP_NOTE_HEIGHT_SCALE = 1.5;
  const COUNTDOWN_LEAD = 3.2;
  const RESUME_LEAD = 0.75;
  const AUDIO_LOOKAHEAD = 1.1;
  const AUDIO_INTERVAL_MS = 80;
  // 채널 악기는 기본 음원의 모비바드 악기 id다(source-loader.js · default-instrument-map.js).
  const DEFAULT_INSTRUMENT = "piano";
  const NOTE_OFFSET_MIN_MS = -300;
  const NOTE_OFFSET_MAX_MS = 300;
  const STORAGE_KEY = "mml-rhythm-stage-score-v1";
  const KEY_BINDINGS_STORAGE_KEY = "mobibeats-key-bindings-v1";
  const SETTINGS_STORAGE_KEY = "mobibeats-settings-v1";
  const RECORDS_STORAGE_KEY = "mobibeats-records-v1";
  const RECENT_STORAGE_KEY = "mobibeats-recent-v1";
  const RECENT_LIMIT = 8;
  const RECORD_SONG_LIMIT = 200;
  // 결과 화면의 오프셋 제안: 맞힌 노트가 이만큼 이상이고, 입력이 가운데값으로 이만큼 이상 어긋났을 때만.
  const OFFSET_SUGGEST_MIN_SAMPLES = 16;
  const OFFSET_SUGGEST_MIN_MS = 10;
  const OFFSET_STORAGE_KEY = "mml-rhythm-stage-note-offset-v1";
  const MESSAGE_LOAD_TYPES = new Set(["LOAD_RHYTHM_SCORE", "MML_RHYTHM_LOAD", "MML_RHYTHM_SCORE", "MML_RHYTHM_OPEN"]);
  const SAMPLE_SCORE = Object.freeze({
    title: T("별빛 산책"),
    mml: "MML@t144v12o5l8cdefgab>c4<bagfedc4e8g8>c8<g8e4d4c2,t144v9o4l4c2g2a2f2c2g2c1,t144v8o3l4e2d2c2a2g2e2c1,t144v10o2l4c2c2f2g2c2g2c1;",
    instruments: ["flute", "violin", "harp", "lute", "piano", "piano"]
  });

  const $ = (id) => document.getElementById(id);
  const dom = {
    app: $("app"),
    canvas: $("gameCanvas"),
    viewport: $("gameViewport"),
    laneKeys: $("laneKeys"),
    scoreInfoBtn: $("scoreInfoBtn"),
    pauseBtn: $("pauseBtn"),
    speedBtn: $("speedBtn"),
    speedValue: $("speedValue"),
    offsetBtn: $("offsetBtn"),
    offsetValue: $("offsetValue"),
    volumeSlider: $("volumeSlider"),
    volumeValue: $("volumeValue"),
    fullscreenBtn: $("fullscreenBtn"),
    closeBtn: $("closeBtn"),
    hudSongTitle: $("hudSongTitle"),
    hudChartInfo: $("hudChartInfo"),
    scoreValue: $("scoreValue"),
    progressFill: $("progressFill"),
    currentTime: $("currentTime"),
    totalTime: $("totalTime"),
    comboDisplay: $("comboDisplay"),
    comboValue: $("comboValue"),
    judgementDisplay: $("judgementDisplay"),
    judgementText: $("judgementText"),
    judgementOffset: $("judgementOffset"),
    countdownDisplay: $("countdownDisplay"),
    audioStatus: $("audioStatus"),
    startOverlay: $("startOverlay"),
    startTitle: $("startTitle"),
    startSubtitle: $("startSubtitle"),
    difficultyControl: $("difficultyControl"),
    keyModeControl: $("keyModeControl"),
    startKeyMode: $("startKeyMode"),
    startNoteCount: $("startNoteCount"),
    startLongCount: $("startLongCount"),
    startLevel: $("startLevel"),
    startDuration: $("startDuration"),
    startChannelCount: $("startChannelCount"),
    startKeyGuide: $("startKeyGuide"),
    chartPreview: $("chartPreview"),
    chartPreviewCaption: $("chartPreviewCaption"),
    startStatus: $("startStatus"),
    startBtn: $("startBtn"),
    startInfoBtn: $("startInfoBtn"),
    helpBtn: $("helpBtn"),
    pauseOverlay: $("pauseOverlay"),
    resumeBtn: $("resumeBtn"),
    restartBtn: $("restartBtn"),
    pauseInfoBtn: $("pauseInfoBtn"),
    quitBtn: $("quitBtn"),
    resultOverlay: $("resultOverlay"),
    resultRank: $("resultRank"),
    resultScore: $("resultScore"),
    resultPerfect: $("resultPerfect"),
    resultGreat: $("resultGreat"),
    resultGood: $("resultGood"),
    resultMiss: $("resultMiss"),
    resultCombo: $("resultCombo"),
    resultAccuracy: $("resultAccuracy"),
    resultMessage: $("resultMessage"),
    retryBtn: $("retryBtn"),
    resultInfoBtn: $("resultInfoBtn"),
    resultCloseBtn: $("resultCloseBtn"),
    scoreDialog: $("scoreDialog"),
    scoreForm: $("scoreForm"),
    songTitleInput: $("songTitleInput"),
    mmlInput: $("mmlInput"),
    instrumentRows: $("instrumentRows"),
    scoreChannelCount: $("scoreChannelCount"),
    allPianoBtn: $("allPianoBtn"),
    defaultInstrumentsBtn: $("defaultInstrumentsBtn"),
    soundBankState: $("soundBankState"),
    scoreParseStatus: $("scoreParseStatus"),
    loadSampleBtn: $("loadSampleBtn"),
    openFileBtn: $("openFileBtn"),
    recentBtn: $("recentBtn"),
    settingsBtn: $("settingsBtn"),
    startBest: $("startBest"),
    resultRecord: $("resultRecord"),
    resultOffset: $("resultOffset"),
    resultOffsetText: $("resultOffsetText"),
    applyOffsetSuggestionBtn: $("applyOffsetSuggestionBtn"),
    recentDialog: $("recentDialog"),
    recentList: $("recentList"),
    clearRecentBtn: $("clearRecentBtn"),
    settingsDialog: $("settingsDialog"),
    keyBindingRows: $("keyBindingRows"),
    keyBindingStatus: $("keyBindingStatus"),
    muteMissToggle: $("muteMissToggle"),
    resetKeysBtn: $("resetKeysBtn"),
    dialogOpenFileBtn: $("dialogOpenFileBtn"),
    songFileInput: $("songFileInput"),
    dropOverlay: $("dropOverlay"),
    applyScoreBtn: $("applyScoreBtn"),
    offsetDialog: $("offsetDialog"),
    offsetForm: $("offsetForm"),
    noteOffsetSlider: $("noteOffsetSlider"),
    offsetDialogValue: $("offsetDialogValue"),
    helpDialog: $("helpDialog"),
    toast: $("toast")
  };

  const ctx2d = dom.canvas.getContext("2d", { alpha: false });
  const hitEffectSpriteCache = new Map();
  const state = {
    title: SAMPLE_SCORE.title,
    sourceType: "mml",
    sourceLabel: "MML",
    sourceConverted: false,
    sourceMetadata: null,
    mml: SAMPLE_SCORE.mml,
    instruments: [...SAMPLE_SCORE.instruments],
    instrumentBaseline: [...SAMPLE_SCORE.instruments],
    chartParts: [true, true, true, true, true, true],
    parsed: null,
    schedule: null,
    activeParts: [],
    keyCount: 4,
    keyConfig: KEY_CONFIGS[4],
    difficulty: "normal",
    chartNotes: [],
    laneNotes: [],
    chartDropped: 0,
    chartLevel: 1,
    maxRawScore: 1,
    status: "ready",
    speedIndex: 1,
    volume: 1,
    noteOffsetMs: 0,
    score: 0,
    rawScore: 0,
    combo: 0,
    maxCombo: 0,
    counts: { Perfect: 0, Great: 0, Good: 0, Miss: 0 },
    nextMissIndex: 0,
    laneCursor: [],
    lanePressed: [],
    heldLongByLane: [],
    pointerLanes: new Map(),
    effects: [],
    audioCtx: null,
    masterGain: null,
    soundFont: null,
    soundFontPromise: null,
    soundFontError: null,
    loadingFile: false,
    keyBindings: {},
    muteMiss: true,
    bindingCapture: null,
    preparedIdByKey: new Map(),
    offsetSuggestionMs: null,
    lastRecordResult: null,
    dragDepth: 0,
    preparedAudioNotes: null,
    audioGainScale: 1,
    audioMode: "loading",
    songStartCtxTime: 0,
    pauseSongTime: 0,
    activeSources: [],
    scheduledAudioIds: new Set(),
    schedulerTimer: 0,
    animationFrame: 0,
    lastFrameTime: 0,
    previousFrameTimestampMs: 0,
    frameDeltaEma: 1 / 60,
    effectQuality: 1,
    canvasWidth: 0,
    canvasHeight: 0,
    canvasDpr: 1,
    stars: createStars(92),
    toastTimer: 0,
    judgementTimer: 0,
    comboTimer: 0,
    audioStatusTimer: 0,
    resumeAfterDialog: false,
    scoreDialogApplied: false,
    scoreDialogOpenedFromPause: false,
    embedded: window.parent !== window,
    pendingStart: false,
    countdownLabel: "",
    dialogDraftInstruments: null,
    dialogDraftChartParts: null,
    dialogDefaultInstruments: [...SAMPLE_SCORE.instruments],
    dialogParseTimer: 0
  };

  function init() {
    I18N.apply(document.body);
    renderLanguageSelect();
    if (state.embedded) document.documentElement.classList.add("embedded");
    state.keyBindings = readKeyBindings();
    state.keyConfig = keyConfigFor(state.keyCount);
    state.muteMiss = readSettings().muteMiss !== false;
    if (dom.muteMissToggle) dom.muteMissToggle.checked = state.muteMiss;
    bindEvents();
    renderInstrumentRows(state.instruments);
    setVolume(state.volume);
    state.noteOffsetMs = readSavedNoteOffset();
    setNoteOffsetMs(state.noteOffsetMs, { persist: false });
    updateSpeedUi();
    resizeCanvas();
    prewarmHitEffectSprites();

    const saved = readSavedScore();
    const initial = saved || SAMPLE_SCORE;
    try {
      applyScoreData(initial, { persist: false, source: saved ? "saved" : "sample" });
    } catch (err) {
      setStartError(shortError(err));
      applyScoreData(SAMPLE_SCORE, { persist: false, source: "sample" });
    }

    state.soundFontPromise = loadSoundFont();
    state.animationFrame = requestAnimationFrame(frameLoop);
    announceReady();
    readHandoff();
  }

  // ---- 다른 제품에서 넘겨받기(plugins/common/mobibeats-link.js) ----
  // 주소의 #handoff=id 로 같은 출처 localStorage 를 먼저 읽고, 없으면 연 창에 준비 신호를 보내 postMessage 로 받는다.
  const HANDOFF_KEY = "mobibard.mobibeats.handoff";
  const HANDOFF_MAX_AGE_MS = 10 * 60 * 1000;

  function readHandoff() {
    const match = /(?:^|[#&])handoff=([a-z0-9]+)/i.exec(location.hash || "");
    if (!match) return;
    const id = match[1];
    try { history.replaceState(null, "", location.pathname + location.search); } catch (_) {}
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(HANDOFF_KEY) || "null"); } catch (_) {}
    if (stored && stored.id === id && Date.now() - Number(stored.at || 0) < HANDOFF_MAX_AGE_MS) {
      try { localStorage.removeItem(HANDOFF_KEY); } catch (_) {}
      applyHandoff(stored.payload);
      return;
    }
    const opener = window.opener;
    if (!opener) return;
    const onMessage = (event) => {
      const data = event.data;
      if (!data || data.type !== "mobibeats:song" || data.id !== id || event.source !== opener) return;
      if (location.origin !== "null" && event.origin !== location.origin) return;
      window.removeEventListener("message", onMessage);
      applyHandoff(data.payload);
    };
    window.addEventListener("message", onMessage);
    setTimeout(() => window.removeEventListener("message", onMessage), 60000);
    try { opener.postMessage({ type: "mobibeats:ready", id }, location.origin === "null" ? "*" : location.origin); } catch (_) {}
  }

  function applyHandoff(payload) {
    if (!payload || typeof payload !== "object") return;
    try {
      const info = applyScoreData({
        title: payload.title,
        mml: payload.mml,
        instruments: Array.isArray(payload.instruments) ? payload.instruments : undefined,
        chartParts: payload.chartParts,
        sourceLabel: payload.sourceLabel,
        keyCount: state.keyCount,
        difficulty: state.difficulty,
        noteOffsetMs: state.noteOffsetMs
      }, { persist: true, source: "handoff" });
      showToast(T("{0} · {1}채널 · 노트 {2}개", [state.title, info.channelCount, N(info.noteCount)]));
    } catch (err) {
      showToast(T("곡을 받지 못했습니다: {0}", [shortError(err)]));
    }
  }

  function bindEvents() {
    dom.startBtn.addEventListener("click", () => void startGame());
    dom.retryBtn.addEventListener("click", () => void startGame());
    dom.resumeBtn.addEventListener("click", () => void resumeGame());
    dom.restartBtn.addEventListener("click", () => void startGame());
    dom.quitBtn.addEventListener("click", returnToStart);
    dom.resultCloseBtn.addEventListener("click", returnToStart);
    dom.pauseBtn.addEventListener("click", togglePause);

    dom.scoreInfoBtn.addEventListener("click", openScoreDialog);
    dom.startInfoBtn.addEventListener("click", openScoreDialog);
    dom.pauseInfoBtn.addEventListener("click", openScoreDialog);
    dom.resultInfoBtn.addEventListener("click", openScoreDialog);
    dom.helpBtn.addEventListener("click", openHelpDialog);

    dom.speedBtn.addEventListener("click", cycleNoteSpeed);
    dom.offsetBtn?.addEventListener("click", openOffsetDialog);
    dom.volumeSlider.addEventListener("input", () => setVolume(Number(dom.volumeSlider.value) / 100));
    dom.difficultyControl?.addEventListener("click", onDifficultyControlClick);
    dom.keyModeControl?.addEventListener("click", onKeyModeControlClick);
    dom.fullscreenBtn.addEventListener("click", toggleFullscreen);
    dom.closeBtn.addEventListener("click", closeRhythmGame);

    dom.scoreForm.addEventListener("submit", onScoreFormSubmit);
    dom.offsetForm?.addEventListener("submit", onOffsetFormSubmit);
    dom.noteOffsetSlider?.addEventListener("input", updateOffsetDialogPreview);
    dom.offsetDialog?.querySelectorAll("[data-offset-adjust], [data-offset-value]").forEach((button) => {
      button.addEventListener("click", onOffsetQuickAction);
    });
    dom.loadSampleBtn.addEventListener("click", () => populateScoreForm(SAMPLE_SCORE, { useAsDefault: true }));
    dom.allPianoBtn?.addEventListener("click", () => setInstrumentRowsValues(Array(6).fill(DEFAULT_INSTRUMENT)));
    dom.openFileBtn?.addEventListener("click", openSongFilePicker);
    dom.recentBtn?.addEventListener("click", openRecentDialog);
    dom.settingsBtn?.addEventListener("click", openSettingsDialog);
    dom.clearRecentBtn?.addEventListener("click", () => {
      writeRecent([]);
      renderRecentList();
      showToast(T("최근 곡 목록을 지웠습니다."));
    });
    dom.resetKeysBtn?.addEventListener("click", resetKeyBindings);
    dom.muteMissToggle?.addEventListener("change", () => {
      state.muteMiss = dom.muteMissToggle.checked;
      writeSettings({ ...readSettings(), muteMiss: state.muteMiss });
    });
    dom.applyOffsetSuggestionBtn?.addEventListener("click", applyOffsetSuggestion);
    dom.recentDialog?.addEventListener("close", () => onDialogClosed(dom.recentDialog));
    dom.settingsDialog?.addEventListener("close", () => {
      state.bindingCapture = null;
      onDialogClosed(dom.settingsDialog);
    });
    dom.dialogOpenFileBtn?.addEventListener("click", openSongFilePicker);
    dom.songFileInput?.addEventListener("change", () => {
      const file = dom.songFileInput.files?.[0];
      dom.songFileInput.value = "";
      if (file) void loadSongFile(file);
    });
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    dom.defaultInstrumentsBtn?.addEventListener("click", () => setInstrumentRowsValues(state.dialogDefaultInstruments || state.instrumentBaseline));
    dom.mmlInput?.addEventListener("input", scheduleDialogMmlInspection);

    document.querySelectorAll("[data-close-dialog]").forEach((button) => {
      button.addEventListener("click", () => {
        const dialog = $(button.dataset.closeDialog);
        if (dialog?.open) dialog.close("cancel");
      });
    });

    dom.scoreDialog.addEventListener("close", () => onDialogClosed(dom.scoreDialog));
    dom.offsetDialog?.addEventListener("close", () => onDialogClosed(dom.offsetDialog));
    dom.helpDialog.addEventListener("close", () => onDialogClosed(dom.helpDialog));
    dom.scoreDialog.addEventListener("cancel", () => { state.scoreDialogApplied = false; });

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp, { passive: false });
    window.addEventListener("resize", resizeCanvas);
    window.addEventListener("message", onParentMessage);
    document.addEventListener("fullscreenchange", updateFullscreenUi);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && isRunning()) pauseGame(false);
    });

    dom.canvas.addEventListener("pointerdown", onPointerDown, { passive: false });
    dom.canvas.addEventListener("pointerup", onPointerUp, { passive: false });
    dom.canvas.addEventListener("pointercancel", onPointerUp, { passive: false });
    dom.canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  function applyScoreData(input, options = {}) {
    const normalized = normalizeScorePayload(input);
    // MIDI는 Simple과 같은 채널 정리 엔진으로 마비노기 MML(6채널)과 채널 악기를 만든 뒤 MML과 같은 길로 간다.
    if (normalized.sourceType === "midi") {
      const converted = Source.midiToSource(normalized.midiBytes, normalized.title || "MIDI");
      normalized.mml = converted.mml;
      if (!normalized.instrumentsWereExplicit) normalized.instruments = normalizeInstrumentList(converted.instruments);
      normalized.sourceLabel = normalized.sourceLabel || "MIDI";
      normalized.sourceMetadata = { warnings: converted.warnings || [] };
    }
    const score = buildMmlScore(normalized);
    const { parsed, schedule, activeParts } = score;

    if (!activeParts.length) throw new Error(T("소리 나는 음표가 있는 연주 채널이 없습니다."));
    const suggestedKeyCount = activeParts.length >= 5 ? 6 : 4;
    const keyCount = normalizeKeyCount(normalized.keyCount, suggestedKeyCount);
    const difficulty = normalizeDifficulty(normalized.difficulty, "normal");
    const instruments = normalizeInstrumentList(score.instruments || normalized.instruments);
    // 노트로 칠 채널: 받은 값이 없으면 모든 채널.
    const chartParts = normalizeChartParts(normalized.chartParts);
    const chart = buildChart(schedule.notes, activeParts, keyCount, schedule.duration, difficulty, {
      chartParts,
      partKinds: instruments.map((id) => PERCUSSION_KINDS[id] || null)
    });
    if (!chart.notes.length) throw new Error(T("게임에 사용할 수 있는 노트를 만들지 못했습니다."));

    stopGameAudio();
    state.title = score.title || normalized.title || T("제목 없는 곡");
    state.sourceType = normalized.sourceType;
    state.sourceLabel = normalized.sourceLabel || (normalized.sourceType === "midi" ? "MIDI" : "MML");
    state.sourceConverted = normalized.sourceType === "midi" || normalized.converted;
    state.sourceMetadata = normalized.sourceMetadata || null;
    state.mml = normalized.mml;
    state.instruments = instruments;
    state.chartParts = chartParts;
    if (options.updateInstrumentBaseline !== false && options.source !== "dialog") {
      state.instrumentBaseline = [...state.instruments];
    }
    state.parsed = parsed;
    state.schedule = schedule;
    state.activeParts = activeParts;
    state.keyCount = keyCount;
    state.keyConfig = keyConfigFor(keyCount);
    state.difficulty = difficulty;
    if (normalized.noteOffsetMs != null) state.noteOffsetMs = normalized.noteOffsetMs;
    updateNoteOffsetUi();
    applyChartResult(chart);
    state.preparedAudioNotes = null;
    state.status = "ready";
    state.pauseSongTime = 0;
    resetGameStats();
    renderLaneKeys();
    updateAllUi();
    renderInstrumentRows(state.instruments);
    showOverlay(dom.startOverlay);
    hideOverlay(dom.pauseOverlay);
    hideOverlay(dom.resultOverlay);

    // MIDI 등은 변환한 MML만 저장한다(원본 파일 바이트는 저장하지 않는다).
    if (options.persist !== false) saveScore();
    if (["file", "dialog", "message", "api", "recent", "handoff"].includes(options.source)) addRecentSong();

    if (options.source === "message") {
      postToParent("MML_RHYTHM_LOADED", {
        version: APP_VERSION,
        sourceType: state.sourceType,
        title: state.title,
        channelCount: state.activeParts.length,
        keyCount: state.keyCount,
        difficulty: state.difficulty,
        noteOffsetMs: state.noteOffsetMs,
        noteCount: state.chartNotes.length,
        longNoteCount: state.chartNotes.filter((note) => note.isLong).length
      });
    }
    return getPublicChartInfo();
  }

  function buildMmlScore(normalized) {
    const parsed = parseMabinogiMml(normalized.mml);
    const schedule = buildSchedule(parsed);
    const activeParts = parsed.parts
      .map((part, index) => ({ index, noteCount: part.notes.filter((note) => note.volume > 0).length }))
      .filter((part) => part.noteCount > 0)
      .map((part) => part.index);
    return {
      title: normalized.title,
      parsed,
      schedule,
      activeParts,
      instruments: normalized.instruments,
      sourceMetadata: null
    };
  }

  function normalizeScorePayload(input) {
    const outer = input && typeof input === "object" ? input : {};
    const source = outer.payload && typeof outer.payload === "object" ? outer.payload : outer;
    const titleWasExplicit = source.title != null || source.name != null;
    const instrumentsWereExplicit = Array.isArray(source.instruments);
    const midiSource = source.midiBytes ?? source.midiBuffer ?? source.midiData ?? source.midi;
    const midiBytes = normalizeMidiBytes(midiSource);
    let mml = String(source.mml || "").trim();
    let instruments = instrumentsWereExplicit ? source.instruments : null;

    if (Array.isArray(source.parts)) {
      const rawParts = source.parts.slice(0, 6).map((part) => {
        if (typeof part === "string") return part;
        return String(part?.mml ?? part?.text ?? "");
      });
      while (rawParts.length < 6) rawParts.push("");
      if (!mml) mml = composeMml(rawParts, { preserveEmpty: true, partCount: 6 });
      if (!instruments) {
        instruments = source.parts.slice(0, 6).map((part) => {
          if (!part || typeof part === "string") return DEFAULT_INSTRUMENT;
          return part.instrument ?? part.presetKey ?? part.program ?? DEFAULT_INSTRUMENT;
        });
      }
    }

    const sourceType = midiBytes?.length ? "midi" : "mml";
    if (sourceType === "mml") {
      if (!mml) throw new Error(T("MML이 비어 있습니다."));
      if (!/^\s*MML\s*@/i.test(mml)) mml = `MML@${mml.replace(/;\s*$/, "")};`;
      if (!/;\s*$/.test(mml)) mml += ";";
    }

    return {
      sourceType,
      sourceLabel: typeof source.sourceLabel === "string" ? source.sourceLabel.slice(0, 40) : "",
      converted: source.converted === true,
      chartParts: Array.isArray(source.chartParts) ? source.chartParts : null,
      title: String(source.title || source.name || T("제목 없는 곡")).trim().slice(0, 80),
      titleWasExplicit,
      mml,
      midiBytes,
      instruments: normalizeInstrumentList(instruments),
      instrumentsWereExplicit,
      keyCount: normalizeKeyCount(source.keyCount ?? source.keys, null),
      difficulty: normalizeDifficulty(source.difficulty ?? source.levelMode, null),
      noteOffsetMs: source.noteOffsetMs != null || source.noteOffset != null
        ? normalizeNoteOffsetMs(source.noteOffsetMs ?? source.noteOffset)
        : null
    };
  }

  function normalizeMidiBytes(value) {
    if (value == null) return null;
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (Array.isArray(value)) return new Uint8Array(value);
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return null;
      const payload = text.includes(",") && /^data:/i.test(text) ? text.slice(text.indexOf(",") + 1) : text;
      try { return base64ToUint8Array(payload); }
      catch (_) { throw new Error(T("MIDI Base64 데이터가 올바르지 않습니다.")); }
    }
    throw new Error(T("지원하지 않는 MIDI 데이터 형식입니다."));
  }

  function normalizeKeyCount(value, fallback = 4) {
    const parsed = Number(value);
    if ([4, 5, 6].includes(parsed)) return parsed;
    return fallback == null ? null : ([4, 5, 6].includes(Number(fallback)) ? Number(fallback) : 4);
  }

  function normalizeDifficulty(value, fallback = "normal") {
    const key = String(value ?? "").trim().toLowerCase();
    if (key in DIFFICULTY_LABELS) return key;
    return fallback == null ? null : (String(fallback).toLowerCase() in DIFFICULTY_LABELS ? String(fallback).toLowerCase() : "normal");
  }

  function normalizeNoteOffsetMs(value, fallback = 0) {
    const parsed = Number(value);
    const base = Number.isFinite(parsed) ? parsed : Number(fallback) || 0;
    return clampInt(Math.round(base / 5) * 5, NOTE_OFFSET_MIN_MS, NOTE_OFFSET_MAX_MS);
  }

  function applyChartResult(chart) {
    state.chartNotes = chart.notes;
    state.laneNotes = chart.laneNotes;
    state.chartDropped = chart.dropped;
    state.chartLevel = chart.level;
    state.maxRawScore = chart.maxRawScore;
  }

  function rebuildChart(options = {}) {
    if (!state.schedule || !state.activeParts.length) return null;
    const chart = buildChart(
      state.schedule.notes,
      state.activeParts,
      state.keyCount,
      state.schedule.duration,
      state.difficulty,
      currentChartOptions()
    );
    if (!chart.notes.length) throw new Error(T("선택한 설정으로 게임 노트를 만들지 못했습니다."));
    stopGameAudio();
    applyChartResult(chart);
    state.keyConfig = keyConfigFor(state.keyCount);
    state.status = "ready";
    state.pauseSongTime = 0;
    resetGameStats();
    renderLaneKeys();
    updateAllUi();
    if (options.persist !== false) saveScore();
    return getPublicChartInfo();
  }

  function normalizeInstrumentList(input) {
    const list = Array.isArray(input) ? input.slice(0, 6) : [];
    while (list.length < 6) list.push(DEFAULT_INSTRUMENT);
    return list.map(normalizeInstrumentKey);
  }

  // 예전 저장값("뱅크:프리셋", GM 번호)도 모비바드 악기 id로 맞춘다.
  function normalizeInstrumentKey(value) {
    return Source.normalizeInstrumentId(value);
  }

  // 차트에 쓸 채널(chartParts)과 채널별 타악기 종류(북 · 심벌즈)를 현재 상태에서 만든다.
  function currentChartOptions() {
    return {
      chartParts: normalizeChartParts(state.chartParts),
      partKinds: state.instruments.map((id) => PERCUSSION_KINDS[normalizeInstrumentKey(id)] || null)
    };
  }

  function normalizeChartParts(value) {
    const list = Array.isArray(value) ? value.slice(0, 6).map((item) => item !== false && item !== 0 && item !== "0") : [];
    while (list.length < 6) list.push(true);
    return list;
  }

  function buildChart(scheduleNotes, activeParts, keyCount, durationSec, difficulty = "normal", options = {}) {
    const mode = normalizeDifficulty(difficulty, "normal");
    const chartParts = normalizeChartParts(options.chartParts);
    const partKinds = Array.isArray(options.partKinds) ? options.partKinds : [];
    activeParts = activeParts.filter((part) => chartParts[part]);
    if (!activeParts.length) throw new Error(T("노트로 칠 채널을 하나 이상 골라 주세요."));
    const audible = (scheduleNotes || [])
      .filter((note) => note && note.volume > 0 && note.durationSec > 0.015 && chartParts[note.part])
      .map((note, index) => ({ ...note, sourceId: index, perc: partKinds[note.part] || null }));

    const deduped = dedupeChartSources(audible);
    const groups = groupNotesByStart(deduped, 0.012);
    // 음높이로 레인을 정하는 범위는 북 · 심벌즈(음높이 없음)를 빼고 잰다.
    const midiValues = deduped.filter((note) => !note.perc).map((note) => note.midi).sort((a, b) => a - b);
    const lowPitch = percentile(midiValues, 0.04, 48);
    const highPitch = Math.max(lowPitch + 7, percentile(midiValues, 0.96, 72));
    const partTotals = new Map();
    for (const note of deduped) partTotals.set(note.part, (partTotals.get(note.part) || 0) + 1);

    const laneOccupiedUntil = Array(keyCount).fill(-Infinity);
    const lastLaneTime = Array(keyCount).fill(-Infinity);
    const lastLaneStateByPart = new Map();
    const partUsage = new Map(activeParts.map((part) => [part, 0]));
    const partLastSelectedTime = new Map(activeParts.map((part) => [part, -Infinity]));
    const hardNotes = [];
    let dropped = Math.max(0, audible.length - deduped.length);

    for (const group of groups) {
      const groupTime = group[0].start;
      const freeLanes = [];
      for (let lane = 0; lane < keyCount; lane++) {
        if (laneOccupiedUntil[lane] <= groupTime + 0.015) freeLanes.push(lane);
      }
      if (!freeLanes.length) {
        dropped += group.length;
        continue;
      }

      const chosen = chooseGroupSources(group, Math.min(freeLanes.length, keyCount), {
        groupTime,
        partUsage,
        partTotals,
        partLastSelectedTime,
        difficulty: "hard"
      });
      dropped += Math.max(0, group.length - chosen.length);
      chosen.sort((a, b) => a.midi - b.midi || a.part - b.part);

      // 레인은 왼쪽부터 북 → 음높이 순 노트 → 심벌즈 순서로 놓는다(조합은 정렬 순서대로 왼쪽 레인부터 받는다).
      chosen.sort((a, b) => percOrder(a) - percOrder(b) || a.midi - b.midi || a.part - b.part);
      const laneSet = chooseLaneCombination(chosen, freeLanes, {
        keyCount,
        lowPitch,
        highPitch,
        lastLaneTime,
        lastLaneStateByPart,
        groupTime
      });

      for (let i = 0; i < chosen.length; i++) {
        const source = chosen[i];
        const lane = laneSet[i];
        // 소리는 3초 뒤 끊기므로 장노트 끝도 거기까지. 북 · 심벌즈는 길이와 관계없이 단노트.
        const soundingSec = Math.min(source.durationSec, MAX_SUSTAIN_SEC);
        const isLong = !source.perc && Number(source.duration) >= LONG_NOTE_BEATS - 1e-7 && soundingSec >= MIN_LONG_NOTE_SEC;
        const end = source.start + soundingSec;
        hardNotes.push({
          id: hardNotes.length,
          sourceId: source.sourceId,
          part: source.part,
          midi: source.midi,
          volume: source.volume,
          beat: source.beat,
          durationBeats: source.duration,
          start: source.start,
          end,
          durationSec: soundingSec,
          perc: source.perc,
          lane,
          isLong,
          status: "pending",
          headJudgement: null,
          headDelta: 0,
          judgement: null,
          hitDelta: 0
        });
        lastLaneTime[lane] = groupTime;
        if (!source.perc) lastLaneStateByPart.set(source.part, { lane, midi: source.midi, time: groupTime });
        partUsage.set(source.part, (partUsage.get(source.part) || 0) + 1);
        partLastSelectedTime.set(source.part, groupTime);
        if (isLong) laneOccupiedUntil[lane] = Math.max(laneOccupiedUntil[lane], end + 0.02);
      }
    }

    hardNotes.sort((a, b) => a.start - b.start || a.lane - b.lane || a.part - b.part);
    const generated = filterChartNotesForDifficulty(hardNotes, mode, keyCount);
    dropped += Math.max(0, hardNotes.length - generated.length);
    generated.forEach((note, index) => { note.id = index; });

    const laneNotes = Array.from({ length: keyCount }, () => []);
    for (const note of generated) laneNotes[note.lane].push(note);
    const longCount = generated.filter((note) => note.isLong).length;
    const maxRawScore = generated.reduce((sum, note) => {
      const multiplier = note.isLong ? LONG_NOTE_SCORE_MULTIPLIER : 1;
      return sum + JUDGE_WEIGHTS.Perfect * multiplier;
    }, 0) || 1;
    const selectedGroups = groupNotesByStart(generated, 0.012);
    const maxChord = selectedGroups.reduce((max, group) => Math.max(max, group.length), generated.length ? 1 : 0);
    const nps = generated.length / Math.max(1, durationSec);
    const chordRatio = selectedGroups.length ? generated.length / selectedGroups.length : 1;
    const longRatio = generated.length ? longCount / generated.length : 0;
    const difficultyBoost = mode === "hard" ? 2.2 : mode === "easy" ? -1.4 : 0;
    const level = clampInt(Math.round(nps * 3.8 + chordRatio * 1.8 + maxChord * 1.2 + longRatio * 4 + difficultyBoost), 1, 30);

    return {
      notes: generated,
      laneNotes,
      dropped,
      maxChord,
      level,
      maxRawScore,
      difficulty: mode,
      sourceNoteCount: deduped.length
    };
  }

  function filterChartNotesForDifficulty(notes, difficulty, keyCount) {
    if (difficulty === "hard") return notes.map((note) => ({ ...note }));
    const profile = DIFFICULTY_PROFILES[difficulty] || DIFFICULTY_PROFILES.normal;
    const grouped = groupNotesByStart(notes, 0.012);
    const thinnedGroups = simplifyGroupsForDifficulty(grouped, difficulty);
    const partTotals = new Map();
    for (const note of notes) partTotals.set(note.part, (partTotals.get(note.part) || 0) + 1);
    const partUsage = new Map();
    const partLastSelectedTime = new Map();
    const output = [];
    for (const group of thinnedGroups) {
      const groupTime = group[0]?.start || 0;
      const chordLimit = difficulty === "normal"
        ? Math.min(profile.maxChord, Math.max(3, keyCount - 1))
        : Math.min(profile.maxChord, keyCount);
      const chosen = chooseGroupSources(group, Math.min(chordLimit, group.length), {
        groupTime,
        partUsage,
        partTotals,
        partLastSelectedTime,
        difficulty
      });
      for (const note of chosen) {
        output.push({ ...note });
        partUsage.set(note.part, (partUsage.get(note.part) || 0) + 1);
        partLastSelectedTime.set(note.part, groupTime);
      }
    }
    return output.sort((a, b) => a.start - b.start || a.lane - b.lane || a.part - b.part);
  }

  // 목표 밀도 맞추기: 중요한 묶음(정박 · 긴 음 · 큰 소리)부터 넣고, 최소 간격이나 1초 창 한도를 넘는 묶음은 뺀다.
  // 곡이 원래 성기면 거의 그대로 두고, 빽빽한 구간에서만 덜어 낸다.
  function simplifyGroupsForDifficulty(groups, difficulty) {
    const profile = DIFFICULTY_PROFILES[difficulty];
    if (!profile || difficulty === "hard" || groups.length < 2) return groups.map((group) => group.slice());
    const gap = profile.minGroupGap || 0;
    const perSecond = Number.isFinite(profile.maxGroupsPerSec) ? profile.maxGroupsPerSec : Infinity;
    const windowCap = Math.max(1, Math.floor(perSecond));
    const order = groups
      .map((group, index) => ({ group, index, time: group[0]?.start ?? 0, priority: groupSelectionPriority(group) }))
      .sort((a, b) => b.priority - a.priority || a.time - b.time);
    const acceptedTimes = [];
    const insertAt = (time) => {
      let lo = 0;
      let hi = acceptedTimes.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (acceptedTimes[mid] < time) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const accepted = new Set();
    for (const item of order) {
      const pos = insertAt(item.time);
      const prev = acceptedTimes[pos - 1];
      const next = acceptedTimes[pos];
      if (prev != null && item.time - prev < gap - 1e-9) continue;
      if (next != null && next - item.time < gap - 1e-9) continue;
      // 이 묶음을 넣었을 때 어떤 1초 창에도 한도보다 많아지지 않는지 본다.
      let crowded = false;
      if (Number.isFinite(perSecond)) {
        const lowIndex = insertAt(item.time - 1 + 1e-9);
        const highIndex = insertAt(item.time + 1 - 1e-9);
        const near = acceptedTimes.slice(lowIndex, highIndex);
        near.splice(insertAt(item.time) - lowIndex, 0, item.time);
        for (let i = 0; i + windowCap < near.length; i++) {
          if (near[i + windowCap] - near[i] < 1 - 1e-9) { crowded = true; break; }
        }
      }
      if (crowded) continue;
      acceptedTimes.splice(pos, 0, item.time);
      accepted.add(item.index);
    }
    return groups.filter((_, index) => accepted.has(index)).map((group) => group.slice());
  }

  function groupSelectionPriority(group) {
    if (!group?.length) return -Infinity;
    const bestNote = Math.max(...group.map(noteSelectionPriority));
    const beat = Number(group[0].beat) || 0;
    const wholeBeatDistance = Math.abs(beat - Math.round(beat));
    const halfBeatDistance = Math.abs(beat * 2 - Math.round(beat * 2));
    const accent = wholeBeatDistance < 0.035 ? 1.6 : halfBeatDistance < 0.05 ? 0.65 : 0;
    const longBonus = group.some((note) => Number(note.duration) >= LONG_NOTE_BEATS) ? 2.2 : 0;
    return bestNote + accent + longBonus + Math.min(0.8, group.length * 0.12);
  }

  function dedupeChartSources(notes) {
    const map = new Map();
    for (const note of notes) {
      const timeKey = Math.round(note.start * 200); // 5ms 단위
      const key = `${timeKey}:${note.perc || note.midi}`;
      const prev = map.get(key);
      if (!prev || chartSourcePriority(note) > chartSourcePriority(prev)) map.set(key, note);
    }
    return [...map.values()].sort((a, b) => a.start - b.start || a.midi - b.midi || a.part - b.part);
  }

  function chartSourcePriority(note) {
    return noteSelectionPriority(note) + (Number(note.duration) >= LONG_NOTE_BEATS ? 0.8 : 0);
  }

  function noteSelectionPriority(note) {
    const duration = Math.max(0, Number(note.duration ?? note.durationBeats) || 0);
    const beat = Number(note.beat) || 0;
    const wholeBeatDistance = Math.abs(beat - Math.round(beat));
    const halfBeatDistance = Math.abs(beat * 2 - Math.round(beat * 2));
    const accent = wholeBeatDistance < 0.035 ? 1.25 : halfBeatDistance < 0.05 ? 0.45 : 0;
    return Math.min(3.2, Math.sqrt(duration) * 1.45)
      + (Number(note.volume) || 0) / 15
      + accent
      + (duration >= LONG_NOTE_BEATS ? 2.1 : 0);
  }

  function groupNotesByStart(notes, tolerance) {
    const groups = [];
    let current = [];
    let anchor = -Infinity;
    for (const note of notes) {
      if (!current.length || Math.abs(note.start - anchor) <= tolerance) {
        if (!current.length) anchor = note.start;
        current.push(note);
      } else {
        groups.push(current);
        current = [note];
        anchor = note.start;
      }
    }
    if (current.length) groups.push(current);
    return groups;
  }

  function chooseGroupSources(group, limit, context) {
    if (limit <= 0) return [];
    if (group.length <= limit) return group.slice();
    const remaining = group.slice().sort((a, b) => a.midi - b.midi || a.part - b.part);
    const selected = [];
    const low = remaining[0].midi;
    const high = remaining[remaining.length - 1].midi;
    const range = Math.max(1, high - low);

    for (let slot = 0; slot < limit && remaining.length; slot++) {
      const target = limit === 1 ? (low + high) / 2 : low + range * slot / (limit - 1);
      let bestIndex = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const note = remaining[i];
        const lastTime = context.partLastSelectedTime.get(note.part) ?? -Infinity;
        const restBonus = Math.min(1.4, Math.max(0, context.groupTime - lastTime) / 1.2);
        const usage = context.partUsage.get(note.part) || 0;
        const total = context.partTotals.get(note.part) || 1;
        const usageRatio = usage / total;
        const partDiversity = selected.some((item) => item.part === note.part) ? 0 : 0.45;
        const pitchFit = 1.8 - Math.abs(note.midi - target) / range * 2.1;
        const pitchDiversity = selected.length
          ? Math.min(...selected.map((item) => Math.abs(item.midi - note.midi))) / 12
          : 0;
        const score = noteSelectionPriority(note)
          + pitchFit
          + Math.min(1.1, pitchDiversity)
          + restBonus
          + partDiversity
          - usageRatio * 0.6;
        if (score > bestScore + 1e-9) {
          bestScore = score;
          bestIndex = i;
        }
      }
      selected.push(remaining.splice(bestIndex, 1)[0]);
    }
    return selected;
  }

  function chooseLaneCombination(notes, freeLanes, context) {
    if (notes.length === 1) return [chooseSingleLane(notes[0], freeLanes, context)];
    const candidates = laneCombinations(freeLanes, notes.length);
    let best = candidates[0] || freeLanes.slice(0, notes.length).sort((a, b) => a - b);
    let bestCost = Infinity;
    for (const lanes of candidates) {
      let cost = 0;
      for (let i = 0; i < notes.length; i++) cost += laneAssignmentCost(notes[i], lanes[i], context);
      for (let i = 1; i < notes.length; i++) {
        if (notes[i].perc || notes[i - 1].perc) continue;
        const pitchGap = notes[i].midi - notes[i - 1].midi;
        const laneGap = lanes[i] - lanes[i - 1];
        if (pitchGap >= 7 && laneGap < 2) cost += 0.7;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = lanes;
      }
    }
    return best;
  }

  function chooseSingleLane(note, freeLanes, context) {
    let bestLane = freeLanes[0];
    let bestCost = Infinity;
    for (const lane of freeLanes) {
      const cost = laneAssignmentCost(note, lane, context);
      if (cost < bestCost) {
        bestCost = cost;
        bestLane = lane;
      }
    }
    return bestLane;
  }

  function percOrder(note) {
    return note.perc === "drum" ? -1 : note.perc === "metal" ? 1 : 0;
  }

  // 북은 왼쪽 절반, 심벌즈는 오른쪽 절반. 그 안에서는 가장 오래 쉰 레인을 골라 같은 키 연타를 줄인다.
  function percussionLaneCost(note, lane, context) {
    const split = context.keyCount / 2;
    const inRegion = note.perc === "drum" ? lane < split : lane >= split;
    let cost = inRegion ? 0 : 4;
    const sinceLane = context.groupTime - context.lastLaneTime[lane];
    cost -= Math.min(0.6, Math.max(0, sinceLane)) / 0.6 * 2;
    if (sinceLane < 0.1) cost += (0.1 - sinceLane) * 26;
    return cost;
  }

  function laneAssignmentCost(note, lane, context) {
    if (note.perc) return percussionLaneCost(note, lane, context);
    const pitchNorm = clamp((note.midi - context.lowPitch) / Math.max(1, context.highPitch - context.lowPitch), 0, 1);
    const pitchLane = pitchNorm * (context.keyCount - 1);
    const previous = context.lastLaneStateByPart.get(note.part);
    let desired = pitchLane;
    let directionPenalty = 0;
    if (previous && context.groupTime - previous.time < 3.5) {
      const interval = note.midi - previous.midi;
      const contourLane = clamp(previous.lane + interval / 4.2, 0, context.keyCount - 1);
      desired = pitchLane * 0.62 + contourLane * 0.38;
      if (interval >= 2 && lane <= previous.lane) directionPenalty += 1.25;
      if (interval <= -2 && lane >= previous.lane) directionPenalty += 1.25;
      if (Math.abs(interval) <= 1) directionPenalty += Math.abs(lane - previous.lane) * 0.5;
    }
    let cost = Math.abs(lane - desired) * 3 + directionPenalty;
    const sinceLane = context.groupTime - context.lastLaneTime[lane];
    if (sinceLane < 0.1) cost += (0.1 - sinceLane) * 26;
    return cost;
  }

  function laneCombinations(values, size, start = 0, prefix = [], output = []) {
    if (prefix.length === size) {
      output.push(prefix.slice());
      return output;
    }
    for (let i = start; i <= values.length - (size - prefix.length); i++) {
      prefix.push(values[i]);
      laneCombinations(values, size, i + 1, prefix, output);
      prefix.pop();
    }
    return output;
  }

  function percentile(sorted, ratio, fallback) {
    if (!sorted.length) return fallback;
    const index = clamp(Math.round((sorted.length - 1) * ratio), 0, sorted.length - 1);
    return sorted[index];
  }

  async function loadSoundFont() {
    setAudioStatus(T("공용 기본 음원을 불러오는 중…"), "loading", false);
    dom.soundBankState.textContent = T("음원 로딩 중");
    dom.soundBankState.className = "state-pill";
    try {
      state.soundFont = await loadDefaultSoundBank({
        clearBase64: true,
        onProgress(progress) {
          const percent = Math.min(99, Math.max(0, Math.round((Number(progress) || 0) * 100)));
          dom.soundBankState.textContent = T("음원 로딩 {0}%", [percent]);
        }
      });
      state.audioMode = "soundbank";
      state.soundFontError = null;
      dom.soundBankState.textContent = T("공용 기본 음원 준비됨");
      dom.soundBankState.className = "state-pill ready";
      setAudioStatus(T("공용 기본 음원 준비 완료"), "ready", true);
      renderInstrumentRows(dom.scoreDialog.open ? (readInstrumentRowsValues() || state.dialogDraftInstruments || state.instruments) : state.instruments);
      updateChartInfoUi();
      return state.soundFont;
    } catch (err) {
      state.soundFont = null;
      state.audioMode = "synth";
      state.soundFontError = err;
      dom.soundBankState.textContent = T("간이 음원 사용");
      dom.soundBankState.className = "state-pill error";
      setAudioStatus(T("공용 기본 음원을 읽지 못해 간이 음원으로 재생합니다."), "error", false);
      renderInstrumentRows(dom.scoreDialog.open ? (readInstrumentRowsValues() || state.dialogDraftInstruments || state.instruments) : state.instruments);
      updateChartInfoUi();
      return null;
    }
  }

  async function ensureAudioContext() {
    if (!state.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error(T("이 브라우저는 Web Audio를 지원하지 않습니다."));
      state.audioCtx = new AudioContextClass({ latencyHint: "interactive" });
      state.masterGain = state.audioCtx.createGain();
      state.masterGain.connect(state.audioCtx.destination);
      updateMasterGain();
    }
    if (state.audioCtx.state === "suspended") await state.audioCtx.resume();
    return state.audioCtx;
  }

  async function prepareAudioNotes() {
    if (!state.schedule) return [];
    const audioCtx = await ensureAudioContext();
    try { await window.MobibardSoundStack?.ready?.(); } catch (_) {}
    if (!state.soundFont) {
      state.preparedAudioNotes = null;
      state.audioGainScale = 0.72;
      return [];
    }

    const prepared = [];
    for (let part = 0; part < 6; part++) {
      // 게임처럼 3초가 지나면 소리를 놓는다.
      const partNotes = state.schedule.notes
        .filter((note) => note.part === part && note.volume > 0)
        .map((note) => (note.durationSec > MAX_SUSTAIN_SEC ? { ...note, durationSec: MAX_SUSTAIN_SEC } : note));
      if (!partNotes.length) continue;
      // 기본 음원은 GM 번호가 아니라 모비바드 악기 프리셋(0~14)이다. 사운드폰트 목록의 사용자 음원이 먼저 기회를 갖는다.
      const target = Source.targetById(normalizeInstrumentKey(state.instruments[part])) || Source.targetById(DEFAULT_INSTRUMENT);
      const presetNo = Number(target?.preset) || 0;
      const stacked = window.MobibardSoundStack?.pick?.({ targetPreset: presetNo });
      const preset = stacked?.preset || findSoundBankPreset(state.soundFont, presetNo, 0) || findSoundBankPreset(state.soundFont, 0, 0);
      if (!preset) continue;
      prepared.push(...prepareNotes(audioCtx, stacked?.preset ? stacked.soundBank : state.soundFont, preset, partNotes));
    }
    prepared.sort((a, b) => a.start - b.start || a.part - b.part || a.midi - b.midi);
    prepared.forEach((note, index) => { note.id = index; });
    state.preparedAudioNotes = prepared;
    // 놓친 노트의 소리를 찾기 위한 표: 채널 · 시작 시각 · 음높이 → 준비된 음 id
    state.preparedIdByKey = new Map(prepared.map((note) => [soundKey(note.part, note.start, note.midi), note.id]));
    state.audioGainScale = computeAutoGainScale(prepared);
    return prepared;
  }

  function computeAutoGainScale(notes) {
    const events = [];
    for (const note of notes || []) {
      events.push([note.start, 1]);
      events.push([note.noteEnd ?? note.start + note.durationSec, -1]);
    }
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let active = 0;
    let peak = 0;
    for (const [, delta] of events) {
      active += delta;
      peak = Math.max(peak, active);
    }
    if (peak <= 3) return 0.9;
    return Math.max(0.3, Math.min(0.9, Math.sqrt(3 / peak) * 0.9));
  }

  async function startGame() {
    if (state.pendingStart || !state.chartNotes.length || !state.schedule) return;
    state.pendingStart = true;
    dom.startBtn.disabled = true;
    dom.startBtn.textContent = T("준비 중…");
    try {
      await ensureAudioContext();
      if (state.soundFontPromise) await state.soundFontPromise;
      if (state.soundFont && !state.preparedAudioNotes) await prepareAudioNotes();

      stopGameAudio();
      resetGameStats();
      state.status = "countdown";
      state.pauseSongTime = 0;
      state.songStartCtxTime = state.audioCtx.currentTime + COUNTDOWN_LEAD;
      state.scheduledAudioIds = new Set();
      state.activeSources = [];
      hideOverlay(dom.startOverlay);
      hideOverlay(dom.pauseOverlay);
      hideOverlay(dom.resultOverlay);
      scheduleAudioWindow();
      updateAllUi();
      dom.canvas.focus?.();
    } catch (err) {
      showToast(T("게임 시작 실패: {0}", [shortError(err)]));
      state.status = "ready";
      showOverlay(dom.startOverlay);
    } finally {
      state.pendingStart = false;
      dom.startBtn.disabled = !state.chartNotes.length;
      dom.startBtn.textContent = T("게임 시작");
    }
  }

  function resetGameStats() {
    state.score = 0;
    state.rawScore = 0;
    state.combo = 0;
    state.maxCombo = 0;
    state.counts = { Perfect: 0, Great: 0, Good: 0, Miss: 0 };
    state.nextMissIndex = 0;
    state.laneCursor = Array(state.keyCount).fill(0);
    state.lanePressed = Array(state.keyCount).fill(false);
    state.heldLongByLane = Array(state.keyCount).fill(null);
    state.pointerLanes.clear();
    state.effects = [];
    state.countdownLabel = "";
    for (const note of state.chartNotes) {
      note.status = "pending";
      note.headJudgement = null;
      note.headDelta = 0;
      note.releaseAccepted = false;
      note.judgement = null;
      note.hitDelta = 0;
    }
    updateScoreUi();
    updateComboUi(false);
    dom.countdownDisplay.textContent = "";
    dom.judgementDisplay.className = "judgement-display";
  }

  function pauseGame(showUi = true) {
    if (!isRunning()) return false;
    state.pauseSongTime = getSongTime();
    state.status = "paused";
    stopGameAudio();
    clearPressedLanes();
    if (showUi) showOverlay(dom.pauseOverlay);
    return true;
  }

  async function resumeGame() {
    if (state.status !== "paused") return;
    try {
      await ensureAudioContext();
      state.songStartCtxTime = state.audioCtx.currentTime + RESUME_LEAD - state.pauseSongTime;
      state.status = state.pauseSongTime < 0 ? "countdown" : "playing";
      state.scheduledAudioIds = new Set();
      state.activeSources = [];
      hideOverlay(dom.pauseOverlay);
      scheduleAudioWindow();
    } catch (err) {
      showToast(T("재개 실패: {0}", [shortError(err)]));
    }
  }

  function togglePause() {
    if (isRunning()) pauseGame(true);
    else if (state.status === "paused") void resumeGame();
  }

  function returnToStart() {
    stopGameAudio();
    state.status = "ready";
    state.pauseSongTime = 0;
    resetGameStats();
    hideOverlay(dom.pauseOverlay);
    hideOverlay(dom.resultOverlay);
    showOverlay(dom.startOverlay);
    updateAllUi();
  }

  function finishGame() {
    if (state.status === "result") return;
    for (const note of state.chartNotes) {
      if (note.status === "pending" || note.status === "holding") finalizeNote(note, "Miss", 0, { silentEffect: true });
    }
    stopGameAudio();
    state.status = "result";
    clearPressedLanes();
    state.lastRecordResult = saveResultRecord();
    state.offsetSuggestionMs = computeOffsetSuggestion();
    updateResultUi();
    showOverlay(dom.resultOverlay);
    postToParent("MML_RHYTHM_RESULT", {
      version: APP_VERSION,
      title: state.title,
      score: state.score,
      maxCombo: state.maxCombo,
      counts: { ...state.counts },
      accuracy: state.rawScore / state.maxRawScore,
      keyCount: state.keyCount,
      difficulty: state.difficulty,
      noteOffsetMs: state.noteOffsetMs,
      noteCount: state.chartNotes.length
    });
  }

  function isRunning() {
    return state.status === "countdown" || state.status === "playing";
  }

  function getSongTime() {
    if (state.status === "paused") return state.pauseSongTime;
    if (!state.audioCtx || !state.songStartCtxTime) return state.pauseSongTime || 0;
    return state.audioCtx.currentTime - state.songStartCtxTime;
  }

  function getChartTime(songTime = getSongTime()) {
    return songTime - state.noteOffsetMs / 1000;
  }

  function scheduleAudioWindow() {
    if (!isRunning() || !state.audioCtx || !state.schedule) return;
    if (state.schedulerTimer) clearTimeout(state.schedulerTimer);
    const songTime = getSongTime();
    const windowStart = Math.max(0, songTime - 0.035);
    const windowEnd = Math.min(state.schedule.duration + 0.1, Math.max(0, songTime) + AUDIO_LOOKAHEAD);

    if (state.soundFont && Array.isArray(state.preparedAudioNotes)) {
      schedulePreparedNotes(state.audioCtx, state.preparedAudioNotes, {
        baseTime: state.songStartCtxTime,
        fromSec: 0,
        playbackSpeed: 1,
        windowStart,
        windowEnd,
        destination: state.masterGain || state.audioCtx.destination,
        activeSources: state.activeSources,
        scheduledIds: state.scheduledAudioIds,
        minLeadTime: 0.018,
        gainScale: state.audioGainScale
      });
    } else {
      scheduleFallbackWindow(windowStart, windowEnd);
    }

    state.schedulerTimer = window.setTimeout(scheduleAudioWindow, AUDIO_INTERVAL_MS);
  }

  function scheduleFallbackWindow(windowStart, windowEnd) {
    for (let index = 0; index < state.schedule.notes.length; index++) {
      const note = state.schedule.notes[index];
      if (note.start >= windowEnd) break;
      if (note.start + note.durationSec <= windowStart || note.volume <= 0) continue;
      const id = `fallback:${index}`;
      if (state.scheduledAudioIds.has(id)) continue;
      state.scheduledAudioIds.add(id);
      scheduleFallbackNote(note, id);
    }
  }

  function scheduleFallbackNote(note, id) {
    const audioCtx = state.audioCtx;
    if (!audioCtx) return;
    const instrument = normalizeInstrumentKey(state.instruments[note.part]);
    const startOffset = Math.max(0, getSongTime() - note.start);
    const start = Math.max(audioCtx.currentTime + 0.012, state.songStartCtxTime + note.start);
    const remaining = Math.max(0.015, Math.min(note.durationSec, MAX_SUSTAIN_SEC) - startOffset);
    const end = start + remaining;
    const oscillator = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    oscillator.type = fallbackWaveform(instrument);
    oscillator.frequency.value = 440 * Math.pow(2, (note.midi - 69) / 12);
    const volume = Math.pow(clamp(note.volume / 15, 0, 1), 1.5) * 0.08;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.008);
    gain.gain.setValueAtTime(volume, Math.max(start + 0.008, end - 0.045));
    gain.gain.linearRampToValueAtTime(0.0001, end + 0.045);
    oscillator.connect(gain).connect(state.masterGain || audioCtx.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.06);
    const item = { source: oscillator, gain, id };
    oscillator.onended = () => removeActiveSource(item);
    state.activeSources.push(item);
  }

  function fallbackWaveform(instrument) {
    if (instrument === "violin" || instrument === "harmonica") return "sawtooth";
    if (instrument === "flute" || instrument === "chalumeau" || instrument === "vocal") return "sine";
    if (instrument === "drum" || instrument === "metal") return "square";
    return "triangle";
  }

  function stopGameAudio() {
    if (state.schedulerTimer) {
      clearTimeout(state.schedulerTimer);
      state.schedulerTimer = 0;
    }
    for (const item of state.activeSources.splice(0)) {
      try { item.source?.stop?.(); } catch (_) {}
      try { item.source?.disconnect?.(); } catch (_) {}
      try { item.gain?.disconnect?.(); } catch (_) {}
    }
    state.scheduledAudioIds = new Set();
  }

  function removeActiveSource(item) {
    const index = state.activeSources.indexOf(item);
    if (index >= 0) state.activeSources.splice(index, 1);
    try { item.source?.disconnect?.(); } catch (_) {}
    try { item.gain?.disconnect?.(); } catch (_) {}
  }

  function onKeyDown(event) {
    if (state.bindingCapture) {
      handleBindingKey(event);
      return;
    }
    if (event.code === "Escape") {
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      togglePause();
      return;
    }
    if (isEditableTarget(event.target)) return;
    if (event.code === "Enter" && dom.startOverlay.classList.contains("visible") && !dom.startBtn.disabled) {
      event.preventDefault();
      void startGame();
      return;
    }
    const lane = state.keyConfig.findIndex((key) => key.code === event.code);
    if (lane < 0) return;
    event.preventDefault();
    if (event.repeat) return;
    pressLane(lane);
  }

  function onKeyUp(event) {
    if (isEditableTarget(event.target)) return;
    const lane = state.keyConfig.findIndex((key) => key.code === event.code);
    if (lane < 0) return;
    event.preventDefault();
    releaseLane(lane);
  }

  function isEditableTarget(target) {
    return Boolean(target?.closest?.("input, textarea, select, button, [contenteditable='true']"));
  }

  function canAcceptLaneInput() {
    if (state.status === "playing") return true;
    if (state.status !== "countdown") return false;
    return getChartTime() >= -JUDGE_WINDOWS.GoodEarly;
  }

  function pressLane(lane) {
    if (!Number.isInteger(lane) || lane < 0 || lane >= state.keyCount) return;
    const canJudge = canAcceptLaneInput();
    state.lanePressed[lane] = true;
    updateLaneKeyPressed(lane, true);
    if (!canJudge) return;

    const now = getChartTime();
    const note = findHittableNote(lane, now);
    if (!note) return;
    const delta = now - note.start;
    const judgement = judgementForDelta(delta);
    if (!judgement) return;

    if (note.isLong) {
      note.status = "holding";
      note.headJudgement = judgement;
      note.headDelta = delta;
      note.releaseAccepted = false;
      state.heldLongByLane[lane] = note;
      showJudgement("Hold", delta);
      addHitEffect(lane, judgement, { kind: "hold-start", color: "#77f6bd" });
      advanceLaneCursor(lane);
    } else {
      finalizeNote(note, judgement, delta);
    }
  }

  function releaseLane(lane) {
    if (!Number.isInteger(lane) || lane < 0 || lane >= state.keyCount) return;
    state.lanePressed[lane] = false;
    updateLaneKeyPressed(lane, false);
    const note = state.heldLongByLane[lane];
    if (!note || note.status !== "holding") return;
    const now = getChartTime();
    if (now >= note.end - LONG_RELEASE_GRACE) {
      note.releaseAccepted = true;
      return;
    }
    finalizeNote(note, "Miss", now - note.end);
  }

  function findHittableNote(lane, now) {
    const notes = state.laneNotes[lane] || [];
    let cursor = state.laneCursor[lane] || 0;
    while (cursor < notes.length && notes[cursor].status !== "pending") cursor++;
    state.laneCursor[lane] = cursor;
    let best = null;
    let bestDistance = Infinity;
    for (let i = cursor; i < notes.length; i++) {
      const note = notes[i];
      if (note.status !== "pending") continue;
      if (note.start > now + JUDGE_WINDOWS.GoodEarly) break;
      const delta = now - note.start;
      const insideWindow = delta < 0
        ? Math.abs(delta) <= JUDGE_WINDOWS.GoodEarly
        : delta <= JUDGE_WINDOWS.GoodLate;
      const distance = Math.abs(delta);
      if (insideWindow && distance < bestDistance) {
        best = note;
        bestDistance = distance;
      }
    }
    return best;
  }

  function judgementForDelta(delta) {
    const distance = Math.abs(delta);
    if (distance <= JUDGE_WINDOWS.Perfect) return "Perfect";
    if (distance <= JUDGE_WINDOWS.Great) return "Great";
    if (delta < 0 && distance <= JUDGE_WINDOWS.GoodEarly) return "Good";
    if (delta >= 0 && delta <= JUDGE_WINDOWS.GoodLate) return "Good";
    return null;
  }

  function finalizeNote(note, judgement, delta = 0, options = {}) {
    if (!note || note.status === "hit" || note.status === "miss") return;
    const lane = note.lane;
    note.status = judgement === "Miss" ? "miss" : "hit";
    note.judgement = judgement;
    note.hitDelta = delta;
    if (note.isLong && state.heldLongByLane[lane] === note) state.heldLongByLane[lane] = null;

    state.counts[judgement]++;
    const multiplier = note.isLong ? LONG_NOTE_SCORE_MULTIPLIER : 1;
    state.rawScore += JUDGE_WEIGHTS[judgement] * multiplier;
    state.score = clampInt(Math.round(state.rawScore / state.maxRawScore * 100000), 0, 100000);

    if (judgement === "Perfect" || judgement === "Great") {
      state.combo++;
      state.maxCombo = Math.max(state.maxCombo, state.combo);
    } else {
      state.combo = 0;
    }

    if (judgement === "Miss" && !options.silentEffect) duckNoteSound(note);
    advanceLaneCursor(lane);
    updateScoreUi();
    updateComboUi(true);
    if (!options.silentEffect) {
      showJudgement(judgement, delta);
      addHitEffect(lane, judgement, {
        kind: note.isLong && judgement !== "Miss" ? "long-complete" : "tap"
      });
    }
  }

  function advanceLaneCursor(lane) {
    const notes = state.laneNotes[lane] || [];
    let cursor = state.laneCursor[lane] || 0;
    while (cursor < notes.length && notes[cursor].status !== "pending") cursor++;
    state.laneCursor[lane] = cursor;
  }

  function updateGameLogic(songTime, chartTime = getChartTime(songTime)) {
    updateCountdown(chartTime);
    if (chartTime >= 0 && state.status === "countdown") state.status = "playing";
    if (state.status !== "playing") return;

    while (state.nextMissIndex < state.chartNotes.length) {
      const note = state.chartNotes[state.nextMissIndex];
      if (note.start + JUDGE_WINDOWS.GoodLate >= chartTime) break;
      if (note.status === "pending") finalizeNote(note, "Miss", chartTime - note.start);
      state.nextMissIndex++;
    }

    for (let lane = 0; lane < state.heldLongByLane.length; lane++) {
      const note = state.heldLongByLane[lane];
      if (!note || note.status !== "holding") continue;
      if (chartTime >= note.end) {
        const completed = state.lanePressed[lane] || note.releaseAccepted;
        finalizeNote(note, completed ? (note.headJudgement || "Good") : "Miss", note.headDelta);
      }
    }

    const chartFinished = chartTime >= state.schedule.duration + 0.55;
    const audioFinished = songTime >= state.schedule.duration + 0.05;
    if (chartFinished && audioFinished) finishGame();
  }

  function showJudgement(judgement, delta) {
    const normalized = String(judgement || "");
    dom.judgementDisplay.className = `judgement-display ${normalized.toLowerCase()}`;
    dom.judgementText.textContent = normalized;
    dom.judgementOffset.textContent = normalized === "Hold" || normalized === "Miss"
      ? ""
      : `${delta >= 0 ? "+" : ""}${Math.round(delta * 1000)}ms`;

    if (typeof dom.judgementDisplay.getAnimations === "function") {
      for (const animation of dom.judgementDisplay.getAnimations()) animation.cancel();
    }
    if (typeof dom.judgementDisplay.animate === "function") {
      dom.judgementDisplay.animate([
        { opacity: 0, transform: "translate(-50%, -50%) scale(0.66)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.08)", offset: 0.08 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.82 },
        { opacity: 0, transform: "translate(-50%, -58%) scale(0.96)" }
      ], {
        duration: 1800,
        easing: "cubic-bezier(0.18, 0.86, 0.26, 1)"
      });
    }
  }

  function updateComboUi(pop) {
    dom.comboValue.textContent = String(state.combo);
    dom.comboDisplay.classList.toggle("visible", state.combo > 0);
    if (!pop || state.combo <= 0) return;
    dom.comboDisplay.classList.add("pop");
    if (state.comboTimer) clearTimeout(state.comboTimer);
    state.comboTimer = setTimeout(() => dom.comboDisplay.classList.remove("pop"), 120);
  }

  function addHitEffect(lane, judgement, options = {}) {
    const normalized = String(judgement || "Miss");
    const success = normalized === "Perfect" || normalized === "Great" || normalized === "Good";
    const kind = options.kind || "tap";
    const holding = kind === "hold-start";
    const color = options.color || (normalized === "Perfect" ? "#7ff7ff"
      : normalized === "Great" ? "#d59cff"
        : normalized === "Good" ? "#ffe17a" : "#ff718c");
    const duration = kind === "long-complete" ? LONG_COMPLETE_EFFECT_DURATION
      : holding ? HOLD_EFFECT_DURATION
        : success ? HIT_EFFECT_DURATION : MISS_EFFECT_DURATION;
    const particleCount = kind === "long-complete" ? 8
      : normalized === "Perfect" ? 6
        : normalized === "Great" ? 5
          : normalized === "Good" ? 4
            : holding ? 3 : 0;
    const createdAt = performance.now() / 1000;

    // 빠른 연타에서는 같은 레인의 이전 효과를 교체해 효과가 무한히 겹치지 않게 한다.
    for (let index = state.effects.length - 1; index >= 0; index--) {
      const previous = state.effects[index];
      if (previous.lane !== lane) continue;
      if (kind === "long-complete" || previous.kind !== "long-complete") {
        state.effects.splice(index, 1);
        break;
      }
    }
    while (state.effects.length >= MAX_ACTIVE_HIT_EFFECTS) state.effects.shift();

    state.effects.push({
      lane,
      color,
      judgement: normalized,
      success,
      holding,
      kind,
      duration,
      particleCount,
      createdAt
    });
    flashLaneKey(lane, normalized, color, kind);
  }

  function flashLaneKey(lane, judgement, color, kind) {
    const key = dom.laneKeys.children[lane];
    const flash = key?.querySelector(".lane-key-flash");
    if (!key || !flash || typeof flash.animate !== "function") return;
    const success = judgement !== "Miss";
    const duration = kind === "long-complete" ? 340 : kind === "hold-start" ? 240 : success ? 260 : 160;
    flash.style.backgroundColor = success ? color : "#ff718c";
    for (const animation of flash.getAnimations()) animation.cancel();
    flash.animate([
      { opacity: success ? 0.92 : 0.72, transform: "scale(0.78)" },
      { opacity: 0.36, transform: "scale(1)", offset: 0.42 },
      { opacity: 0, transform: "scale(1.12)" }
    ], { duration, easing: "cubic-bezier(0.16, 0.84, 0.28, 1)" });

    if (typeof key.animate === "function") {
      for (const animation of key.getAnimations()) animation.cancel();
      key.animate([
        { transform: "translateY(-1px) scale(1.025)" },
        { transform: "translateY(0) scale(1)" }
      ], { duration: Math.min(180, duration), easing: "ease-out" });
    }
  }

  function getHitEffectSprite(color, kind) {
    const variant = kind === "long-complete" ? "long" : "tap";
    const cacheKey = `${color}:${variant}`;
    const cached = hitEffectSpriteCache.get(cacheKey);
    if (cached) return cached;

    const size = variant === "long" ? 192 : 152;
    const sprite = document.createElement("canvas");
    sprite.width = size;
    sprite.height = size;
    const context = sprite.getContext("2d");
    const center = size / 2;
    const radius = size * 0.48;

    const glow = context.createRadialGradient(center, center, 0, center, center, radius);
    glow.addColorStop(0, "rgba(255,255,255,0.96)");
    glow.addColorStop(0.13, hexToRgba(color, 0.92));
    glow.addColorStop(0.42, hexToRgba(color, 0.38));
    glow.addColorStop(1, hexToRgba(color, 0));
    context.fillStyle = glow;
    context.fillRect(0, 0, size, size);

    const bar = context.createLinearGradient(size * 0.08, 0, size * 0.92, 0);
    bar.addColorStop(0, hexToRgba(color, 0));
    bar.addColorStop(0.24, hexToRgba(color, 0.75));
    bar.addColorStop(0.5, "rgba(255,255,255,0.95)");
    bar.addColorStop(0.76, hexToRgba(color, 0.75));
    bar.addColorStop(1, hexToRgba(color, 0));
    context.fillStyle = bar;
    context.fillRect(size * 0.08, center - size * 0.045, size * 0.84, size * 0.09);

    hitEffectSpriteCache.set(cacheKey, sprite);
    return sprite;
  }

  function prewarmHitEffectSprites() {
    const colors = ["#7ff7ff", "#d59cff", "#ffe17a", "#ff718c", "#77f6bd"];
    for (const color of colors) getHitEffectSprite(color, "tap");
    for (const color of colors.slice(0, 3)) getHitEffectSprite(color, "long-complete");
  }

  function onPointerDown(event) {
    if (!canAcceptLaneInput()) return;
    event.preventDefault();
    const lane = laneFromPointer(event);
    if (lane < 0) return;
    state.pointerLanes.set(event.pointerId, lane);
    try { dom.canvas.setPointerCapture(event.pointerId); } catch (_) {}
    pressLane(lane);
  }

  function onPointerUp(event) {
    const lane = state.pointerLanes.get(event.pointerId);
    if (!Number.isInteger(lane)) return;
    event.preventDefault();
    state.pointerLanes.delete(event.pointerId);
    releaseLane(lane);
  }

  function laneFromPointer(event) {
    const rect = dom.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const geometry = getTrackGeometry(rect.width, rect.height);
    const edges = trackEdgesAtY(geometry.judgeY, geometry);
    if (x < edges.left || x > edges.right) return -1;
    return clampInt(Math.floor((x - edges.left) / (edges.right - edges.left) * state.keyCount), 0, state.keyCount - 1);
  }

  function clearPressedLanes() {
    for (let lane = 0; lane < state.lanePressed.length; lane++) {
      state.lanePressed[lane] = false;
      updateLaneKeyPressed(lane, false);
    }
    state.pointerLanes.clear();
  }

  function updateLaneKeyPressed(lane, pressed) {
    dom.laneKeys.children[lane]?.classList.toggle("pressed", pressed);
  }

  function frameLoop(timestampMs) {
    if (state.previousFrameTimestampMs > 0) {
      const frameDelta = clamp((timestampMs - state.previousFrameTimestampMs) / 1000, 0, 0.1);
      state.frameDeltaEma += (frameDelta - state.frameDeltaEma) * 0.08;
      if (state.effects.length > 0 && (frameDelta > 0.034 || state.frameDeltaEma > 0.024)) {
        state.effectQuality = Math.max(0.5, state.effectQuality - 0.12);
      } else if (state.frameDeltaEma < 0.019) {
        state.effectQuality = Math.min(1, state.effectQuality + 0.015);
      }
    }
    state.previousFrameTimestampMs = timestampMs;
    state.lastFrameTime = timestampMs / 1000;
    const activeTimeline = isRunning() || state.status === "paused";
    const songTime = activeTimeline ? getSongTime() : getPreviewTime(timestampMs / 1000);
    const chartTime = activeTimeline ? getChartTime(songTime) : songTime;
    if (isRunning()) updateGameLogic(songTime, chartTime);
    updateProgressUi(songTime);
    drawScene(chartTime, timestampMs / 1000);
    state.animationFrame = requestAnimationFrame(frameLoop);
  }

  function getPreviewTime(realTime) {
    if (!state.schedule?.duration) return -0.7;
    if (state.status === "result") return state.schedule.duration;
    return -0.8 + Math.sin(realTime * 0.35) * 0.08;
  }

  function resizeCanvas() {
    const rect = dom.canvas.getBoundingClientRect();
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (dom.canvas.width !== width || dom.canvas.height !== height) {
      dom.canvas.width = width;
      dom.canvas.height = height;
      state.canvasWidth = rect.width;
      state.canvasHeight = rect.height;
      state.canvasDpr = dpr;
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (state.chartNotes?.length) drawChartPreview();
    }
  }

  function drawScene(songTime, realTime) {
    const width = state.canvasWidth || dom.canvas.clientWidth;
    const height = state.canvasHeight || dom.canvas.clientHeight;
    if (!width || !height) return;
    ctx2d.setTransform(state.canvasDpr, 0, 0, state.canvasDpr, 0, 0);
    drawBackground(width, height, realTime);
    const geometry = getTrackGeometry(width, height);
    drawTrack(geometry, songTime, realTime);
    drawNotes(geometry, songTime);
    drawJudgementLine(geometry, realTime);
    drawHitEffects(geometry, realTime);
  }

  function drawBackground(width, height, realTime) {
    const gradient = ctx2d.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#090b25");
    gradient.addColorStop(0.58, "#09091b");
    gradient.addColorStop(1, "#03040d");
    ctx2d.fillStyle = gradient;
    ctx2d.fillRect(0, 0, width, height);

    const glow = ctx2d.createRadialGradient(width * 0.5, height * 0.25, 0, width * 0.5, height * 0.25, width * 0.55);
    glow.addColorStop(0, "rgba(95, 79, 255, 0.23)");
    glow.addColorStop(0.45, "rgba(42, 157, 255, 0.08)");
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx2d.fillStyle = glow;
    ctx2d.fillRect(0, 0, width, height);

    for (const star of state.stars) {
      const twinkle = 0.34 + 0.36 * Math.sin(realTime * star.speed + star.phase);
      ctx2d.globalAlpha = twinkle;
      ctx2d.fillStyle = star.tint;
      ctx2d.beginPath();
      ctx2d.arc(star.x * width, star.y * height, star.size, 0, Math.PI * 2);
      ctx2d.fill();
    }
    ctx2d.globalAlpha = 1;
  }

  function getTrackGeometry(width, height) {
    const topHud = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--top-hud-height")) || 76;
    const available = height - topHud;
    const judgeY = height - Math.max(73, available * 0.11);
    const horizonY = topHud + Math.max(68, available * 0.105);
    const bottomWidth = Math.min(width * 0.88, 960);
    const topWidth = Math.max(52, bottomWidth * 0.13);
    return {
      width,
      height,
      centerX: width / 2,
      horizonY,
      judgeY,
      topHalf: topWidth / 2,
      bottomHalf: bottomWidth / 2
    };
  }

  function trackEdgesAtY(y, geometry) {
    const t = clamp((y - geometry.horizonY) / Math.max(1, geometry.judgeY - geometry.horizonY), 0, 1.25);
    const half = geometry.topHalf + (geometry.bottomHalf - geometry.topHalf) * t;
    return { left: geometry.centerX - half, right: geometry.centerX + half, width: half * 2 };
  }

  function drawTrack(geometry, songTime, realTime) {
    const top = trackEdgesAtY(geometry.horizonY, geometry);
    const bottom = trackEdgesAtY(geometry.judgeY, geometry);
    const trackGradient = ctx2d.createLinearGradient(0, geometry.horizonY, 0, geometry.judgeY);
    trackGradient.addColorStop(0, "rgba(28, 31, 78, 0.46)");
    trackGradient.addColorStop(0.68, "rgba(14, 17, 48, 0.84)");
    trackGradient.addColorStop(1, "rgba(10, 12, 35, 0.96)");
    ctx2d.fillStyle = trackGradient;
    ctx2d.beginPath();
    ctx2d.moveTo(top.left, geometry.horizonY);
    ctx2d.lineTo(top.right, geometry.horizonY);
    ctx2d.lineTo(bottom.right, geometry.judgeY);
    ctx2d.lineTo(bottom.left, geometry.judgeY);
    ctx2d.closePath();
    ctx2d.fill();

    for (let lane = 0; lane < state.keyCount; lane++) {
      if (!state.lanePressed[lane]) continue;
      const topLeft = top.left + top.width * lane / state.keyCount;
      const topRight = top.left + top.width * (lane + 1) / state.keyCount;
      const bottomLeft = bottom.left + bottom.width * lane / state.keyCount;
      const bottomRight = bottom.left + bottom.width * (lane + 1) / state.keyCount;
      const color = laneColor(lane);
      const glow = ctx2d.createLinearGradient(0, geometry.horizonY, 0, geometry.judgeY);
      glow.addColorStop(0, hexToRgba(color, 0.02));
      glow.addColorStop(1, hexToRgba(color, 0.28));
      ctx2d.fillStyle = glow;
      ctx2d.beginPath();
      ctx2d.moveTo(topLeft, geometry.horizonY);
      ctx2d.lineTo(topRight, geometry.horizonY);
      ctx2d.lineTo(bottomRight, geometry.judgeY);
      ctx2d.lineTo(bottomLeft, geometry.judgeY);
      ctx2d.closePath();
      ctx2d.fill();
    }

    ctx2d.lineWidth = 1;
    for (let lane = 0; lane <= state.keyCount; lane++) {
      const topX = top.left + top.width * lane / state.keyCount;
      const bottomX = bottom.left + bottom.width * lane / state.keyCount;
      const lineGradient = ctx2d.createLinearGradient(0, geometry.horizonY, 0, geometry.judgeY);
      lineGradient.addColorStop(0, "rgba(112, 135, 255, 0.08)");
      lineGradient.addColorStop(1, "rgba(193, 220, 255, 0.34)");
      ctx2d.strokeStyle = lineGradient;
      ctx2d.beginPath();
      ctx2d.moveTo(topX, geometry.horizonY);
      ctx2d.lineTo(bottomX, geometry.judgeY);
      ctx2d.stroke();
    }

    const approach = getApproachTime();
    const gridStep = 0.5;
    const firstGrid = Math.ceil(songTime / gridStep) * gridStep;
    for (let time = firstGrid; time <= songTime + approach + gridStep; time += gridStep) {
      const y = timeToY(time, songTime, geometry, approach);
      if (y < geometry.horizonY - 1 || y > geometry.judgeY + 1) continue;
      const edges = trackEdgesAtY(y, geometry);
      const major = Math.abs((time / gridStep) % 4) < 0.01;
      ctx2d.strokeStyle = major ? "rgba(146, 211, 255, 0.21)" : "rgba(255, 255, 255, 0.075)";
      ctx2d.lineWidth = major ? 1.2 : 0.7;
      ctx2d.beginPath();
      ctx2d.moveTo(edges.left, y);
      ctx2d.lineTo(edges.right, y);
      ctx2d.stroke();
    }

    const horizonGlow = ctx2d.createRadialGradient(geometry.centerX, geometry.horizonY, 0, geometry.centerX, geometry.horizonY, geometry.bottomHalf * 0.52);
    horizonGlow.addColorStop(0, `rgba(102, 218, 255, ${0.26 + Math.sin(realTime * 1.3) * 0.05})`);
    horizonGlow.addColorStop(1, "rgba(102, 218, 255, 0)");
    ctx2d.fillStyle = horizonGlow;
    ctx2d.fillRect(geometry.centerX - geometry.bottomHalf, geometry.horizonY - 45, geometry.bottomHalf * 2, 100);
  }

  function drawNotes(geometry, songTime) {
    const approach = getApproachTime();
    for (const note of state.chartNotes) {
      if (!note.isLong || note.status === "hit") continue;
      if (note.start > songTime + approach + 0.12) continue;
      drawLongNote(note, geometry, songTime, approach);
    }
    for (const note of state.chartNotes) {
      if (note.isLong || note.status === "hit") continue;
      if (note.start > songTime + approach + 0.12) continue;
      drawTapNote(note, geometry, songTime, approach);
    }
  }

  function drawTapNote(note, geometry, songTime, approach) {
    const y = timeToY(note.start, songTime, geometry, approach);
    const progress = clamp((y - geometry.horizonY) / Math.max(1, geometry.judgeY - geometry.horizonY), 0, 1);
    const height = getTapNoteHeight(progress);
    const lateLimit = geometry.judgeY + JUDGE_WINDOWS.GoodLate * MISSED_NOTE_FALL_PX_PER_SEC + height;
    const maxY = note.status === "miss" ? geometry.height + height + 30 : lateLimit;
    if (y < geometry.horizonY - height || y > maxY) return;

    const bounds = laneBoundsAtY(note.lane, y, geometry);
    const laneWidth = bounds.right - bounds.left;
    const margin = laneWidth * 0.12;
    const missed = note.status === "miss";
    const color = missed ? "#9ca3b8" : laneColor(note.lane);
    ctx2d.save();
    ctx2d.globalAlpha = missed ? 0.72 : 1;
    ctx2d.shadowColor = missed ? "rgba(185, 190, 205, 0.5)" : color;
    ctx2d.shadowBlur = missed ? 7 : 8 + progress * 18;
    const gradient = ctx2d.createLinearGradient(bounds.left, y, bounds.right, y);
    if (missed) {
      gradient.addColorStop(0, "rgba(220,224,235,0.76)");
      gradient.addColorStop(0.2, "#858b9e");
      gradient.addColorStop(0.8, "#858b9e");
      gradient.addColorStop(1, "rgba(220,224,235,0.76)");
    } else {
      gradient.addColorStop(0, "rgba(255,255,255,0.95)");
      gradient.addColorStop(0.18, color);
      gradient.addColorStop(0.82, color);
      gradient.addColorStop(1, "rgba(255,255,255,0.95)");
    }
    ctx2d.fillStyle = gradient;
    roundedRect(ctx2d, bounds.left + margin, y - height / 2, laneWidth - margin * 2, height, Math.min(height / 2, 10));
    ctx2d.fill();
    ctx2d.shadowBlur = 0;
    ctx2d.fillStyle = missed ? "rgba(235,238,245,0.45)" : "rgba(255,255,255,0.76)";
    roundedRect(ctx2d, bounds.left + margin * 1.45, y - height * 0.26, laneWidth - margin * 2.9, Math.max(2, height * 0.18), 4);
    ctx2d.fill();
    ctx2d.restore();
  }

  function getTapNoteHeight(progress = 1) {
    return (5 + clamp(progress, 0, 1) * 15) * TAP_NOTE_HEIGHT_SCALE;
  }

  function drawLongNote(note, geometry, songTime, approach) {
    let headTime = note.start;
    if (note.status === "holding" && songTime >= note.start) headTime = songTime;
    const headY = timeToY(headTime, songTime, geometry, approach);
    const tailY = timeToY(note.end, songTime, geometry, approach);
    const outsideAbove = headY < geometry.horizonY - 14 && tailY < geometry.horizonY - 14;
    const outsideBelow = headY > geometry.height + 70 && tailY > geometry.height + 70;
    if (outsideAbove || outsideBelow) return;

    const clampedHeadY = clamp(headY, geometry.horizonY, geometry.height + 45);
    const clampedTailY = clamp(tailY, geometry.horizonY, geometry.height + 45);
    const head = laneBoundsAtY(note.lane, clampedHeadY, geometry);
    const tail = laneBoundsAtY(note.lane, clampedTailY, geometry);
    const missed = note.status === "miss";
    const color = missed ? "#9299ac" : laneColor(note.lane);
    const headMargin = (head.right - head.left) * 0.21;
    const tailMargin = (tail.right - tail.left) * 0.25;

    ctx2d.save();
    ctx2d.globalAlpha = missed ? 0.56 : 0.78;
    ctx2d.shadowColor = missed ? "rgba(174,181,199,0.5)" : color;
    ctx2d.shadowBlur = missed ? 8 : note.status === "holding" ? 28 : 14;
    const ribbon = ctx2d.createLinearGradient(0, clampedTailY, 0, clampedHeadY);
    if (missed) {
      ribbon.addColorStop(0, "rgba(121,127,145,0.18)");
      ribbon.addColorStop(0.8, "rgba(146,153,172,0.55)");
      ribbon.addColorStop(1, "rgba(196,201,214,0.78)");
    } else {
      ribbon.addColorStop(0, hexToRgba(color, 0.18));
      ribbon.addColorStop(0.8, hexToRgba(color, note.status === "holding" ? 0.82 : 0.62));
      ribbon.addColorStop(1, hexToRgba(color, 0.95));
    }
    ctx2d.fillStyle = ribbon;
    ctx2d.beginPath();
    ctx2d.moveTo(tail.left + tailMargin, clampedTailY);
    ctx2d.lineTo(tail.right - tailMargin, clampedTailY);
    ctx2d.lineTo(head.right - headMargin, clampedHeadY);
    ctx2d.lineTo(head.left + headMargin, clampedHeadY);
    ctx2d.closePath();
    ctx2d.fill();
    ctx2d.shadowBlur = 0;
    ctx2d.strokeStyle = missed ? "rgba(210,214,225,0.52)" : hexToRgba(color, 0.82);
    ctx2d.lineWidth = missed ? 1 : 1.2;
    ctx2d.stroke();
    ctx2d.restore();

    if (note.status !== "holding" || songTime < note.end) {
      const syntheticHead = { ...note, start: headTime, status: note.status === "holding" ? "pending" : note.status };
      drawTapNote(syntheticHead, geometry, songTime, approach);
    }
  }

  function drawHitEffects(geometry, realTime) {
    let writeIndex = 0;
    for (let index = 0; index < state.effects.length; index++) {
      const effect = state.effects[index];
      if (realTime - effect.createdAt < effect.duration) state.effects[writeIndex++] = effect;
    }
    state.effects.length = writeIndex;

    const quality = clamp(state.effectQuality, 0.5, 1);
    for (const effect of state.effects) {
      const age = Math.max(0, realTime - effect.createdAt);
      const progress = clamp(age / effect.duration, 0, 1);
      const fade = Math.pow(1 - progress, 1.12);
      const bounds = laneBoundsAtY(effect.lane, geometry.judgeY, geometry);
      const laneWidth = bounds.right - bounds.left;
      const centerX = (bounds.left + bounds.right) / 2;
      const noteHeight = getTapNoteHeight(1);
      const strength = effect.kind === "long-complete" ? 1.22 : effect.holding ? 0.88 : 1;

      ctx2d.save();
      if (effect.success || effect.holding) {
        // 가벼운 단색 빔: 매 프레임 그라데이션과 큰 그림자를 만들지 않는다.
        const beamTopY = Math.max(geometry.horizonY, geometry.judgeY - (64 + progress * 112) * strength);
        const beamTop = laneBoundsAtY(effect.lane, beamTopY, geometry);
        ctx2d.globalAlpha = 0.24 * fade;
        ctx2d.fillStyle = effect.color;
        ctx2d.beginPath();
        ctx2d.moveTo(bounds.left + laneWidth * 0.08, geometry.judgeY);
        ctx2d.lineTo(bounds.right - laneWidth * 0.08, geometry.judgeY);
        ctx2d.lineTo(beamTop.right - (beamTop.right - beamTop.left) * 0.25, beamTopY);
        ctx2d.lineTo(beamTop.left + (beamTop.right - beamTop.left) * 0.25, beamTopY);
        ctx2d.closePath();
        ctx2d.fill();

        // 광원은 캐시한 스프라이트를 확대해서 그린다.
        const sprite = getHitEffectSprite(effect.color, effect.kind);
        const spriteWidth = laneWidth * (1.05 + progress * 0.72) * strength;
        const spriteHeight = noteHeight * (3.4 + progress * 1.8) * strength;
        ctx2d.globalAlpha = fade * (effect.kind === "long-complete" ? 1 : 0.9);
        ctx2d.drawImage(
          sprite,
          centerX - spriteWidth / 2,
          geometry.judgeY - spriteHeight / 2,
          spriteWidth,
          spriteHeight
        );

        // 확산 링은 한 개만 사용한다.
        const ringProgress = clamp(progress * 1.08, 0, 1);
        ctx2d.globalAlpha = fade * 0.82;
        ctx2d.strokeStyle = effect.color;
        ctx2d.lineWidth = Math.max(1.2, (3.8 - ringProgress * 2.4) * strength);
        ctx2d.beginPath();
        ctx2d.ellipse(
          centerX,
          geometry.judgeY,
          laneWidth * (0.22 + ringProgress * 0.58) * strength,
          noteHeight * (0.55 + ringProgress * 1.45) * strength,
          0,
          0,
          Math.PI * 2
        );
        ctx2d.stroke();

        const rayCount = quality < 0.7 ? 3 : effect.kind === "long-complete" ? 6 : 4;
        ctx2d.lineCap = "round";
        for (let ray = 0; ray < rayCount; ray++) {
          const angle = Math.PI * 2 * ray / rayCount + effect.lane * 0.13;
          const inner = 7 + progress * 9;
          const outer = inner + (17 + (ray % 3) * 5) * (0.55 + progress) * strength;
          ctx2d.globalAlpha = fade * (ray % 2 === 0 ? 0.72 : 0.46);
          ctx2d.strokeStyle = ray % 2 === 0 ? "#ffffff" : effect.color;
          ctx2d.lineWidth = ray % 2 === 0 ? 1.8 : 1.2;
          ctx2d.beginPath();
          ctx2d.moveTo(centerX + Math.cos(angle) * inner, geometry.judgeY + Math.sin(angle) * inner * 0.55);
          ctx2d.lineTo(centerX + Math.cos(angle) * outer, geometry.judgeY + Math.sin(angle) * outer * 0.55);
          ctx2d.stroke();
        }

        const particleCount = Math.max(2, Math.round((effect.particleCount || 0) * quality));
        for (let particle = 0; particle < particleCount; particle++) {
          const delay = (particle % 3) * 0.025;
          const localProgress = clamp((age - delay) / Math.max(0.001, effect.duration - delay), 0, 1);
          if (localProgress <= 0 || localProgress >= 1) continue;
          const spread = particleCount <= 1 ? 0 : particle / (particleCount - 1) - 0.5;
          const jitter = Math.sin((particle + 1) * 91.173 + effect.lane * 37.719 + effect.createdAt * 10.37);
          const x = centerX
            + (spread * 0.24 + jitter * 0.035) * laneWidth
            + (spread * 0.68 + jitter * 0.1) * laneWidth * localProgress;
          const y = geometry.judgeY
            - (54 + (particle % 4) * 15 + Math.abs(jitter) * 22) * localProgress
            + 58 * localProgress * localProgress;
          const size = (2.3 + (particle % 3) * 0.9) * (1 - localProgress * 0.35);
          ctx2d.globalAlpha = Math.pow(1 - localProgress, 1.25);
          ctx2d.fillStyle = localProgress < 0.25 ? "#ffffff" : effect.color;
          ctx2d.fillRect(x - size / 2, y - size / 2, size, size);
        }
      } else {
        const radius = 10 + progress * 26;
        ctx2d.globalAlpha = fade * 0.42;
        ctx2d.strokeStyle = effect.color;
        ctx2d.lineWidth = 2.2 * fade + 0.8;
        ctx2d.beginPath();
        ctx2d.ellipse(centerX, geometry.judgeY, radius, radius * 0.68, 0, 0, Math.PI * 2);
        ctx2d.stroke();
      }
      ctx2d.restore();
    }
  }

  function drawJudgementLine(geometry, realTime) {
    const bandHeight = Math.max(28, getTapNoteHeight(1) * 1.08);
    const topY = geometry.judgeY - bandHeight / 2;
    const bottomY = geometry.judgeY + bandHeight / 2;
    const top = trackEdgesAtY(topY, geometry);
    const bottom = trackEdgesAtY(bottomY, geometry);
    const pulse = 0.76 + Math.sin(realTime * 4.2) * 0.1;

    ctx2d.save();
    const fill = ctx2d.createLinearGradient(0, topY, 0, bottomY);
    fill.addColorStop(0, "rgba(80, 207, 255, 0.08)");
    fill.addColorStop(0.5, `rgba(115, 229, 255, ${0.19 * pulse})`);
    fill.addColorStop(1, "rgba(156, 119, 255, 0.09)");
    ctx2d.fillStyle = fill;
    ctx2d.beginPath();
    ctx2d.moveTo(top.left, topY);
    ctx2d.lineTo(top.right, topY);
    ctx2d.lineTo(bottom.right, bottomY);
    ctx2d.lineTo(bottom.left, bottomY);
    ctx2d.closePath();
    ctx2d.fill();

    ctx2d.strokeStyle = "rgba(158, 235, 255, 0.48)";
    ctx2d.lineWidth = 1.5;
    ctx2d.beginPath();
    ctx2d.moveTo(top.left, topY);
    ctx2d.lineTo(top.right, topY);
    ctx2d.moveTo(bottom.left, bottomY);
    ctx2d.lineTo(bottom.right, bottomY);
    ctx2d.stroke();

    const center = trackEdgesAtY(geometry.judgeY, geometry);
    ctx2d.shadowColor = "rgba(111, 229, 255, 0.95)";
    ctx2d.shadowBlur = 20;
    ctx2d.strokeStyle = `rgba(214, 250, 255, ${pulse})`;
    ctx2d.lineWidth = 4;
    ctx2d.beginPath();
    ctx2d.moveTo(center.left, geometry.judgeY);
    ctx2d.lineTo(center.right, geometry.judgeY);
    ctx2d.stroke();
    ctx2d.restore();
  }

  function laneBoundsAtY(lane, y, geometry) {
    const edges = trackEdgesAtY(y, geometry);
    return {
      left: edges.left + edges.width * lane / state.keyCount,
      right: edges.left + edges.width * (lane + 1) / state.keyCount
    };
  }

  function timeToY(targetTime, songTime, geometry, approach) {
    const delta = targetTime - songTime;
    if (delta < 0) return geometry.judgeY + Math.abs(delta) * MISSED_NOTE_FALL_PX_PER_SEC;
    const progress = 1 - delta / approach;
    if (progress < 0) return geometry.horizonY - 4;
    const eased = Math.pow(clamp(progress, 0, 1), 1.58);
    return geometry.horizonY + (geometry.judgeY - geometry.horizonY) * eased;
  }

  function getApproachTime() {
    return 2.35 / NOTE_SPEEDS[state.speedIndex];
  }

  function laneColor(lane) {
    if (state.keyCount === 4) return [LANE_COLORS[0], LANE_COLORS[1], LANE_COLORS[4], LANE_COLORS[5]][lane] || LANE_COLORS[lane];
    return LANE_COLORS[lane] || "#8be8ff";
  }

  function roundedRect(context, x, y, width, height, radius) {
    const r = Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + width, y, x + width, y + height, r);
    context.arcTo(x + width, y + height, x, y + height, r);
    context.arcTo(x, y + height, x, y, r);
    context.arcTo(x, y, x + width, y, r);
    context.closePath();
  }

  function hexToRgba(hex, alpha) {
    const normalized = String(hex).replace("#", "");
    const value = parseInt(normalized.length === 3 ? normalized.split("").map((c) => c + c).join("") : normalized, 16);
    const r = (value >> 16) & 255;
    const g = (value >> 8) & 255;
    const b = value & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function createStars(count) {
    let seed = 0x5f3759df;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    return Array.from({ length: count }, () => ({
      x: random(),
      y: random() * 0.72,
      size: 0.45 + random() * 1.25,
      speed: 0.7 + random() * 2.2,
      phase: random() * Math.PI * 2,
      tint: random() > 0.56 ? "#aeeeff" : random() > 0.5 ? "#d5bcff" : "#ffffff"
    }));
  }

  function updateCountdown(songTime) {
    let label = "";
    let isGo = false;
    if (songTime < 0) {
      const remaining = -songTime;
      label = remaining > 3 ? "READY" : String(Math.max(1, Math.ceil(remaining)));
    } else if (songTime < 0.34) {
      label = "GO!";
      isGo = true;
    }
    if (label !== state.countdownLabel) {
      state.countdownLabel = label;
      dom.countdownDisplay.textContent = label;
    }
    dom.countdownDisplay.classList.toggle("go", isGo);
  }

  function updateAllUi() {
    updateScoreUi();
    updateChartInfoUi();
    updateProgressUi(state.status === "result" ? state.schedule?.duration || 0 : 0);
    updateSpeedUi();
    updateChartOptionControls();
  }

  function updateChartInfoUi() {
    const noteCount = state.chartNotes.length;
    const longCount = state.chartNotes.filter((note) => note.isLong).length;
    const duration = state.schedule?.duration || 0;
    const difficultyLabel = DIFFICULTY_LABELS[state.difficulty] || "NORMAL";
    dom.hudSongTitle.textContent = state.title;
    dom.hudChartInfo.textContent = `${state.keyCount} KEY · ${difficultyLabel} · ${noteCount} NOTES`;
    dom.startTitle.textContent = state.title;
    dom.startKeyMode.textContent = `${state.keyCount} KEY`;
    dom.startNoteCount.textContent = noteCount.toLocaleString(I18N.locale);
    dom.startLongCount.textContent = longCount.toLocaleString(I18N.locale);
    dom.startLevel.textContent = `${difficultyLabel} ${state.chartLevel}`;
    dom.startDuration.textContent = formatClock(duration);
    dom.startChannelCount.textContent = String(state.activeParts.length);
    dom.totalTime.textContent = formatClock(duration);
    const sourceNote = state.sourceConverted
      ? T("{0} 파일을 마비노기 MML 6채널로 바꿔 만든 차트입니다. ", [T(state.sourceLabel)])
      : "";
    dom.startSubtitle.textContent = sourceNote + (state.chartDropped > 0
      ? T("선택한 난이도와 키 구성에 맞춰 음표 {0}개를 정리했습니다.", [N(state.chartDropped)])
      : T("음정 흐름과 여러 채널을 함께 분석해 만든 리듬 차트입니다."));
    dom.startStatus.className = "start-status";
    dom.startStatus.textContent = state.audioMode === "loading"
      ? T("기본 음원을 준비하고 있습니다. 준비가 끝나기 전에도 시작 버튼을 누를 수 있습니다.")
      : state.audioMode === "synth"
        ? T("기본 음원을 불러오지 못해 간이 음원으로 재생합니다.")
        : T("연주 정보를 확인한 뒤 게임을 시작하세요.");
    dom.startBtn.disabled = !noteCount;
    if (dom.startBest) {
      const best = currentBestRecord();
      dom.startBest.textContent = best
        ? T("최고 기록 · {0} {1}점 · {2}%", [best.rank, N(best.score), (best.accuracy * 100).toFixed(2)]) + (best.fullCombo ? " · FULL COMBO" : "")
        : T("{0}키 {1} 기록 없음", [state.keyCount, DIFFICULTY_LABELS[state.difficulty] || "NORMAL"]);
    }
    renderStartKeyGuide();
    drawChartPreview();
  }

  // 시작 화면의 채보 미리보기: 곡 전체를 가로로, 레인을 세로 줄로 그린다. 장노트는 막대, 북 · 심벌즈는 사각 점.
  function drawChartPreview() {
    const canvas = dom.chartPreview;
    if (!canvas) return;
    const cssWidth = Math.max(120, Math.round(canvas.clientWidth || 520));
    const cssHeight = Math.max(36, Math.round(canvas.clientHeight || 64));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
    }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssWidth, cssHeight);
    const lanes = state.keyCount;
    const duration = state.chartNotes.reduce((max, note) => Math.max(max, note.end || 0), Math.max(0.5, Number(state.schedule?.duration) || 0));
    const padX = 4;
    const rowHeight = cssHeight / lanes;
    const xOf = (time) => padX + (Math.max(0, time) / duration) * (cssWidth - padX * 2);
    for (let lane = 0; lane < lanes; lane++) {
      g.fillStyle = lane % 2 ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.065)";
      g.fillRect(0, lane * rowHeight, cssWidth, rowHeight);
    }
    const dot = Math.max(2, Math.min(5, rowHeight * 0.55));
    for (const note of state.chartNotes) {
      const y = note.lane * rowHeight + rowHeight / 2;
      g.fillStyle = laneColor(note.lane);
      if (note.isLong) {
        const x1 = xOf(note.start);
        const x2 = Math.max(x1 + dot, xOf(note.end));
        g.globalAlpha = 0.55;
        g.fillRect(x1, y - dot / 2, x2 - x1, dot);
        g.globalAlpha = 1;
        g.fillRect(x1, y - dot / 2, Math.min(2, x2 - x1), dot);
      } else if (note.perc) {
        g.fillRect(xOf(note.start) - dot / 2, y - dot / 2, dot, dot);
      } else {
        g.fillRect(xOf(note.start) - 1, y - dot / 2, 2, dot);
      }
    }
    if (dom.chartPreviewCaption) {
      const percCount = state.chartNotes.filter((note) => note.perc).length;
      const chartChannels = state.activeParts.filter((part) => state.chartParts[part]).length;
      const parts = [T("노트 채널 {0}/{1}", [chartChannels, state.activeParts.length])];
      if (percCount) parts.push(T("북 · 심벌즈 노트 {0}개", [N(percCount)]));
      dom.chartPreviewCaption.textContent = T("채보 미리보기 · {0}", [parts.join(" · ")]);
    }
  }

  function updateScoreUi() {
    dom.scoreValue.textContent = String(state.score).padStart(6, "0");
  }

  function updateProgressUi(songTime) {
    const duration = state.schedule?.duration || 0;
    const current = clamp(Number(songTime) || 0, 0, duration || 0);
    const ratio = duration > 0 ? current / duration : 0;
    dom.progressFill.style.width = `${ratio * 100}%`;
    dom.currentTime.textContent = formatClock(current);
  }

  function updateResultUi() {
    const accuracy = state.rawScore / state.maxRawScore;
    dom.resultRank.textContent = resultRank(state.score);
    dom.resultScore.textContent = String(state.score).padStart(6, "0");
    dom.resultPerfect.textContent = state.counts.Perfect.toLocaleString(I18N.locale);
    dom.resultGreat.textContent = state.counts.Great.toLocaleString(I18N.locale);
    dom.resultGood.textContent = state.counts.Good.toLocaleString(I18N.locale);
    dom.resultMiss.textContent = state.counts.Miss.toLocaleString(I18N.locale);
    dom.resultCombo.textContent = state.maxCombo.toLocaleString(I18N.locale);
    dom.resultAccuracy.textContent = `${(accuracy * 100).toFixed(2)}%`;
    dom.resultMessage.textContent = resultMessage(state.score, state.counts);
    const recordResult = state.lastRecordResult;
    if (dom.resultRecord) {
      dom.resultRecord.classList.toggle("new-record", Boolean(recordResult?.isNew));
      dom.resultRecord.textContent = !recordResult
        ? ""
        : recordResult.isNew
          ? (recordResult.previous ? T("NEW RECORD! 이전 최고 {0}점", [N(recordResult.previous.score)]) : T("NEW RECORD! 이 차트의 첫 기록입니다."))
          : T("최고 기록 {0} · {1}점", [recordResult.best.rank, N(recordResult.best.score)]);
    }
    if (dom.resultOffset) {
      const suggestion = state.offsetSuggestionMs;
      dom.resultOffset.hidden = suggestion == null;
      if (suggestion != null) {
        const shift = suggestion - state.noteOffsetMs;
        dom.resultOffsetText.textContent = T(shift > 0 ? "입력이 가운데값으로 {0}ms 늦었습니다. 노트 오프셋 {1} → {2}" : "입력이 가운데값으로 {0}ms 빨랐습니다. 노트 오프셋 {1} → {2}", [Math.abs(shift), formatNoteOffsetMs(state.noteOffsetMs), formatNoteOffsetMs(suggestion)]);
      }
    }
  }

  function resultRank(score) {
    if (score >= 100000) return "SS";
    if (score >= 95000) return "S";
    if (score >= 85000) return "A";
    if (score >= 70000) return "B";
    if (score >= 55000) return "C";
    return "D";
  }

  function resultMessage(score, counts) {
    if (score >= 100000) return T("ALL PERFECT! 모든 노트를 정확하게 연주했습니다.");
    if ((counts?.Good || 0) === 0 && (counts?.Miss || 0) === 0) return T("FULL COMBO! Perfect와 Great로 끝까지 콤보를 이어갔습니다.");
    if (score >= 90000) return T("훌륭한 연주입니다. 조금만 더 다듬으면 완벽해질 것 같습니다.");
    if (score >= 70000) return T("좋은 연주입니다. 배속을 조절해 다시 도전해 보세요.");
    return T("곡의 흐름을 익힌 뒤 다시 도전해 보세요.");
  }

  function renderLaneKeys() {
    dom.laneKeys.innerHTML = "";
    dom.laneKeys.style.gridTemplateColumns = `repeat(${state.keyCount}, minmax(0, 1fr))`;
    for (const key of state.keyConfig) {
      const item = document.createElement("div");
      item.className = "lane-key";
      const flash = document.createElement("span");
      flash.className = "lane-key-flash";
      const label = document.createElement("span");
      label.className = "lane-key-label";
      label.textContent = key.label;
      item.append(flash, label);
      dom.laneKeys.appendChild(item);
    }
  }

  function renderStartKeyGuide() {
    dom.startKeyGuide.innerHTML = "";
    for (const key of state.keyConfig) {
      const item = document.createElement("kbd");
      item.textContent = key.label;
      dom.startKeyGuide.appendChild(item);
    }
  }

  function renderInstrumentRows(values = state.instruments, chartValues = null) {
    if (!dom.instrumentRows) return;
    const sourceValues = normalizeInstrumentList(values);
    const chartParts = normalizeChartParts(chartValues
      ?? (dom.scoreDialog.open ? (readChartPartValues() || state.dialogDraftChartParts) : null)
      ?? state.chartParts);
    state.dialogDraftInstruments = [...sourceValues];
    state.dialogDraftChartParts = [...chartParts];
    dom.instrumentRows.innerHTML = "";
    for (let part = 0; part < 6; part++) {
      const row = document.createElement("div");
      row.className = "instrument-row";
      const label = document.createElement("label");
      label.htmlFor = `instrumentSelect${part}`;
      label.textContent = T(PART_LABELS[part]);
      const select = document.createElement("select");
      select.id = `instrumentSelect${part}`;
      select.dataset.instrumentPart = String(part);
      const selected = normalizeInstrumentKey(sourceValues[part]);
      for (const option of Source.instrumentOptions()) {
        select.appendChild(new Option(option.label, option.id, false, option.id === selected));
      }
      select.addEventListener("change", () => {
        state.dialogDraftInstruments = readInstrumentRowsValues() || state.dialogDraftInstruments;
      });
      // 노트: 끄면 그 채널은 배경 연주만 하고 차트에는 노트를 만들지 않는다.
      const chartToggle = document.createElement("label");
      chartToggle.className = "chart-part-toggle";
      chartToggle.title = T("끄면 이 채널은 배경 연주만 하고 노트를 만들지 않습니다.");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.chartPart = String(part);
      checkbox.checked = chartParts[part];
      checkbox.addEventListener("change", () => {
        state.dialogDraftChartParts = readChartPartValues() || state.dialogDraftChartParts;
      });
      chartToggle.append(checkbox, document.createTextNode(T("노트")));
      row.append(label, select, chartToggle);
      dom.instrumentRows.appendChild(row);
    }
  }

  function setInstrumentRowsValues(values) {
    const normalized = normalizeInstrumentList(values);
    state.dialogDraftInstruments = [...normalized];
    renderInstrumentRows(normalized);
  }

  function readInstrumentRowsValues() {
    const selects = [...dom.instrumentRows.querySelectorAll("select[data-instrument-part]")];
    if (!selects.length) return null;
    const values = Array(6).fill(DEFAULT_INSTRUMENT);
    for (const select of selects) values[Number(select.dataset.instrumentPart)] = normalizeInstrumentKey(select.value);
    return values;
  }

  function readChartPartValues() {
    const boxes = [...dom.instrumentRows.querySelectorAll("input[data-chart-part]")];
    if (!boxes.length) return null;
    const values = Array(6).fill(true);
    for (const box of boxes) values[Number(box.dataset.chartPart)] = box.checked;
    return values;
  }

  // ---- 언어 ----

  function renderLanguageSelect() {
    const select = document.getElementById("languageSelect");
    if (!select || !I18N.langs) return;
    select.innerHTML = "";
    for (const code of I18N.langs) select.appendChild(new Option(I18N.languageNames[code] || code, code, false, code === I18N.lang));
    select.addEventListener("change", () => I18N.setLanguage(select.value));
  }

  // ---- 키 배치 ----

  function keyLabel(code) {
    const text = String(code || "");
    if (text === "Space") return "SPACE";
    let match = /^Key([A-Z])$/.exec(text);
    if (match) return match[1];
    match = /^Digit(\d)$/.exec(text);
    if (match) return match[1];
    match = /^Numpad(.+)$/.exec(text);
    if (match) return `N${({ Decimal: ".", Add: "+", Subtract: "-", Multiply: "*", Divide: "/", Enter: "↵" })[match[1]] || match[1]}`;
    const named = {
      Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", BracketLeft: "[", BracketRight: "]",
      Minus: "-", Equal: "=", Backquote: "`", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
      ShiftLeft: "L-SHIFT", ShiftRight: "R-SHIFT", ControlLeft: "L-CTRL", ControlRight: "R-CTRL", AltLeft: "L-ALT", AltRight: "R-ALT",
      Enter: "ENTER", Tab: "TAB", CapsLock: "CAPS", Backspace: "BKSP"
    };
    return named[text] || text;
  }

  function keyConfigFor(count) {
    const defaults = KEY_CONFIGS[count] || KEY_CONFIGS[4];
    const custom = state.keyBindings?.[count];
    if (Array.isArray(custom) && custom.length === defaults.length && new Set(custom).size === custom.length && custom.every((code) => typeof code === "string" && code)) {
      return custom.map((code) => ({ code, label: keyLabel(code) }));
    }
    return defaults;
  }

  function readKeyBindings() {
    try {
      const parsed = JSON.parse(localStorage.getItem(KEY_BINDINGS_STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeKeyBindings() {
    try { localStorage.setItem(KEY_BINDINGS_STORAGE_KEY, JSON.stringify(state.keyBindings || {})); } catch (_) {}
  }

  function readSettings() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeSettings(value) {
    try { localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(value || {})); } catch (_) {}
  }

  function openSettingsDialog() {
    state.bindingCapture = null;
    if (dom.muteMissToggle) dom.muteMissToggle.checked = state.muteMiss;
    renderKeyBindingRows();
    setKeyBindingStatus("");
    openDialogWithPause(dom.settingsDialog);
  }

  function renderKeyBindingRows() {
    if (!dom.keyBindingRows) return;
    dom.keyBindingRows.innerHTML = "";
    for (const count of [4, 5, 6]) {
      const row = document.createElement("div");
      row.className = "key-binding-row";
      const label = document.createElement("span");
      label.className = "key-binding-label";
      label.textContent = T("{0}키", [count]);
      row.appendChild(label);
      const keys = document.createElement("div");
      keys.className = "key-binding-keys";
      keyConfigFor(count).forEach((key, lane) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "key-binding-button";
        const capturing = state.bindingCapture?.count === count && state.bindingCapture?.lane === lane;
        button.classList.toggle("capturing", capturing);
        button.textContent = capturing ? T("키 입력…") : key.label;
        button.title = T("{0}키 {1}번 레인", [count, lane + 1]);
        button.addEventListener("click", () => {
          state.bindingCapture = capturing ? null : { count, lane };
          renderKeyBindingRows();
          setKeyBindingStatus(state.bindingCapture ? T("{0}키 {1}번 레인에 쓸 키를 누르세요. (Esc: 취소)", [count, lane + 1]) : "");
        });
        keys.appendChild(button);
      });
      row.appendChild(keys);
      dom.keyBindingRows.appendChild(row);
    }
  }

  function setKeyBindingStatus(text) {
    if (dom.keyBindingStatus) dom.keyBindingStatus.textContent = text;
  }

  function handleBindingKey(event) {
    event.preventDefault();
    event.stopPropagation();
    const capture = state.bindingCapture;
    if (!capture) return;
    if (event.code === "Escape") {
      state.bindingCapture = null;
      renderKeyBindingRows();
      setKeyBindingStatus(T("키 바꾸기를 취소했습니다."));
      return;
    }
    if (!event.code || event.repeat) return;
    const codes = keyConfigFor(capture.count).map((key) => key.code);
    const existing = codes.indexOf(event.code);
    if (existing >= 0 && existing !== capture.lane) codes[existing] = codes[capture.lane];
    codes[capture.lane] = event.code;
    state.keyBindings = { ...state.keyBindings, [capture.count]: codes };
    const defaults = KEY_CONFIGS[capture.count].map((key) => key.code);
    if (codes.every((code, index) => code === defaults[index])) delete state.keyBindings[capture.count];
    writeKeyBindings();
    state.bindingCapture = null;
    applyKeyBindingChange(capture.count);
    setKeyBindingStatus(T("{0}키 {1}번 레인: {2}", [capture.count, capture.lane + 1, keyLabel(event.code)]) + (existing >= 0 && existing !== capture.lane ? T(" ({0}번 레인과 바꿈)", [existing + 1]) : ""));
  }

  function resetKeyBindings() {
    state.keyBindings = {};
    state.bindingCapture = null;
    writeKeyBindings();
    applyKeyBindingChange(state.keyCount);
    setKeyBindingStatus(T("모든 키 구성을 기본 키로 되돌렸습니다."));
  }

  function applyKeyBindingChange(count) {
    renderKeyBindingRows();
    if (count !== state.keyCount) return;
    clearPressedLanes();
    state.keyConfig = keyConfigFor(state.keyCount);
    renderLaneKeys();
    renderStartKeyGuide();
  }

  // ---- 놓친 노트 소리 ----

  function soundKey(part, start, midi) {
    return `${part}|${Math.round(Number(start) * 1000)}|${midi}`;
  }

  // 놓친 노트(장노트를 일찍 뗀 것 포함)의 남은 소리를 바로 줄인다. 이미 울린 앞부분은 되돌릴 수 없다.
  function duckNoteSound(note) {
    if (!state.muteMiss || !state.audioCtx || !note) return;
    const id = state.preparedIdByKey.get(soundKey(note.part, note.start, note.midi));
    if (id == null) return;
    const now = state.audioCtx.currentTime;
    for (const item of state.activeSources) {
      if (item.id !== id || !item.gain) continue;
      try {
        const param = item.gain.gain;
        param.cancelScheduledValues(now);
        param.setValueAtTime(Math.max(0.0001, param.value), now);
        param.exponentialRampToValueAtTime(0.0001, now + 0.06);
      } catch (_) {}
    }
  }

  // ---- 기록 ----

  function hashText(text) {
    let hash = 0x811c9dc5;
    const value = String(text || "");
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  // 같은 MML이라도 노트 채널 설정이 다르면 다른 차트로 본다.
  function songRecordKey() {
    return hashText(`${state.mml}|${normalizeChartParts(state.chartParts).map((on) => (on ? 1 : 0)).join("")}`);
  }

  function chartRecordKey() {
    return `${state.keyCount}:${state.difficulty}`;
  }

  function readRecords() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECORDS_STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeRecords(records) {
    const entries = Object.entries(records).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
    const kept = Object.fromEntries(entries.slice(0, RECORD_SONG_LIMIT));
    try { localStorage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(kept)); } catch (_) {}
  }

  function currentBestRecord() {
    if (!state.mml) return null;
    return readRecords()[songRecordKey()]?.charts?.[chartRecordKey()] || null;
  }

  function saveResultRecord() {
    if (!state.mml || !state.chartNotes.length) return null;
    const record = {
      score: state.score,
      rank: resultRank(state.score),
      accuracy: state.rawScore / state.maxRawScore,
      maxCombo: state.maxCombo,
      fullCombo: (state.counts.Good || 0) === 0 && (state.counts.Miss || 0) === 0,
      at: Date.now()
    };
    const records = readRecords();
    const songKey = songRecordKey();
    const song = records[songKey] || { title: state.title, charts: {} };
    const previous = song.charts?.[chartRecordKey()] || null;
    const isNew = !previous || record.score > previous.score;
    const best = isNew
      ? { ...record, fullCombo: record.fullCombo || Boolean(previous?.fullCombo) }
      : { ...previous, fullCombo: Boolean(previous.fullCombo || record.fullCombo) };
    song.title = state.title;
    song.updatedAt = Date.now();
    song.charts = { ...(song.charts || {}), [chartRecordKey()]: best };
    records[songKey] = song;
    writeRecords(records);
    return { isNew, previous, best, record };
  }

  // ---- 오프셋 제안 ----

  function computeOffsetSuggestion() {
    const deltas = state.chartNotes
      .filter((note) => note.status === "hit" && note.judgement && note.judgement !== "Miss" && Number.isFinite(note.hitDelta))
      .map((note) => note.hitDelta)
      .sort((a, b) => a - b);
    if (deltas.length < OFFSET_SUGGEST_MIN_SAMPLES) return null;
    const middle = deltas.length >> 1;
    const median = deltas.length % 2 ? deltas[middle] : (deltas[middle - 1] + deltas[middle]) / 2;
    if (Math.abs(median * 1000) < OFFSET_SUGGEST_MIN_MS) return null;
    const suggestion = normalizeNoteOffsetMs(state.noteOffsetMs + median * 1000);
    return suggestion === state.noteOffsetMs ? null : suggestion;
  }

  function applyOffsetSuggestion() {
    if (state.offsetSuggestionMs == null) return;
    const value = setNoteOffsetMs(state.offsetSuggestionMs, { persist: true });
    state.offsetSuggestionMs = null;
    if (dom.resultOffset) dom.resultOffset.hidden = true;
    showToast(T("노트 오프셋을 {0}로 바꿨습니다.", [formatNoteOffsetMs(value)]));
  }

  // ---- 최근 곡 ----

  function readRecent() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.mml === "string") : [];
    } catch (_) {
      return [];
    }
  }

  function writeRecent(list) {
    let items = list.slice(0, RECENT_LIMIT);
    // 저장 공간이 모자라면 오래된 곡부터 뺀다.
    while (items.length) {
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(items));
        return;
      } catch (_) {
        items = items.slice(0, -1);
      }
    }
    try { localStorage.removeItem(RECENT_STORAGE_KEY); } catch (_) {}
  }

  function addRecentSong() {
    if (!state.mml) return;
    const key = hashText(state.mml);
    const entry = {
      key,
      title: state.title,
      mml: state.mml,
      instruments: [...state.instruments],
      chartParts: [...state.chartParts],
      sourceLabel: state.sourceLabel,
      converted: state.sourceConverted,
      channelCount: state.activeParts.length,
      at: Date.now()
    };
    writeRecent([entry, ...readRecent().filter((item) => item.key !== key)]);
  }

  function openRecentDialog() {
    renderRecentList();
    openDialogWithPause(dom.recentDialog);
  }

  function renderRecentList() {
    if (!dom.recentList) return;
    const list = readRecent();
    dom.recentList.innerHTML = "";
    if (!list.length) {
      const empty = document.createElement("li");
      empty.className = "recent-empty";
      empty.textContent = T("아직 연 곡이 없습니다. 파일을 열거나 연주 정보에서 MML을 적용하면 여기에 남습니다.");
      dom.recentList.appendChild(empty);
      return;
    }
    for (const item of list) {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "recent-item";
      const title = document.createElement("strong");
      title.textContent = item.title || T("제목 없는 곡");
      const meta = document.createElement("span");
      const when = item.at ? new Date(item.at).toLocaleString(I18N.locale, { dateStyle: "short", timeStyle: "short" }) : "";
      meta.textContent = [T(item.sourceLabel || "MML"), item.channelCount ? T("{0}채널", [item.channelCount]) : "", when].filter(Boolean).join(" · ");
      button.append(title, meta);
      button.addEventListener("click", () => {
        try {
          applyScoreData({
            title: item.title,
            mml: item.mml,
            instruments: item.instruments,
            chartParts: item.chartParts,
            sourceLabel: item.sourceLabel,
            converted: item.converted,
            keyCount: state.keyCount,
            difficulty: state.difficulty,
            noteOffsetMs: state.noteOffsetMs
          }, { persist: true, source: "recent" });
          dom.recentDialog.close("loaded");
          showToast(T("{0}을(를) 다시 열었습니다.", [item.title || T("곡")]));
        } catch (err) {
          showToast(T("불러오기 실패: {0}", [shortError(err)]));
        }
      });
      li.appendChild(button);
      dom.recentList.appendChild(li);
    }
  }

  // ---- 파일 열기 · 끌어다 놓기 ----

  function openSongFilePicker() {
    if (state.loadingFile || !dom.songFileInput) return;
    dom.songFileInput.setAttribute("accept", Source.acceptAttribute());
    if (window.MabiSupportedFilesUi?.openFileInput) {
      void window.MabiSupportedFilesUi.openFileInput(dom.songFileInput);
      return;
    }
    dom.songFileInput.click();
  }

  async function loadSongFile(file) {
    if (!file || state.loadingFile) return;
    if (isRunning()) pauseGame(true);
    state.loadingFile = true;
    setFileButtonsBusy(true);
    showToast(T("{0} 불러오는 중…", [file.name]));
    try {
      const source = await Source.readFile(file);
      const info = applyScoreData({
        title: source.title,
        mml: source.mml,
        instruments: source.instruments?.length ? normalizeInstrumentList(source.instruments) : undefined,
        sourceLabel: source.sourceLabel,
        converted: Boolean(source.converted),
        keyCount: state.keyCount,
        difficulty: state.difficulty,
        noteOffsetMs: state.noteOffsetMs
      }, { persist: true, source: "file" });
      if (dom.scoreDialog.open) {
        populateScoreForm({ title: state.title, mml: state.mml, instruments: state.instruments, chartParts: state.chartParts }, { defaultInstruments: state.instrumentBaseline });
      }
      const notes = [];
      if (source.skippedChannels > 0) notes.push(T("채널 {0}개는 6채널을 넘어 뺐습니다", [source.skippedChannels]));
      showToast(T("{0} · {1}채널 · 노트 {2}개", [T(source.sourceLabel), info.channelCount, N(info.noteCount)]) + (notes.length ? ` (${notes.join(", ")})` : ""));
    } catch (err) {
      console.error("[MobiBeats] file load failed", err);
      showToast(T("불러오기 실패: {0}", [shortError(err)]));
    } finally {
      state.loadingFile = false;
      setFileButtonsBusy(false);
    }
  }

  function setFileButtonsBusy(busy) {
    for (const button of [dom.openFileBtn, dom.dialogOpenFileBtn]) {
      if (!button) continue;
      button.disabled = busy;
      button.textContent = busy ? T("불러오는 중…") : T("파일 열기");
    }
  }

  function dragHasFiles(event) {
    return Array.from(event.dataTransfer?.types || []).includes("Files");
  }

  function onDragEnter(event) {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    state.dragDepth += 1;
    dom.dropOverlay?.classList.add("visible");
  }

  function onDragOver(event) {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(event) {
    if (!dragHasFiles(event)) return;
    state.dragDepth = Math.max(0, state.dragDepth - 1);
    if (!state.dragDepth) dom.dropOverlay?.classList.remove("visible");
  }

  function onDrop(event) {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    state.dragDepth = 0;
    dom.dropOverlay?.classList.remove("visible");
    const files = window.MabiUtils?.getDroppedFiles ? window.MabiUtils.getDroppedFiles(event.dataTransfer) : Array.from(event.dataTransfer?.files || []);
    const file = files[0];
    if (!file) return;
    if (!Source.isSupportedFile(file)) {
      showToast(T("지원하지 않는 파일입니다."));
      return;
    }
    void loadSongFile(file);
  }

  function openScoreDialog() {
    state.scoreDialogApplied = false;
    state.dialogDefaultInstruments = [...state.instrumentBaseline];
    populateScoreForm(
      { title: state.title, mml: state.mml, instruments: state.instruments, chartParts: state.chartParts },
      { defaultInstruments: state.instrumentBaseline }
    );
    openDialogWithPause(dom.scoreDialog);
  }

  function populateScoreForm(data, options = {}) {
    const normalized = normalizeScorePayload(data);
    dom.songTitleInput.value = normalized.title;
    dom.mmlInput.value = normalized.mml;
    state.dialogDraftInstruments = normalizeInstrumentList(normalized.instruments);
    if (options.useAsDefault) state.dialogDefaultInstruments = [...state.dialogDraftInstruments];
    else if (options.defaultInstruments) state.dialogDefaultInstruments = normalizeInstrumentList(options.defaultInstruments);
    renderInstrumentRows(state.dialogDraftInstruments, normalizeChartParts(normalized.chartParts));
    inspectDialogMml(normalized.mml);
    setDialogStatus(T("MML과 6개 채널의 악기를 확인한 뒤 적용하세요."), "");
  }

  function scheduleDialogMmlInspection() {
    if (state.dialogParseTimer) clearTimeout(state.dialogParseTimer);
    state.dialogParseTimer = setTimeout(() => inspectDialogMml(dom.mmlInput.value), 140);
  }

  function inspectDialogMml(value) {
    if (!dom.scoreChannelCount) return;
    try {
      const normalized = normalizeScorePayload({ mml: value, instruments: state.dialogDraftInstruments || state.instruments });
      const parsed = parseMabinogiMml(normalized.mml);
      const count = parsed.parts.filter((part) => part.notes.some((note) => note.volume > 0)).length;
      dom.scoreChannelCount.textContent = T("MML 채널 {0}개", [count]);
      dom.scoreChannelCount.className = "state-pill channel-count-pill";
      dom.scoreChannelCount.title = T("소리 나는 MML 채널 {0}개", [count]);
      return count;
    } catch (err) {
      dom.scoreChannelCount.textContent = T("MML 확인 필요");
      dom.scoreChannelCount.className = "state-pill channel-count-pill error";
      dom.scoreChannelCount.title = shortError(err);
      return 0;
    }
  }

  function onScoreFormSubmit(event) {
    event.preventDefault();
    const instruments = readInstrumentRowsValues() || state.instruments;
    const chartParts = readChartPartValues() || state.chartParts;
    try {
      const info = applyScoreData({
        title: dom.songTitleInput.value,
        mml: dom.mmlInput.value,
        instruments,
        chartParts,
        sourceLabel: state.sourceLabel,
        converted: state.sourceConverted,
        keyCount: state.keyCount,
        difficulty: state.difficulty,
        noteOffsetMs: state.noteOffsetMs
      }, { persist: true, source: "dialog", updateInstrumentBaseline: false });
      state.scoreDialogApplied = true;
      state.dialogDraftInstruments = null;
      setDialogStatus(T("{0}키 · {1} · 노트 {2}개 차트를 만들었습니다.", [info.keyCount, DIFFICULTY_LABELS[info.difficulty], N(info.noteCount)]), "success");
      dom.scoreDialog.close("applied");
      showToast(T("연주 정보를 적용했습니다."));
    } catch (err) {
      setDialogStatus(shortError(err), "error");
      inspectDialogMml(dom.mmlInput.value);
    }
  }

  function setDialogStatus(text, type) {
    dom.scoreParseStatus.textContent = text;
    dom.scoreParseStatus.className = `dialog-status${type ? ` ${type}` : ""}`;
  }

  function formatNoteOffsetMs(value) {
    const normalized = normalizeNoteOffsetMs(value);
    return `${normalized > 0 ? "+" : ""}${normalized}ms`;
  }

  function setNoteOffsetMs(value, options = {}) {
    state.noteOffsetMs = normalizeNoteOffsetMs(value, state.noteOffsetMs);
    updateNoteOffsetUi();
    if (options.persist) {
      saveNoteOffset();
      saveScore();
    }
    return state.noteOffsetMs;
  }

  function updateNoteOffsetUi() {
    const label = formatNoteOffsetMs(state.noteOffsetMs);
    if (dom.offsetValue) dom.offsetValue.textContent = label;
    if (dom.offsetBtn) {
      dom.offsetBtn.title = T("노트 오프셋 {0} · 노트 판정 시점을 앞뒤로 조절합니다.", [label]);
      dom.offsetBtn.setAttribute("aria-label", T("노트 오프셋 {0}", [label]));
    }
  }

  function openOffsetDialog() {
    if (!dom.offsetDialog || !dom.noteOffsetSlider) return;
    dom.noteOffsetSlider.value = String(state.noteOffsetMs);
    updateOffsetDialogPreview();
    openDialogWithPause(dom.offsetDialog);
  }

  function updateOffsetDialogPreview() {
    if (!dom.noteOffsetSlider || !dom.offsetDialogValue) return;
    dom.offsetDialogValue.textContent = formatNoteOffsetMs(dom.noteOffsetSlider.value);
  }

  function onOffsetQuickAction(event) {
    if (!dom.noteOffsetSlider) return;
    const button = event.currentTarget;
    const explicit = button.dataset.offsetValue;
    const adjust = Number(button.dataset.offsetAdjust || 0);
    const next = explicit != null
      ? normalizeNoteOffsetMs(explicit)
      : normalizeNoteOffsetMs(Number(dom.noteOffsetSlider.value) + adjust);
    dom.noteOffsetSlider.value = String(next);
    updateOffsetDialogPreview();
  }

  function onOffsetFormSubmit(event) {
    event.preventDefault();
    const value = setNoteOffsetMs(dom.noteOffsetSlider?.value, { persist: true });
    dom.offsetDialog?.close("applied");
    showToast(T("노트 오프셋을 {0}로 설정했습니다.", [formatNoteOffsetMs(value)]));
  }

  function openHelpDialog() {
    openDialogWithPause(dom.helpDialog);
  }

  function openDialogWithPause(dialog) {
    const wasRunning = isRunning();
    const wasPaused = state.status === "paused";
    state.resumeAfterDialog = wasRunning;
    state.scoreDialogOpenedFromPause = wasPaused;
    if (wasRunning) {
      pauseGame(false);
      hideOverlay(dom.pauseOverlay);
    } else if (wasPaused) {
      hideOverlay(dom.pauseOverlay);
    }
    if (!dialog.open) dialog.showModal();
  }

  function onDialogClosed(dialog) {
    if (dialog === dom.scoreDialog && state.scoreDialogApplied) {
      state.resumeAfterDialog = false;
      state.scoreDialogOpenedFromPause = false;
      state.dialogDraftInstruments = null;
      return;
    }
    if (dialog === dom.scoreDialog) state.dialogDraftInstruments = null;
    if (state.resumeAfterDialog && state.status === "paused") {
      state.resumeAfterDialog = false;
      void resumeGame();
      return;
    }
    if (state.scoreDialogOpenedFromPause && state.status === "paused") {
      state.scoreDialogOpenedFromPause = false;
      showOverlay(dom.pauseOverlay);
    }
  }

  function onDifficultyControlClick(event) {
    const button = event.target.closest("button[data-difficulty]");
    if (!button || !dom.difficultyControl?.contains(button)) return;
    const next = normalizeDifficulty(button.dataset.difficulty, state.difficulty);
    if (next === state.difficulty) return;
    const previous = state.difficulty;
    state.difficulty = next;
    try {
      rebuildChart();
      showToast(T("난이도 {0}로 변경했습니다.", [DIFFICULTY_LABELS[next]]));
    } catch (err) {
      state.difficulty = previous;
      updateChartOptionControls();
      showToast(T("난이도 변경 실패: {0}", [shortError(err)]));
    }
  }

  function onKeyModeControlClick(event) {
    const button = event.target.closest("button[data-key-count]");
    if (!button || !dom.keyModeControl?.contains(button)) return;
    const next = normalizeKeyCount(button.dataset.keyCount, state.keyCount);
    if (next === state.keyCount) return;
    const previous = state.keyCount;
    state.keyCount = next;
    state.keyConfig = keyConfigFor(next);
    try {
      rebuildChart();
      showToast(T("{0}키 구성으로 변경했습니다.", [next]));
    } catch (err) {
      state.keyCount = previous;
      state.keyConfig = keyConfigFor(previous);
      updateChartOptionControls();
      showToast(T("키 구성 변경 실패: {0}", [shortError(err)]));
    }
  }

  function updateChartOptionControls() {
    dom.difficultyControl?.querySelectorAll("button[data-difficulty]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.difficulty === state.difficulty));
    });
    dom.keyModeControl?.querySelectorAll("button[data-key-count]").forEach((button) => {
      button.setAttribute("aria-pressed", String(Number(button.dataset.keyCount) === state.keyCount));
    });
  }

  function formatSpeed(value) {
    const label = Number(value).toFixed(2).replace(/0+$/, "").replace(/\.$/, ".0");
    return `${label}×`;
  }

  function cycleNoteSpeed() {
    state.speedIndex = (state.speedIndex + 1) % NOTE_SPEEDS.length;
    updateSpeedUi();
    showToast(T("노트 배속 {0}", [formatSpeed(NOTE_SPEEDS[state.speedIndex])]));
  }

  function updateSpeedUi() {
    dom.speedValue.textContent = formatSpeed(NOTE_SPEEDS[state.speedIndex]);
  }

  function setVolume(value) {
    state.volume = clamp(Number(value) || 0, 0, 1.5);
    const percent = Math.round(state.volume * 100);
    dom.volumeSlider.value = String(percent);
    dom.volumeValue.textContent = `${percent}%`;
    updateMasterGain();
  }

  function updateMasterGain() {
    if (!state.masterGain || !state.audioCtx) return;
    const target = Math.pow(state.volume, 1.32) * 0.95;
    state.masterGain.gain.setTargetAtTime(target, state.audioCtx.currentTime, 0.012);
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) await dom.app.requestFullscreen?.();
      else await document.exitFullscreen?.();
    } catch (err) {
      showToast(T("전체 화면 전환 실패: {0}", [shortError(err)]));
    }
  }

  function updateFullscreenUi() {
    dom.fullscreenBtn.setAttribute("aria-label", T(document.fullscreenElement ? "전체 화면 종료" : "전체 화면"));
    dom.fullscreenBtn.title = T(document.fullscreenElement ? "전체 화면 종료" : "전체 화면");
  }

  function closeRhythmGame() {
    stopGameAudio();
    postToParent("MML_RHYTHM_CLOSE", { version: APP_VERSION });
    if (!state.embedded) showToast(T("독립 페이지에서는 브라우저 탭을 닫아 주세요."));
  }

  function onParentMessage(event) {
    if (event.origin !== location.origin) return;
    const data = event.data;
    if (!data || typeof data !== "object" || !MESSAGE_LOAD_TYPES.has(data.type)) return;
    try {
      applyScoreData(data.payload || data, { persist: false, source: "message" });
      showToast(T("연주 정보를 받았습니다."));
    } catch (err) {
      postToParent("MML_RHYTHM_ERROR", { version: APP_VERSION, message: shortError(err) });
      showToast(T("연주 정보 불러오기 실패: {0}", [shortError(err)]));
    }
  }

  function announceReady() {
    postToParent("MML_RHYTHM_READY", {
      version: APP_VERSION,
      accepts: ["mml", "midiBytes", "midiBuffer", "midiData", "title", "instruments", "chartParts", "parts", "keyCount", "difficulty", "noteOffsetMs", "sourceLabel"]
    });
  }

  function postToParent(type, payload = {}) {
    if (window.parent === window) return;
    const targetOrigin = location.origin === "null" ? "*" : location.origin;
    window.parent.postMessage({ type, payload, ...payload }, targetOrigin);
  }

  function getPublicChartInfo() {
    return {
      title: state.title,
      sourceType: state.sourceType,
      keyCount: state.keyCount,
      channelCount: state.activeParts.length,
      noteCount: state.chartNotes.length,
      longNoteCount: state.chartNotes.filter((note) => note.isLong).length,
      droppedNoteCount: state.chartDropped,
      duration: state.schedule?.duration || 0,
      level: state.chartLevel,
      difficulty: state.difficulty,
      noteOffsetMs: state.noteOffsetMs
    };
  }

  function saveScore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        title: state.title,
        mml: state.mml,
        instruments: state.instruments,
        chartParts: state.chartParts,
        sourceLabel: state.sourceLabel,
        converted: state.sourceConverted,
        keyCount: state.keyCount,
        difficulty: state.difficulty,
        noteOffsetMs: state.noteOffsetMs
      }));
    } catch (_) {}
  }

  function readSavedScore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.mml) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function saveNoteOffset() {
    try { localStorage.setItem(OFFSET_STORAGE_KEY, String(state.noteOffsetMs)); } catch (_) {}
  }

  function readSavedNoteOffset() {
    try { return normalizeNoteOffsetMs(localStorage.getItem(OFFSET_STORAGE_KEY), 0); }
    catch (_) { return 0; }
  }

  function setAudioStatus(text, type = "", autoHide = false) {
    dom.audioStatus.textContent = text;
    dom.audioStatus.className = `audio-status${type ? ` ${type}` : ""}`;
    if (state.audioStatusTimer) clearTimeout(state.audioStatusTimer);
    if (autoHide) {
      state.audioStatusTimer = setTimeout(() => dom.audioStatus.classList.add("hidden"), 2200);
    }
  }

  function setStartError(message) {
    dom.startStatus.textContent = message;
    dom.startStatus.className = "start-status error";
    dom.startBtn.disabled = true;
  }

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.add("visible");
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => dom.toast.classList.remove("visible"), 2600);
  }

  function showOverlay(element) {
    element?.classList.add("visible");
  }

  function hideOverlay(element) {
    element?.classList.remove("visible");
  }

  function formatClock(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const total = Math.floor(value + 0.0001);
    const minutes = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  const publicApi = Object.freeze({
    version: APP_VERSION,
    loadScore(data) {
      return applyScoreData(data, { persist: false, source: "api" });
    },
    loadMidi(bytes, options = {}) {
      return applyScoreData({ ...options, midiBytes: bytes }, { persist: false, source: "api" });
    },
    parseMidi(bytes, options = {}) {
      return parseMidiDocument(bytes, options);
    },
    async loadSoundBank(source, options = {}) {
      const bank = await parseSoundBankSource(source, options);
      stopGameAudio();
      state.soundFont = bank;
      state.soundFontPromise = Promise.resolve(bank);
      state.preparedAudioNotes = null;
      state.audioMode = "soundbank";
      state.soundFontError = null;
      dom.soundBankState.textContent = T("{0} 준비됨", [String(bank.fileName || bank.format || "SoundBank")]);
      dom.soundBankState.className = "state-pill ready";
      renderInstrumentRows(dom.scoreDialog.open ? (readInstrumentRowsValues() || state.dialogDraftInstruments || state.instruments) : state.instruments);
      updateChartInfoUi();
      return bank;
    },
    start() { return startGame(); },
    pause() { if (isRunning()) pauseGame(true); },
    resume() { if (state.status === "paused") return resumeGame(); },
    openScoreDialog,
    getChartInfo: getPublicChartInfo,
    getChartPreview() {
      return state.chartNotes.map((note) => ({
        id: note.id,
        part: note.part,
        lane: note.lane,
        start: note.start,
        end: note.end,
        durationBeats: note.durationBeats,
        isLong: note.isLong,
        midi: note.midi
      }));
    },
    getScoreData() {
      return {
        title: state.title,
        sourceType: state.sourceType,
        sourceMetadata: state.sourceMetadata ? { ...state.sourceMetadata, warnings: [...(state.sourceMetadata.warnings || [])] } : null,
        mml: state.mml,
        instruments: [...state.instruments],
        chartParts: [...state.chartParts],
        keyCount: state.keyCount,
        difficulty: state.difficulty,
        noteOffsetMs: state.noteOffsetMs
      };
    },
    setDifficulty(value) {
      state.difficulty = normalizeDifficulty(value, state.difficulty);
      return rebuildChart();
    },
    setKeyCount(value) {
      state.keyCount = normalizeKeyCount(value, state.keyCount);
      state.keyConfig = keyConfigFor(state.keyCount);
      return rebuildChart();
    },
    setNoteOffset(value) {
      return setNoteOffsetMs(value, { persist: true });
    },
    calculateScore(results) {
      let raw = 0;
      let maximum = 0;
      for (const item of Array.from(results || [])) {
        const multiplier = item?.isLong || item?.hold ? LONG_NOTE_SCORE_MULTIPLIER : 1;
        maximum += JUDGE_WEIGHTS.Perfect * multiplier;
        raw += (JUDGE_WEIGHTS[item?.judgement || item?.grade] || 0) * multiplier;
      }
      return maximum ? clampInt(Math.round(raw / maximum * 100000), 0, 100000) : 0;
    }
  });

  window.MobiBeats = publicApi;
  window.MmlRhythmGame = publicApi;

  init();
})();
