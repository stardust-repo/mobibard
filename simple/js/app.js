(() => {
  "use strict";

  const LANGUAGE_KEY = "mobibard.player.language";
  const THEME_KEY = "mobibard.player.theme";
  const MAX_SPLIT_CHARS = 2400;
  const SUPPORTED_LANGUAGES = ["ko", "ja", "en", "zh-CN", "zh-TW"];
  const LANGUAGE_QUERY_KEYS = ["lang", "language", "locale"];
  const PLAY_LOOKAHEAD_SEC = 0.7;
  const PLAY_SCHEDULER_MS = 120;
  const FIXED_PLAYBACK_BANK = 0;
  const FIXED_PLAYBACK_PROGRAM = 0;
  const GENERATED_MML_LEADING_SILENCE_SECONDS = 2;

  const LOCALE_FILES = Object.freeze({ ko: "ko.js", ja: "ja.js", en: "en.js", "zh-CN": "zh-CN.js", "zh-TW": "zh-TW.js" });
  const LOCALE_VERSION = "5.2.0";
  const LOCALE_REVISION = "20261222-tut1";
  const localeCache = new Map();
  const localeLoadPromises = new Map();

  const $ = id => document.getElementById(id);
  const els = {
    fileInput: $("midiFileInput"),
    fileButton: $("fileButton"),
    dropZone: $("dropZone"),
    dropHint: $("dropHint"),
    fileName: $("fileName"),
    quantizeLabel: $("quantizeLabel"),
    quantizeOptions: $("quantizeOptions"),
    channelCountLabel: $("channelCountLabel"),
    channelCountOptions: $("channelCountOptions"),
    restLabel: $("restLabel"),
    restOptions: $("restOptions"),
    allRestButton: $("allRestButton"),
    volumeFixedLabel: $("volumeFixedLabel"),
    volumeFixedOptions: $("volumeFixedOptions"),
    fadeInLabel: $("fadeInLabel"),
    fadeInOptions: $("fadeInOptions"),
    fadeOutLabel: $("fadeOutLabel"),
    fadeOutOptions: $("fadeOutOptions"),
    tutorialButton: $("simpleTutorialBtn"),
    playbackControls: $("playbackControls"),
    playButton: $("playButton"),
    rewindButton: $("rewindButton"),
    playbackSlider: $("playbackSlider"),
    results: $("results"),
    resultsTitle: $("resultsTitle"),
    resultsSummary: $("resultsSummary"),
    splitResults: $("splitResults"),
    fullScoreTitle: $("fullScoreTitle"),
    fullScoreDetail: $("fullScoreDetail"),
    copyAllButton: $("copyAllButton"),
    copyButtons: $("copyButtons"),
    pageTitleText: $("pageTitleText"),
    subtitle: $("subtitle"),
    sourceStepTitle: $("sourceStepTitle"),
    sourceStepDescription: $("sourceStepDescription"),
    convertStepTitle: $("convertStepTitle"),
    convertStepDescription: $("convertStepDescription"),
    resultStepTitle: $("resultStepTitle"),
    resultStepDescription: $("resultStepDescription"),
    brandName: $("brandName"),
    fullEditorLink: $("fullEditorLink"),
    siteMapButton: $("siteMapButton"),
    siteMapLabel: $("siteMapLabel"),
    siteMapSimpleLink: $("siteMapSimpleLink"),
    siteMapPlayerLink: $("siteMapPlayerLink"),
    siteMapRollscriptorLink: $("siteMapRollscriptorLink"),
    siteMapVeloscriptorLink: $("siteMapVeloscriptorLink"),
    discordLink: $("discordLink"),
    settingsControl: $("settingsControl"),
    settingsButton: $("settingsButton"),
    settingsMenu: $("settingsMenu"),
    languageSelect: $("languageSelect"),
    languageLabel: $("languageLabel"),
    themeLabel: $("themeLabel"),
    themeButton: $("themeButton"),
    themeButtonText: $("themeButtonText"),
    toast: $("simpleToast")
  };

  function openFilePickerInput(input) {
    if (!input || input.disabled) return;
    const groupedPicker = window.MabiSupportedFilesUi?.openFileInput;
    if (typeof groupedPicker === "function") {
      void groupedPicker(input);
      return;
    }
    input.click();
  }

  let language = resolveInitialLanguage();
  let activeLocale = null;
  let selectedFile = null;
  let selectedBytes = null;
  let selectedRest = "32";
  let selectedQuantize = 64;
  // 채널 수(1~6). 메인 주자 채널은 1·2채널이면 그대로, 3채널 이상이면 3입니다.
  let selectedChannelCount = 3;
  let currentPartCount = 3;
  let selectedFadeIn = 0;
  let selectedFadeOut = 0;
  let selectedFixedVolume = null;
  let selectedVolumeSimplify = false;
  let currentMml = "";
  let resultPages = [];
  let conversionSerial = 0;
  let fileSelectionSerial = 0;
  let conversionTimer = 0;

  let audioCtx = null;
  let masterGain = null;
  let playbackSoundFont = null;
  let fixedPlaybackPreset = null;
  let currentPartInstIds = [];
  let partPlaybackPresets = null;
  let playbackSoundFontPromise = null;
  let preparedPlaybackNotes = null;
  let playbackSchedule = null;
  let playbackPlaying = false;
  let playbackOffset = 0;
  let playContextStart = 0;
  let playOffsetStart = 0;
  let schedulerTimer = 0;
  let progressRaf = 0;
  let activeSampleSources = [];
  let scheduledPlaybackIds = new Set();
  let seekWasPlaying = false;
  let isSeeking = false;

  function readStorage(key) {
    try { return localStorage.getItem(key) || ""; } catch (_) { return ""; }
  }

  function writeStorage(key, value) {
    try { localStorage.setItem(key, value); } catch (_) {}
  }

  function normalizeLanguage(value) {
    const raw = String(value || "").trim().replace(/_/g, "-");
    const lower = raw.toLowerCase();
    if (lower === "ko" || lower.startsWith("ko-")) return "ko";
    if (lower === "ja" || lower.startsWith("ja-")) return "ja";
    if (lower === "en" || lower.startsWith("en-")) return "en";
    if (lower === "zh-cn" || lower === "zh-sg" || lower === "zh-hans" || lower.startsWith("zh-hans-")) return "zh-CN";
    if (lower === "zh-tw" || lower === "zh-hk" || lower === "zh-mo" || lower === "zh-hant" || lower.startsWith("zh-hant-")) return "zh-TW";
    if (lower === "zh" || lower.startsWith("zh-")) return "zh-CN";
    return "";
  }

  function readLanguageQuery() {
    try {
      const params = new URL(window.location.href).searchParams;
      for (const key of LANGUAGE_QUERY_KEYS) {
        if (!params.has(key)) continue;
        const raw = String(params.get(key) || "").trim();
        if (!raw || /^(?:auto|browser|system)$/i.test(raw)) return { mode: "auto", language: "" };
        const normalized = normalizeLanguage(raw);
        return { mode: "fixed", language: SUPPORTED_LANGUAGES.includes(normalized) ? normalized : "en" };
      }
    } catch (_) {}
    return { mode: "auto", language: "" };
  }

  function clearLanguageQuery() {
    try {
      const url = new URL(window.location.href);
      let changed = false;
      for (const key of LANGUAGE_QUERY_KEYS) {
        if (!url.searchParams.has(key)) continue;
        url.searchParams.delete(key);
        changed = true;
      }
      if (changed && window.history?.replaceState) window.history.replaceState(window.history.state, "", url.href);
    } catch (_) {}
  }

  function resolveInitialLanguage() {
    const query = readLanguageQuery();
    if (query.mode === "fixed") return query.language;
    const cached = normalizeLanguage(readStorage(LANGUAGE_KEY));
    if (cached && SUPPORTED_LANGUAGES.includes(cached)) return cached;
    const candidates = Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language || ""];
    for (const candidate of candidates) {
      const browser = normalizeLanguage(candidate);
      if (SUPPORTED_LANGUAGES.includes(browser)) return browser;
    }
    return "en";
  }

  function validateLocaleData(data, code) {
    if (!data || typeof data !== "object" || !data.strings || typeof data.strings !== "object") {
      throw new Error(`Invalid simple locale data: ${code}`);
    }
    return { ...data, code, strings: data.strings };
  }

  function buildLocaleUrl(code) {
    const file = LOCALE_FILES[code] || LOCALE_FILES.en;
    const url = new URL(`locale/${file}`, document.baseURI);
    if (url.protocol !== "file:") {
      url.searchParams.set("v", LOCALE_VERSION);
      url.searchParams.set("rev", LOCALE_REVISION);
    }
    return url.href;
  }

  async function loadLocale(code) {
    const normalized = SUPPORTED_LANGUAGES.includes(code) ? code : "en";
    if (localeCache.has(normalized)) return localeCache.get(normalized);
    if (localeLoadPromises.has(normalized)) return localeLoadPromises.get(normalized);

    const bundled = window.__MOBIBARD_SIMPLE_LOCALES__?.[normalized];
    if (bundled) {
      const locale = validateLocaleData(bundled, normalized);
      localeCache.set(normalized, locale);
      return locale;
    }

    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.async = true;
      script.charset = "utf-8";
      script.dataset.mobibardSimpleLocale = normalized;
      script.src = buildLocaleUrl(normalized);
      script.onload = () => {
        try {
          const data = window.__MOBIBARD_SIMPLE_LOCALES__?.[normalized];
          const locale = validateLocaleData(data, normalized);
          localeCache.set(normalized, locale);
          resolve(locale);
        } catch (error) {
          reject(error);
        } finally {
          script.remove();
        }
      };
      script.onerror = () => {
        script.remove();
        reject(new Error(`Simple locale load failed: ${normalized}`));
      };
      document.head.appendChild(script);
    });

    localeLoadPromises.set(normalized, promise);
    try { return await promise; }
    finally { localeLoadPromises.delete(normalized); }
  }

  function t(key, values = []) {
    let text = activeLocale?.strings?.[key] ?? String(key);
    values.forEach((value, index) => { text = text.replaceAll(`{${index}}`, String(value)); });
    return text;
  }

  function engineText(key, values = []) {
    const map = {
      "midi.err_no_notes": "engineNoNotes",
      "midi.err_selected_no_notes": "engineSelectedNoNotes",
      "midi.err_smpte": "engineSmpte",
      "midi.err_header": "engineHeader",
      "midi.err_header_length": "engineHeader",
      "midi.err_track_header": "engineHeader",
      "rest.err_limit": "restError",
      "xml.err_empty": "xmlEmpty",
      "xml.err_score_missing": "xmlInvalid",
      "xml.err_zip_empty": "xmlInvalid",
      "xml.err_body_missing": "xmlInvalid",
      "xml.err_central_dir": "xmlInvalid",
      "xml.err_compression": "xmlInvalid",
      "xml.err_decompress_unsupported": "xmlDecompress",
      "xml.err_notes_missing": "xmlNoNotes",
      "xml.err_parse": "xmlInvalid",
      "xml.err_parts_missing": "xmlInvalid",
      "xml.err_score_type": "xmlInvalid",
      "xml.parse_error": "xmlInvalid",
      "simple.err_playback_plugin": "playbackPluginMissing",
      "simple.err_soundbank": "soundbankMissing",
      "simple.err_preset": "presetMissing",
      "simple.err_no_audible": "noAudiblePlayback"
    };
    const uiKey = map[key];
    if (uiKey) return t(uiKey, values);
    if (activeLocale?.strings?.[key] != null) return t(key, values);
    if (key === "ui.no_notes") return t("engineNoNotes");
    if (key === "midi.program_number") return ({ ko: `프로그램 ${values[0] ?? ""}`, ja: `プログラム ${values[0] ?? ""}`, "zh-CN": `音色 ${values[0] ?? ""}`, "zh-TW": `音色 ${values[0] ?? ""}` }[language] || `Program ${values[0] ?? ""}`);
    if (key === "midi.part_default") return ({ ko: `파트 ${values[0] ?? ""}`, ja: `パート ${values[0] ?? ""}`, "zh-CN": `声部 ${values[0] ?? ""}`, "zh-TW": `聲部 ${values[0] ?? ""}` }[language] || `Part ${values[0] ?? ""}`);
    if (key === "ui.beat") return ({ ko: "리듬", ja: "リズム", "zh-CN": "节拍", "zh-TW": "節拍" }[language] || "Beat");
    if (key === "snd.no_inst") return ({ ko: "악기 없음", ja: "楽器なし", "zh-CN": "无乐器", "zh-TW": "無樂器" }[language] || "No instrument");
    if (key === "midi.convert_result_brief" || key === "midi.warn_pitch_skipped" || key === "midi.warn_missing_note_off") return "";
    if (key === "midi.note_count") return String(values[0] ?? "");
    if (key.startsWith("split.warn_")) return "";
    return String(key);
  }

  window.MobibardI18n = { t: engineText, translate: engineText };

  async function applyLanguage(nextLanguage, persist = true, source = "app") {
    if (source === "user") clearLanguageQuery();
    let resolved = SUPPORTED_LANGUAGES.includes(nextLanguage) ? nextLanguage : "en";
    let locale;
    try {
      locale = await loadLocale(resolved);
    } catch (error) {
      console.warn(error);
      resolved = "en";
      locale = await loadLocale("en");
    }
    language = resolved;
    activeLocale = locale;
    if (persist) writeStorage(LANGUAGE_KEY, language);
    document.documentElement.lang = activeLocale.htmlLang || (language === "zh-CN" ? "zh-Hans" : (language === "zh-TW" ? "zh-Hant" : language));
    document.title = t("browserTitle");
    els.pageTitleText.textContent = t("title");
    els.brandName.textContent = t("brand");
    els.subtitle.textContent = t("subtitle");
    if (els.sourceStepTitle) els.sourceStepTitle.textContent = t("stepSourceTitle");
    if (els.sourceStepDescription) els.sourceStepDescription.textContent = t("stepSourceDescription");
    if (els.convertStepTitle) els.convertStepTitle.textContent = t("stepConvertTitle");
    if (els.convertStepDescription) els.convertStepDescription.textContent = t("stepConvertDescription");
    if (els.resultStepTitle) els.resultStepTitle.textContent = t("stepResultTitle");
    if (els.resultStepDescription) els.resultStepDescription.textContent = t("stepResultDescription");
    els.fullEditorLink.textContent = t("full");
    els.fullEditorLink.href = `../player/index.html?lang=${encodeURIComponent(language)}`;
    if (els.siteMapButton) { els.siteMapButton.setAttribute("aria-label", t("siteMap")); els.siteMapButton.title = t("siteMap"); }
    if (els.siteMapLabel) els.siteMapLabel.textContent = t("siteMap");
    if (els.siteMapSimpleLink) { els.siteMapSimpleLink.textContent = t("siteSimple"); els.siteMapSimpleLink.href = `../simple/index.html?lang=${encodeURIComponent(language)}`; }
    if (els.siteMapPlayerLink) { els.siteMapPlayerLink.textContent = t("sitePlayer"); els.siteMapPlayerLink.href = `../player/index.html?lang=${encodeURIComponent(language)}`; }
    if (els.siteMapRollscriptorLink) { els.siteMapRollscriptorLink.textContent = t("siteRollscriptor"); els.siteMapRollscriptorLink.href = `../rollscriptor/index.html?lang=${encodeURIComponent(language)}`; }
    if (els.siteMapVeloscriptorLink) { els.siteMapVeloscriptorLink.textContent = t("siteVeloscriptor"); els.siteMapVeloscriptorLink.href = `../veloscriptor/index.html?lang=${encodeURIComponent(language)}`; }
    els.discordLink.setAttribute("aria-label", t("discord"));
    els.discordLink.title = t("discord");
    els.settingsButton.setAttribute("aria-label", t("account"));
    els.settingsButton.title = t("account");
    els.settingsMenu.setAttribute("aria-label", t("account"));
    els.languageLabel.textContent = t("language");
    els.themeLabel.textContent = t("themeLabel");
    els.themeButtonText.textContent = t("theme");
    els.themeButton.title = t("theme");
    els.fileButton.textContent = t("choose");
    els.dropHint.textContent = t("drop");
    els.quantizeLabel.textContent = t("quantize");
    els.quantizeOptions.querySelector('[data-quantize="64"]').textContent = t("quantize64");
    els.quantizeOptions.querySelector('[data-quantize="32"]').textContent = t("quantize32");
    if (els.channelCountLabel) els.channelCountLabel.textContent = t("channelCount");
    els.restLabel.textContent = t("rest");
    els.restOptions.querySelector('[data-rest="keep"]').textContent = t("keep");
    for (const denom of [64, 32, 16, 8, 4]) {
      els.restOptions.querySelector(`[data-rest="${denom}"]`).textContent = t(`rest${denom}`);
    }
    els.allRestButton.textContent = t("all");
    if (els.volumeFixedLabel) els.volumeFixedLabel.textContent = t("volumeFixed");
    const keepVolumeButton = els.volumeFixedOptions?.querySelector('[data-volume-fixed="keep"]');
    if (keepVolumeButton) keepVolumeButton.textContent = t("volumeOriginal");
    const simplifyVolumeButton = els.volumeFixedOptions?.querySelector('[data-volume-fixed="simplify"]');
    if (simplifyVolumeButton) {
      simplifyVolumeButton.textContent = t("volumeSimplify");
      simplifyVolumeButton.title = t("volumeSimplifyTitle");
    }
    els.fadeInLabel.textContent = t("fadeInSeconds");
    els.fadeOutLabel.textContent = t("fadeOutSeconds");
    if (els.tutorialButton) els.tutorialButton.textContent = t("tutorialOpen");
    updateSimpleTutorialLocale();
    els.fullScoreTitle.textContent = t("fullScore");
    els.copyAllButton.textContent = t("copy");
    els.resultsTitle.textContent = t("split");
    els.playbackSlider.setAttribute("aria-label", t("seek"));
    els.languageSelect.value = language;
    updatePlayButton();
    if (resultPages.length) renderResults(resultPages);
    try {
      window.dispatchEvent(new CustomEvent("mobibard:simple-localechange", {
        detail: { language, strings: { ...(activeLocale?.strings || {}) } }
      }));
    } catch (_) {}
  }

  function setSettingsMenuOpen(open) {
    const next = Boolean(open);
    els.settingsMenu.hidden = !next;
    els.settingsButton.setAttribute("aria-expanded", next ? "true" : "false");
  }

  function toggleSettingsMenu() {
    setSettingsMenuOpen(els.settingsMenu.hidden);
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    writeStorage(THEME_KEY, next);
  }

  function isSupportedSourceFile(file) {
    return Boolean(file && window.MabiMusicFormats?.isSupported(file.name || "", file.type || ""));
  }

  // 오디오 파일은 공용 Wave2MIDI 모듈(plugins/ai/wave2midi)로 MIDI를 만든 뒤 일반 MIDI처럼 변환합니다.
  const AUDIO_AI_MAX_MINUTES = 30;
  function isAudioAiSourceFile(file) {
    return Boolean(file && window.MobibardWave2Midi?.isAudioFile?.(file));
  }

  function audioAiText(name, values = []) {
    const keys = {
      preparing: "audioAiPreparing", downloading: "audioAiDownloading", analyzing: "audioAiAnalyzing",
      err_unsupported: "audioAiErrUnsupported", err_decode: "audioAiErrDecode", err_too_long: "audioAiErrTooLong",
      err_runtime: "audioAiErrRuntime", err_model: "audioAiErrModel", err_memory: "audioAiErrMemory",
      no_notes: "audioAiNoNotes", failed: "audioAiFailed",
    };
    return t(keys[name] || name, values);
  }

  // 전사 중에 새 파일을 불러오면 진행 중인 전사를 멈춘다(작업자를 끝내서 계산도 멈춘다).
  let audioAiAbort = null;
  function cancelAudioAiTranscription() {
    if (!audioAiAbort) return;
    audioAiAbort.abort();
    audioAiAbort = null;
    window.MobibardWave2Midi?.hideProgressNotice?.();
  }

  async function transcribeAudioToMidiBytes(file, isCurrent) {
    const api = window.MobibardWave2Midi;
    if (!api?.isSupported?.()) throw Object.assign(new Error("unsupported"), { code: "unsupported" });
    cancelAudioAiTranscription();
    const controller = new AbortController();
    audioAiAbort = controller;
    api.showProgressNotice(`${file.name} · ${audioAiText("preparing")}`, null);
    try {
      const result = await api.transcribe(file, {
        signal: controller.signal,
        maxSeconds: AUDIO_AI_MAX_MINUTES * 60,
        fingerprint: true, // same-sounding notes get one instrument (see plugins/ai/wave2midi/README.md)
        onProgress: (event) => {
          if (!isCurrent() || controller.signal.aborted) return;
          api.showProgressNotice(`${file.name} · ${api.progressText(event, audioAiText)}`, api.progressFraction(event));
        },
      });
      if (!result.notes.length) throw Object.assign(new Error("no notes"), { code: "no-notes" });
      return { midiBytes: result.midi, result };
    } finally {
      if (audioAiAbort === controller) { audioAiAbort = null; api.hideProgressNotice(); }
    }
  }

  async function normalizeSourceToMidiBytes(file, sourceBytes, options = {}) {
    if (!window.MabiMusicFormats?.convertBytes) throw new Error(t("failed", ["Music format plugins are unavailable"]));
    const converted = await window.MabiMusicFormats.convertBytes(sourceBytes, file.name || "music", file.type || "", options);
    return converted.midiBytes;
  }

  async function selectFile(file) {
    const selectToken = ++fileSelectionSerial;
    cancelAudioAiTranscription();
    conversionSerial++;
    if (conversionTimer) clearTimeout(conversionTimer);
    conversionTimer = 0;
    selectedFile = null;
    selectedBytes = null;
    els.fileName.hidden = true;
    clearResults();

    const audioSource = !isSupportedSourceFile(file) && isAudioAiSourceFile(file);
    if (!isSupportedSourceFile(file) && !audioSource) {
      showToast(t("invalidFile"), "error");
      return;
    }
    if (audioSource) {
      try {
        const { midiBytes, result } = await transcribeAudioToMidiBytes(file, () => selectToken === fileSelectionSerial);
        if (selectToken !== fileSelectionSerial) return;
        selectedFile = file;
        selectedBytes = midiBytes instanceof Uint8Array ? midiBytes : new Uint8Array(midiBytes || []);
        els.fileName.textContent = `${file.name} · ${t("audioAiLabel")}`;
        els.fileName.hidden = false;
        showToast(t("audioAiDone", [`${result.model?.version || "-"} · ${result.provider === "webgpu" ? "GPU" : "CPU"}`, result.notes.length.toLocaleString()]), "success");
        requestConversion();
      } catch (error) {
        if (selectToken !== fileSelectionSerial) return;
        console.error("Audio to MIDI conversion failed", error);
        selectedFile = null;
        selectedBytes = null;
        els.fileName.hidden = true;
        clearResults();
        showToast(window.MobibardWave2Midi?.errorText?.(error, audioAiText, { maxMinutes: AUDIO_AI_MAX_MINUTES }) || t("failed", [shortError(error)]), "error");
      }
      return;
    }
    try {
      if (selectToken !== fileSelectionSerial) return;
      const buffer = await file.arrayBuffer();
      const sourceBytes = new Uint8Array(buffer);
      // 여기서 저장한 Editor 프로젝트(MML 원문 sourceMml이 있음)는 MIDI로 다시 정리하지 않고 그 MML로 연다.
      const projectMml = savedProjectSourceMml(sourceBytes, file.name);
      if (projectMml) {
        if (selectToken !== fileSelectionSerial) return;
        loadPastedMml(projectMml, file.name, { quiet: true });
        return;
      }
      const midiBytes = await normalizeSourceToMidiBytes(file, sourceBytes);
      if (selectToken !== fileSelectionSerial) return;
      selectedFile = file;
      selectedBytes = midiBytes instanceof Uint8Array ? midiBytes : new Uint8Array(midiBytes || []);
      els.fileName.textContent = file.name;
      els.fileName.hidden = false;
      requestConversion();
    } catch (error) {
      if (selectToken !== fileSelectionSerial) return;
      selectedFile = null;
      selectedBytes = null;
      els.fileName.hidden = true;
      clearResults();
      showToast(t("failed", [shortError(error)]), "error");
    }
  }

  function selectRestOption(value, refresh = true) {
    selectedRest = String(value || "keep");
    for (const button of els.restOptions.querySelectorAll("[data-rest]")) {
      const active = button.dataset.rest === selectedRest;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", active ? "true" : "false");
    }
    if (refresh) requestConversion();
  }

  function selectFixedVolumeOption(value, refresh = true) {
    const raw = String(value ?? "keep");
    // "간소화"는 볼륨 값을 바꾸지 않고(원본 유지) 변화가 1 이하인 곳만 합치는 항목이라 고정 볼륨과 함께 쓰지 않습니다.
    selectedVolumeSimplify = raw === "simplify";
    selectedFixedVolume = raw === "keep" || selectedVolumeSimplify ? null : Math.max(0, Math.min(15, Math.round(Number(raw) || 0)));
    els.volumeFixedOptions?.querySelectorAll("[data-volume-fixed]").forEach(button => {
      const key = button.dataset.volumeFixed;
      const active = key === "simplify" ? selectedVolumeSimplify : (!selectedVolumeSimplify && (key === "keep" ? null : Number(key)) === selectedFixedVolume);
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", active ? "true" : "false");
    });
    if (refresh) requestConversion();
  }

  function selectFadeOption(kind, value, refresh = true) {
    const seconds = [0, 1, 2, 4].includes(Number(value)) ? Number(value) : 0;
    const wrap = kind === "in" ? els.fadeInOptions : els.fadeOutOptions;
    if (kind === "in") selectedFadeIn = seconds;
    else selectedFadeOut = seconds;
    wrap?.querySelectorAll("[data-fade-in],[data-fade-out]").forEach(button => {
      const buttonValue = Number(button.dataset.fadeIn ?? button.dataset.fadeOut ?? 0);
      const active = buttonValue === seconds;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", active ? "true" : "false");
    });
    if (refresh) requestConversion();
  }

  function selectQuantizeOption(value, refresh = true) {
    selectedQuantize = Number(value) === 32 ? 32 : 64;
    for (const button of els.quantizeOptions.querySelectorAll("[data-quantize]")) {
      const active = Number(button.dataset.quantize) === selectedQuantize;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", active ? "true" : "false");
    }
    if (refresh) requestConversion();
  }

  function selectChannelCountOption(value, refresh = true) {
    selectedChannelCount = Math.max(1, Math.min(6, Math.round(Number(value) || 3)));
    els.channelCountOptions?.querySelectorAll("[data-channel-count]").forEach(button => {
      const active = Number(button.dataset.channelCount) === selectedChannelCount;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", active ? "true" : "false");
    });
    if (refresh) requestConversion();
  }

  // MML 채널 정리 엔진 옵션: 판단 기준은 균형(0.5), 악기는 모두 자동으로 고정합니다.
  function buildSimpleArrangeOptions() {
    return {
      channelCount: selectedChannelCount,
      mainCount: selectedChannelCount <= 2 ? selectedChannelCount : 3,
      quantizeDivision: selectedQuantize,
      trust: 0.5,
    };
  }

  function buildSimpleConvertOptions(groupIds) {
    const ids = [...groupIds];
    return {
      partCount: 3,
      quantizeDivision: selectedQuantize,
      ignoreSingle64thOverlap: true,
      roles: ["high", "auto", "low"],
      selectedInstrumentGroups: ids,
      exportChannels: [
        { role: "high", overlapMergeMode: "half", overlapMerge: true, selectedInstrumentGroups: ids },
        { role: "auto", overlapMergeMode: "all", overlapMerge: true, selectedInstrumentGroups: ids },
        { role: "low", overlapMergeMode: "half", overlapMerge: true, selectedInstrumentGroups: ids }
      ]
    };
  }

  function isDrumGroup(group) {
    return Boolean(group?.isBeat || group?.isPercussion || group?.isDrumNoteGroup || Number.isInteger(group?.drumMidi));
  }

  function applyTempoSimplification(mml) {
    const simplify = window.MabiOptimizer?.simplifyTemposMml;
    if (typeof simplify !== "function") return mml;
    return simplify(mml, {
      partCount: currentPartCount,
      maxBpmDeltaExclusive: 5,
      preserveExtrema: true
    }).mml;
  }

  function applyRestRemoval(mml) {
    if (selectedRest === "keep") return mml;
    if (!window.MabiOptimizer?.trimShortRestsMml) return mml;
    const options = selectedRest === "all"
      ? { partCount: currentPartCount, all: true }
      : { partCount: currentPartCount, denom: Number(selectedRest) };
    return window.MabiOptimizer.trimShortRestsMml(mml, options).mml;
  }

  // leadBeats: 원곡 첫 음(선택하지 않은 악기 포함)의 박 위치. 앞 무음은 그 위치까지만 걷는다.
  function alignGeneratedMmlStart(mml, leadBeats = null) {
    if (!window.MabiOptimizer?.addLeadingSilenceMml) {
      throw new Error("MML leading-silence optimizer is unavailable");
    }
    // Player와 동일하게 기존 공통 앞 공백을 제거한 뒤 T120 기준 2초(R1)로 다시 정렬한다.
    // 쉼표 제거를 먼저 실행해야 사용자가 선택한 제거 옵션이 최종 2초 공백을 지우지 않는다.
    return window.MabiOptimizer.addLeadingSilenceMml(mml, {
      partCount: currentPartCount,
      beats: GENERATED_MML_LEADING_SILENCE_SECONDS * 2,
      ...(Number.isFinite(leadBeats) ? { trimBeats: leadBeats } : {})
    }).mml;
  }

  function applyFixedVolume(mml) {
    const setVolumes = window.MabiOptimizer?.setVolumesMml;
    if (selectedFixedVolume == null || typeof setVolumes !== "function") return mml;
    return setVolumes(mml, {
      partCount: currentPartCount,
      partVolumes: Array.from({ length: currentPartCount }, () => selectedFixedVolume),
      preserveZeroMinOne: true
    }).mml;
  }

  function applyVolumeSimplification(mml) {
    const simplify = window.MabiOptimizer?.simplifyVolumesMml;
    if (!selectedVolumeSimplify || typeof simplify !== "function") return mml;
    return simplify(mml, { partCount: currentPartCount, maxDelta: 1 }).mml;
  }

  function applySimpleFade(mml) {
    const fade = window.MabiOptimizer?.applyFadeMml;
    if (typeof fade !== "function" || (selectedFadeIn <= 0 && selectedFadeOut <= 0)) return mml;
    return fade(mml, {
      partCount: currentPartCount,
      fadeInSeconds: selectedFadeIn,
      fadeOutSeconds: selectedFadeOut
    }).mml;
  }

  // 최종 복사용: 붙여넣은 MML의 V0(소리 없는) 음을 쉼표로 바꾼다.
  function withoutSilentNotes(mml) {
    try { return window.MabiOptimizer?.removeSilentNotesMml?.(mml, { partCount: currentPartCount }).mml ?? mml; } catch (_) { return mml; }
  }

  function splitForCopy(mml) {
    if (!window.MabiOptimizer?.splitMmlPages) {
      return [{ index: 1, mml, parts: splitMmlPartsFallback(mml) }];
    }
    const split = window.MabiOptimizer.splitMmlPages(mml, {
      partCount: currentPartCount,
      maxChars: MAX_SPLIT_CHARS,
      dropSilent: true,   // 최종 복사에는 소리가 없는 V0 음을 넣지 않는다
      // Player와 동일한 의미: 마지막 허용 위치에서 뒤로 탐색하되
      // 앞에서부터 50% 지점까지만 탐색한다.
      searchEndPercent: 50
    });
    return Array.isArray(split?.pages) && split.pages.length
      ? split.pages
      : [{ index: 1, mml, parts: splitMmlPartsFallback(mml) }];
  }

  function splitMmlPartsFallback(mml) {
    const match = /^\s*MML@([\s\S]*?);?\s*$/i.exec(String(mml || ""));
    if (!match) return [String(mml || ""), ...Array.from({ length: Math.max(0, currentPartCount - 1) }, () => "")];
    return match[1].split(",").slice(0, currentPartCount);
  }

  function trackScoreCopy(scope) {
    const event = { name: "score_copy", params: { page: "simple", copy_scope: String(scope || "all") } };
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

  function requestConversion() {
    if (!selectedBytes || !selectedFile) return;
    const token = ++conversionSerial;
    if (conversionTimer) clearTimeout(conversionTimer);
    conversionTimer = setTimeout(() => {
      conversionTimer = 0;
      refreshConversion(token);
    }, 0);
  }

  function refreshConversion(token) {
    if (token !== conversionSerial || !selectedBytes || !selectedFile) return;
    if (!window.MabiMidi?.analyzeMidi || !window.MabiMidi?.midiToMml) {
      clearResults();
      showToast(t("failed", ["MIDI converter is unavailable"]), "error");
      return;
    }

    try {
      const analysis = window.MabiMidi.analyzeMidi(selectedBytes, selectedFile.name);
      const nonDrumGroups = (analysis.instrumentGroups || []).filter(group => !isDrumGroup(group) && Number(group.noteCount || 0) > 0);
      if (!nonDrumGroups.length) throw new Error(t("noMelody"));

      // 기존 고음/자동/저음 배치(buildSimpleConvertOptions + midiToMml) 대신 MML 채널 정리 엔진을 씁니다.
      // 공용 코드(midiToMml)는 Player·Editor가 아직 쓰므로 그대로 둡니다.
      if (typeof window.MabiMidi.arrangeMidiToMml !== "function") throw new Error("MML arranger is unavailable");
      const arrangeOptions = buildSimpleArrangeOptions();
      // 곡 전체 시간의 1/30도 안 되게 음이 있는 악기 파트는 뺀다(Player와 같은 규칙, 남는 악기가 없으면 전부 넣음).
      const sparseIds = new Set((window.MabiMidi.sparseInstrumentGroupIds?.(selectedBytes) || []).map(String));
      if (sparseIds.size) {
        const keep = (analysis.instrumentGroups || []).map(group => String(group.id)).filter(id => !sparseIds.has(id));
        if (keep.length) arrangeOptions.selectedInstrumentGroups = keep;
      }
      currentPartCount = arrangeOptions.channelCount;
      const converted = window.MabiMidi.arrangeMidiToMml(selectedBytes, selectedFile.name, arrangeOptions);
      // 템포 정리는 원본 템포 흐름을 기준으로 먼저 적용한 뒤 나머지 후처리를 수행한다.
      const simplifiedMml = applyTempoSimplification(converted.mml);
      const cleanedMml = applyRestRemoval(simplifiedMml);
      const alignedMml = alignGeneratedMmlStart(cleanedMml, converted.leadBeats);
      const fixedVolumeMml = applyFixedVolume(alignedMml);
      const fadedMml = applySimpleFade(applyVolumeSimplification(fixedVolumeMml));
      if (token !== conversionSerial) return;

      currentMml = fadedMml;
      currentPartInstIds = Array.isArray(converted.instIds) ? converted.instIds.slice() : [];
      partPlaybackPresets = null;
      resultPages = splitForCopy(fadedMml);
      rebuildPlayback(fadedMml);
      renderResults(resultPages);
    } catch (error) {
      if (token !== conversionSerial) return;
      clearResults();
      showToast(t("failed", [shortError(error)]), "error");
    }
  }

  function clearResults() {
    currentMml = "";
    resultPages = [];
    els.copyButtons.innerHTML = "";
    els.results.hidden = true;
    els.resultsSummary.textContent = "";
    els.fullScoreDetail.textContent = "";
    resetPlayback();
  }

  function formatPartDetail(parts) {
    return parts.slice(0, currentPartCount).map((part, index) => t("detailPart", [index + 1, String(part || "").length])).join(" · ");
  }

  function renderResults(pages) {
    els.copyButtons.innerHTML = "";
    els.results.hidden = false;
    const showSplitResults = Array.isArray(pages) && pages.length > 1;
    els.splitResults.hidden = !showSplitResults;
    els.fullScoreTitle.textContent = t("fullScore");
    els.copyAllButton.textContent = t("copy");
    els.copyAllButton.classList.remove("copied");
    const fullParts = splitMmlPartsFallback(withoutSilentNotes(currentMml));
    while (fullParts.length < currentPartCount) fullParts.push("");
    els.fullScoreDetail.textContent = formatPartDetail(fullParts);
    els.resultsSummary.textContent = showSplitResults ? t("pages", [pages.length]) : "";
    if (!showSplitResults) return;

    for (const page of pages) {
      const parts = Array.isArray(page.parts) && page.parts.length
        ? page.parts.slice(0, currentPartCount)
        : splitMmlPartsFallback(page.mml);
      while (parts.length < currentPartCount) parts.push("");

      const row = document.createElement("div");
      row.className = "copy-item";
      const meta = document.createElement("div");
      meta.className = "copy-meta";
      const title = document.createElement("strong");
      title.className = "copy-title";
      title.textContent = t("score", [page.index || 1]);
      const detail = document.createElement("span");
      detail.className = "copy-detail";
      detail.textContent = formatPartDetail(parts);
      meta.append(title, detail);

      const button = document.createElement("button");
      button.type = "button";
      button.className = "copy-button";
      button.textContent = t("copy");
      button.addEventListener("click", () => void copyText(page.mml, button, "copy"));
      row.append(meta, button);
      els.copyButtons.appendChild(row);
    }
  }

  async function writeClipboard(text) {
    const value = String(text || "");
    if (!value) return false;
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    textarea.remove();
    if (!ok) throw new Error("copy failed");
    return true;
  }

  async function copyText(text, button, restoreKey) {
    try {
      const copied = await writeClipboard(text);
      if (!copied) return;
      trackScoreCopy(button === els.copyAllButton ? "all" : "split");
      button.textContent = t("copied");
      button.classList.add("copied");
      window.setTimeout(() => {
        button.textContent = t(restoreKey);
        button.classList.remove("copied");
      }, 1200);
    } catch (_) {
      showToast(t("copyFailed"), "error");
    }
  }

  function shortError(error) {
    const text = String(error?.message || error || "Unknown error");
    return text.length > 240 ? `${text.slice(0, 240)}...` : text;
  }

  let toastTimer = 0;
  let toastHideTimer = 0;

  function showToast(message, tone = "info", duration = 1800) {
    const toast = els.toast || $("simpleToast");
    if (!toast || !message) return;
    clearTimeout(toastTimer);
    window.clearTimeout(toastHideTimer);
    toast.textContent = String(message);
    toast.dataset.tone = tone;
    toast.hidden = false;
    // showModal() 팝업(top layer) 위에 보이도록 토스트를 매번 top layer 맨 위로 올린다.
    if (toast.showPopover) {
      toast.popover = "manual";
      if (toast.matches(":popover-open")) toast.hidePopover();
      toast.showPopover();
    }
    toast.classList.remove("is-visible");
    requestAnimationFrame(() => toast.classList.add("is-visible"));
    toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
      toastHideTimer = window.setTimeout(() => {
        toast.hidden = true;
        if (toast.matches("[popover]:popover-open")) toast.hidePopover();
      }, 180);
    }, duration);
  }

  // Default SoundFont is fetched on first playback (plugins/formats/soundbank/soundbank.js); tell the user.
  window.addEventListener("mobibard:default-soundbank", (event) => {
    const stateName = event.detail?.state;
    if (stateName === "downloading") showToast(t("soundDownloadStart"), "info", 20000);
    else if (stateName === "ready") showToast(t("soundDownloadReady"), "success", 2200);
    else if (stateName === "error") showToast(t("soundDownloadFailed"), "error", 4000);
  });

  function rebuildPlayback(mml) {
    stopPlayback(false);
    playbackOffset = 0;
    playbackSchedule = null;
    preparedPlaybackNotes = null;
    els.playbackControls.hidden = true;
    els.playButton.disabled = true;
    if (els.rewindButton) els.rewindButton.disabled = true;
    els.playbackSlider.disabled = true;
    els.playbackSlider.min = "0";
    els.playbackSlider.max = "0";
    els.playbackSlider.value = "0";

    if (!mml || !window.MabiMml?.parseMabinogiMml || !window.MabiMml?.buildSchedule) return;
    try {
      const parsed = window.MabiMml.parseMabinogiMml(mml, { maxParts: 6, padToParts: 6 });
      const schedule = window.MabiMml.buildSchedule(parsed);
      playbackSchedule = schedule;
      const duration = Math.max(0, Number(schedule.duration) || 0);
      els.playbackControls.hidden = false;
      els.playButton.disabled = !(schedule.notes || []).length || duration <= 0;
      if (els.rewindButton) els.rewindButton.disabled = duration <= 0;
      els.playbackSlider.disabled = duration <= 0;
      els.playbackSlider.max = String(duration);
      els.playbackSlider.value = "0";
      updatePlayButton();
    } catch (_) {
      playbackSchedule = null;
      els.playbackControls.hidden = true;
    }
  }

  function resetPlayback() {
    stopPlayback(false);
    playbackSchedule = null;
    preparedPlaybackNotes = null;
    playbackOffset = 0;
    els.playbackControls.hidden = true;
    els.playButton.disabled = true;
    if (els.rewindButton) els.rewindButton.disabled = true;
    els.playbackSlider.disabled = true;
    els.playbackSlider.max = "0";
    els.playbackSlider.value = "0";
    updatePlayButton();
  }

  // Safari/iOS: an "interrupted" context, or a resume() that never settles, is stuck; rebuild it.
  function discardStuckAudioContext() {
    try { audioCtx?.close?.(); } catch (_) {}
    audioCtx = null;
    masterGain = null;
  }

  async function ensureAudioContext(retry = true) {
    if (audioCtx?.state === "interrupted") discardStuckAudioContext();
    if (!audioCtx || audioCtx.state === "closed") {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error("Web Audio API is unavailable");
      try {
        if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback";
      } catch (_) {}
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.44;
      masterGain.connect(audioCtx.destination);
    }
    if (audioCtx.state !== "running") {
      // Outside a user gesture a suspended context is only waiting for autoplay permission: keep it.
      const inGesture = Boolean(navigator.userActivation?.isActive);
      await Promise.race([
        Promise.resolve(audioCtx.resume()).catch(() => {}),
        new Promise(resolve => setTimeout(resolve, 600)),
      ]);
      if (audioCtx.state !== "running" && retry && (audioCtx.state === "interrupted" || inGesture)) {
        discardStuckAudioContext();
        return ensureAudioContext(false);
      }
    }
    return audioCtx;
  }

  async function ensureFixedPlaybackPreset() {
    try { await window.MobibardSoundStack?.ready?.(); } catch (_) {}
    if (playbackSoundFont && fixedPlaybackPreset) return fixedPlaybackPreset;
    if (!playbackSoundFontPromise) {
      playbackSoundFontPromise = (async () => {
        const playbackApi = window.MobibardSimplePlayback;
        if (!playbackApi?.loadDefaultPreset) throw new Error(engineText("simple.err_playback_plugin"));
        const loaded = await playbackApi.loadDefaultPreset({
          bank: FIXED_PLAYBACK_BANK,
          program: FIXED_PLAYBACK_PROGRAM,
          clearBase64: true,
        });
        playbackSoundFont = loaded.soundBank;
        fixedPlaybackPreset = loaded.preset;
        return loaded.preset;
      })().catch(error => {
        playbackSoundFontPromise = null;
        throw error;
      });
    }
    return playbackSoundFontPromise;
  }

  function updatePlayButton() {
    const label = playbackPlaying ? t("stop") : t("play");
    els.playButton.classList.toggle("is-playing", playbackPlaying);
    els.playButton.setAttribute("aria-label", label);
    els.playButton.title = label;
  }

  function rewindPlayback() {
    stopPlayback(false);
    playbackOffset = 0;
    setPlaybackSlider(0);
  }

  function getCurrentPlaybackOffset() {
    if (!audioCtx || !playbackPlaying) return playbackOffset;
    if (audioCtx.currentTime <= playContextStart) return playOffsetStart;
    const duration = Math.max(0, Number(playbackSchedule?.duration) || 0);
    return Math.max(0, Math.min(duration, playOffsetStart + (audioCtx.currentTime - playContextStart)));
  }

  function setPlaybackSlider(value) {
    const duration = Math.max(0, Number(playbackSchedule?.duration) || 0);
    const clamped = Math.max(0, Math.min(duration, Number(value) || 0));
    els.playbackSlider.value = String(Math.round(clamped * 100) / 100);
  }

  function stopActiveSampleSources() {
    const sources = activeSampleSources.splice(0);
    const now = audioCtx?.currentTime || 0;
    for (const item of sources) {
      const gainParam = item?.gain?.gain;
      if (audioCtx && gainParam) {
        const fadeEnd = now + 0.012;
        try {
          if (typeof gainParam.cancelAndHoldAtTime === "function") gainParam.cancelAndHoldAtTime(now);
          else gainParam.cancelScheduledValues(now);
          gainParam.linearRampToValueAtTime(0.0001, fadeEnd);
        } catch (_) {}
        try { item?.source?.stop(fadeEnd + 0.004); } catch (_) {}
      } else {
        try { item?.source?.stop(); } catch (_) {}
      }
    }
    scheduledPlaybackIds.clear();
  }

  function stopPlayback(updateOffset = true) {
    if (schedulerTimer) clearInterval(schedulerTimer);
    schedulerTimer = 0;
    if (progressRaf) cancelAnimationFrame(progressRaf);
    progressRaf = 0;
    if (updateOffset && playbackPlaying) playbackOffset = getCurrentPlaybackOffset();
    stopActiveSampleSources();
    playbackPlaying = false;
    setPlaybackSlider(playbackOffset);
    updatePlayButton();
  }

  // 채널마다 편곡 엔진이 고른 모비바드 악기(id)를 기본 SoundFont의 프리셋으로 바꿔 재생한다.
  // 기본 SoundFont는 GM 번호가 아니라 MobiBard 전용 프리셋 0~13이므로 default-instrument-map.js 의 표를 쓴다.
  // 편곡 엔진 id 와 이름이 다른 두 악기만 바꿔 준다.
  const ARRANGER_TO_SOUNDFONT_ID = { folkGuitar: "guitar", catHarmonica: "vocal" };

  function presetForInstrument(instId) {
    const playbackApi = window.MobibardSimplePlayback;
    const targets = window.MobibardDefaultInstrumentMap?.targets || [];
    const id = ARRANGER_TO_SOUNDFONT_ID[instId] || instId;
    const target = targets.find(item => item.id === id) || targets.find(item => item.id === "piano");
    const preset = target && playbackApi?.findPreset
      ? playbackApi.findPreset(playbackSoundFont, target.preset, target.bank)
      : null;
    return preset || fixedPlaybackPreset;
  }

  // Shared SoundFont list: user fonts (top = highest priority) are asked first for this instrument.
  function stackBankPresetForInstrument(instId) {
    const stack = window.MobibardSoundStack;
    if (!stack?.banks?.length) return null;
    const targets = window.MobibardDefaultInstrumentMap?.targets || [];
    const id = ARRANGER_TO_SOUNDFONT_ID[instId] || instId;
    const target = targets.find(item => item.id === id) || targets.find(item => item.id === "piano");
    const picked = target ? stack.pick({ targetPreset: target.preset }) : null;
    return picked?.preset && picked?.soundBank ? { soundBank: picked.soundBank, preset: picked.preset } : null;
  }

  let soundStackChanges = 0;
  window.MobibardSoundStack?.onChange?.(() => {
    soundStackChanges += 1;
    if (soundStackChanges <= 1) return;
    // Fonts changed while playing: continue from the same spot with the new sound.
    const wasPlaying = playbackPlaying;
    try { stopPlayback(true); } catch (_) {}
    preparedPlaybackNotes = null;
    if (wasPlaying) void startPlayback();
  });

  function prepareFixedPlaybackNotes() {
    const playbackApi = window.MobibardSimplePlayback;
    if (!playbackSchedule || !playbackSoundFont || !fixedPlaybackPreset || !playbackApi?.prepareNotes) return [];
    const notes = playbackSchedule.notes || [];
    const prepared = [];
    for (let part = 0; part < 6; part += 1) {
      const partNotes = notes.filter(note => Number(note.part) === part);
      if (!partNotes.length) continue;
      const instId = currentPartInstIds[part] || "piano";
      const stacked = stackBankPresetForInstrument(instId);
      const preset = stacked ? stacked.preset : presetForInstrument(instId);
      prepared.push(...playbackApi.prepareNotes(audioCtx, stacked ? stacked.soundBank : playbackSoundFont, preset, partNotes));
    }
    prepared.sort((x, y) => x.start - y.start || x.part - y.part || x.midi - y.midi);
    for (let i = 0; i < prepared.length; i++) prepared[i].id = i;
    preparedPlaybackNotes = prepared;
    return prepared;
  }

  function schedulePlaybackWindow() {
    const playbackApi = window.MobibardSimplePlayback;
    if (!playbackPlaying || !audioCtx || !playbackSchedule || !preparedPlaybackNotes || !playbackApi?.schedulePreparedNotes) return;
    const nowOffset = getCurrentPlaybackOffset();
    const duration = Math.max(0, Number(playbackSchedule.duration) || 0);
    if (duration > 0 && nowOffset >= duration - 0.005) {
      finishPlayback();
      return;
    }
    const windowEnd = Math.min(duration, nowOffset + PLAY_LOOKAHEAD_SEC);
    playbackApi.schedulePreparedNotes(audioCtx, preparedPlaybackNotes, {
      baseTime: playContextStart,
      fromSec: playOffsetStart,
      windowStart: nowOffset,
      windowEnd,
      destination: masterGain,
      activeSources: activeSampleSources,
      scheduledIds: scheduledPlaybackIds,
      minLeadTime: 0.012
    });
  }

  function startProgressLoop() {
    if (progressRaf) cancelAnimationFrame(progressRaf);
    const tick = () => {
      if (!playbackPlaying) return;
      const duration = Math.max(0, Number(playbackSchedule?.duration) || 0);
      playbackOffset = getCurrentPlaybackOffset();
      if (!isSeeking) setPlaybackSlider(playbackOffset);
      if (duration > 0 && playbackOffset >= duration - 0.005) {
        finishPlayback();
        return;
      }
      progressRaf = requestAnimationFrame(tick);
    };
    progressRaf = requestAnimationFrame(tick);
  }

  async function startPlayback() {
    const duration = Math.max(0, Number(playbackSchedule?.duration) || 0);
    if (!playbackSchedule || !(playbackSchedule.notes || []).length || duration <= 0) return;
    try {
      if (playbackOffset >= duration - 0.005) playbackOffset = 0;
      await ensureAudioContext();
      await ensureFixedPlaybackPreset();
      stopPlayback(false);
      const prepared = prepareFixedPlaybackNotes();
      if (!prepared.length) throw new Error(engineText("simple.err_no_audible"));
      activeSampleSources = [];
      scheduledPlaybackIds = new Set();
      playOffsetStart = playbackOffset;
      playContextStart = audioCtx.currentTime + 0.04;
      playbackPlaying = true;
      updatePlayButton();
      schedulePlaybackWindow();
      schedulerTimer = setInterval(schedulePlaybackWindow, PLAY_SCHEDULER_MS);
      startProgressLoop();
    } catch (error) {
      stopPlayback(false);
      showToast(shortError(error), "error");
    }
  }

  function finishPlayback() {
    const duration = Math.max(0, Number(playbackSchedule?.duration) || 0);
    stopPlayback(false);
    playbackOffset = duration;
    setPlaybackSlider(duration);
  }

  function togglePlayback() {
    if (playbackPlaying) stopPlayback(true);
    else void startPlayback();
  }

  function updateSeekFromSlider() {
    const duration = Math.max(0, Number(playbackSchedule?.duration) || 0);
    playbackOffset = Math.max(0, Math.min(duration, Number(els.playbackSlider.value) || 0));
    setPlaybackSlider(playbackOffset);
  }

  function normalizePastedMml(value) {
    let text = String(value || "").trim();
    if (!text) throw new Error(t("pasteEmpty"));
    if (!/^MML\s*@/i.test(text)) {
      if (text.includes(",")) text = `MML@${text.replace(/;\s*$/, "")};`;
      else text = `MML@${text.replace(/;\s*$/, "")},,;`;
    }
    if (!/;\s*$/.test(text)) text += ";";
    if (window.MabiMml?.parseMabinogiMml) window.MabiMml.parseMabinogiMml(text, { maxParts: 6, padToParts: 6 });
    return text;
  }

  function savedProjectSourceMml(bytes, name) {
    const api = window.MabiEditorProject;
    if (!api?.isProjectName?.(name)) return null;
    try {
      return String(api.decode(bytes)?.sourceMml || "").trim() || null;
    } catch (_) {
      return null;
    }
  }

  function loadPastedMml(value, name = "", { quiet = false } = {}) {
    const normalized = normalizePastedMml(value);
    conversionSerial += 1;
    fileSelectionSerial += 1;
    if (conversionTimer) clearTimeout(conversionTimer);
    conversionTimer = 0;
    selectedFile = null;
    selectedBytes = null;
    currentMml = normalized;
    resultPages = splitForCopy(normalized);
    els.fileName.textContent = name || t("pastedName");
    els.fileName.hidden = false;
    rebuildPlayback(normalized);
    renderResults(resultPages);
    if (!quiet) showToast(t("pasteLoaded"), "success");
    return normalized;
  }

  const SIMPLE_TUTORIAL_STEPS = Object.freeze([
    { image: "01-source.webp", title: "tutorialStep1Title", body: "tutorialStep1Body", note: "tutorialStep1Note" },
    { image: "02-options.webp", title: "tutorialStep2Title", body: "tutorialStep2Body", note: "tutorialStep2Note" },
    { image: "03-preview.webp", title: "tutorialStep3Title", body: "tutorialStep3Body", note: "tutorialStep3Note" },
    { image: "04-copy.webp", title: "tutorialStep4Title", body: "tutorialStep4Body", note: "tutorialStep4Note" }
  ]);
  let simpleTutorialStep = 0;
  let simpleTutorialUi = null;

  function tutorialLanguageFolder() {
    return SUPPORTED_LANGUAGES.includes(language) ? language : "en";
  }

  function ensureSimpleTutorial() {
    if (simpleTutorialUi) return simpleTutorialUi;
    const dialog = document.createElement("dialog");
    dialog.className = "simple-tutorial-dialog";
    dialog.id = "simpleTutorialDialog";
    const card = document.createElement("div"); card.className = "simple-tutorial-card";
    const head = document.createElement("header"); head.className = "simple-tutorial-head";
    const headText = document.createElement("div");
    const title = document.createElement("h2");
    const progress = document.createElement("div"); progress.className = "simple-tutorial-progress";
    headText.append(title, progress);
    const close = document.createElement("button"); close.type="button"; close.className="simple-tutorial-close";
    head.append(headText, close);
    const content = document.createElement("div"); content.className="simple-tutorial-content";
    const visual = document.createElement("div"); visual.className="simple-tutorial-visual";
    const image = document.createElement("img"); image.className="simple-tutorial-image";
    const fallback = document.createElement("p"); fallback.className="simple-tutorial-image-fallback"; fallback.hidden=true;
    visual.append(image, fallback);
    const copy = document.createElement("div"); copy.className="simple-tutorial-copy";
    const stepTitle = document.createElement("h3"); stepTitle.className="simple-tutorial-step-title";
    const body = document.createElement("p"); body.className="simple-tutorial-body";
    const note = document.createElement("p"); note.className="simple-tutorial-note";
    copy.append(stepTitle, body, note); content.append(visual, copy);
    const footer = document.createElement("footer"); footer.className="simple-tutorial-footer";
    const dots = document.createElement("div"); dots.className="simple-tutorial-dots";
    const dotButtons = SIMPLE_TUTORIAL_STEPS.map((_, index) => { const b=document.createElement("button"); b.type="button"; b.className="simple-tutorial-dot"; b.addEventListener("click",()=>{simpleTutorialStep=index; renderSimpleTutorial();}); dots.append(b); return b; });
    const nav = document.createElement("div"); nav.className="simple-tutorial-nav";
    const prev = document.createElement("button"); prev.type="button"; prev.className="simple-tutorial-prev";
    const next = document.createElement("button"); next.type="button"; next.className="simple-tutorial-next";
    nav.append(prev,next); footer.append(dots,nav); card.append(head,content,footer); dialog.append(card); document.body.append(dialog);
    close.addEventListener("click",()=>dialog.close());
    prev.addEventListener("click",()=>{ if(simpleTutorialStep>0){simpleTutorialStep--;renderSimpleTutorial();} });
    next.addEventListener("click",()=>{ if(simpleTutorialStep>=SIMPLE_TUTORIAL_STEPS.length-1) dialog.close(); else {simpleTutorialStep++;renderSimpleTutorial();} });
    image.addEventListener("error",()=>{image.hidden=true;fallback.hidden=false;fallback.textContent=t("tutorialImageError");});
    dialog.addEventListener("click",event=>{ if(event.target===dialog) dialog.close(); });
    dialog.addEventListener("keydown",event=>{ if(event.key==="ArrowLeft"&&simpleTutorialStep>0){event.preventDefault();simpleTutorialStep--;renderSimpleTutorial();} if(event.key==="ArrowRight"&&simpleTutorialStep<SIMPLE_TUTORIAL_STEPS.length-1){event.preventDefault();simpleTutorialStep++;renderSimpleTutorial();} });
    simpleTutorialUi={dialog,title,progress,close,image,fallback,stepTitle,body,note,prev,next,dots:dotButtons};
    updateSimpleTutorialLocale();
    return simpleTutorialUi;
  }

  function renderSimpleTutorial() {
    const ui=ensureSimpleTutorial();
    const step=SIMPLE_TUTORIAL_STEPS[Math.max(0,Math.min(SIMPLE_TUTORIAL_STEPS.length-1,simpleTutorialStep))];
    ui.title.textContent=t("tutorialTitle");
    ui.progress.textContent=t("tutorialProgress",[simpleTutorialStep+1,SIMPLE_TUTORIAL_STEPS.length]);
    ui.close.textContent=t("tutorialClose"); ui.close.setAttribute("aria-label",t("tutorialClose"));
    ui.stepTitle.textContent=t(step.title); ui.body.textContent=t(step.body); ui.note.textContent=t(step.note);
    ui.prev.textContent=t("tutorialPrev"); ui.prev.disabled=simpleTutorialStep===0;
    ui.next.textContent=t(simpleTutorialStep===SIMPLE_TUTORIAL_STEPS.length-1?"tutorialFinish":"tutorialNext");
    ui.image.hidden=false; ui.fallback.hidden=true;
    ui.image.src=`assets/tutorial/${tutorialLanguageFolder()}/${step.image}?rev=20261222-tutorial-roll`;
    ui.image.alt=t("tutorialImageAlt",[t(step.title)]);
    ui.dots.forEach((button,index)=>{ const active=index===simpleTutorialStep; button.classList.toggle("active",active); button.setAttribute("aria-current",active?"step":"false"); button.setAttribute("aria-label",t("tutorialJump",[index+1])); });
  }

  function updateSimpleTutorialLocale() {
    if (els.tutorialButton) els.tutorialButton.textContent=t("tutorialOpen");
    if (simpleTutorialUi) renderSimpleTutorial();
  }

  function openSimpleTutorial() {
    simpleTutorialStep=0;
    const ui=ensureSimpleTutorial();
    renderSimpleTutorial();
    if (typeof ui.dialog.showModal === "function") ui.dialog.showModal(); else ui.dialog.setAttribute("open","");
  }

  function currentSuggestedName() {
    const base = String(selectedFile?.name || els.fileName?.textContent || "mobibard-simple")
      .replace(/\.[^.]+$/, "")
      .replace(/[\/:*?"<>|]+/g, "_")
      .trim() || "mobibard-simple";
    return `${base}.txt`;
  }

  function currentSuggestedAudioName() {
    return currentSuggestedName().replace(/\.[^.]+$/, ".ogg");
  }

  async function exportCurrentAudio() {
    const exporter = window.MobibardAudioExport;
    const playbackApi = window.MobibardSimplePlayback;
    if (!exporter?.renderAndDownloadOgg) throw new Error("OGG audio exporter is unavailable.");
    if (!currentMml) throw new Error(t("noMml"));

    let schedule = playbackSchedule;
    if (!schedule) {
      const parsed = window.MabiMml?.parseMabinogiMml?.(currentMml, { maxParts: 6, padToParts: 6 });
      schedule = parsed && window.MabiMml?.buildSchedule?.(parsed);
    }
    const duration = Math.max(0, Number(schedule?.duration) || 0);
    if (!schedule || !(schedule.notes || []).length || duration <= 0) throw new Error(t("noAudiblePlayback"));

    await ensureFixedPlaybackPreset();
    return exporter.renderAndDownloadOgg({
      fileName: currentSuggestedAudioName(),
      durationSec: duration,
      tailSec: 0.18,
      vbrQuality: 5,
      render: async (context) => {
        const prepared = playbackApi.prepareNotes(context, playbackSoundFont, fixedPlaybackPreset, schedule.notes || []);
        if (!prepared.length) throw new Error(t("noAudiblePlayback"));
        const master = context.createGain();
        master.gain.value = 0.44;
        master.connect(context.destination);
        const baseTime = 0.01;
        const scheduledIds = new Set();
        const activeSources = [];
        let startIndex = 0;
        const scheduleSongWindow = (fromSec, toSec) => {
          const result = playbackApi.schedulePreparedNotes(context, prepared, {
            baseTime,
            fromSec: 0,
            windowStart: Math.max(0, fromSec - baseTime),
            windowEnd: Number.isFinite(toSec) ? Math.min(duration + 0.001, toSec - baseTime) : duration + 0.001,
            destination: master,
            minLeadTime: 0.005,
            playbackSpeed: 1,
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
  }

  window.MobibardSimpleBridge = {
    selectFile,
    loadPastedMml,
    getCurrentMml: () => currentMml,
    // 모비시어터로 넘길 채널별 기본 사운드폰트 프리셋 번호(0~14)
    getPartPresets: () => Array.from({ length: 6 }, (_, part) => {
      const targets = window.MobibardDefaultInstrumentMap?.targets || [];
      const instId = currentPartInstIds[part] || "piano";
      const id = ARRANGER_TO_SOUNDFONT_ID[instId] || instId;
      const target = targets.find(item => item.id === id);
      return Number(target?.preset) || 0;
    }),
    getSuggestedName: currentSuggestedName,
    exportCurrentAudio,
    rewindPlayback,
    stopPlayback: () => stopPlayback(true),
    showToast,
    getLanguage: () => language,
    translate: (key, values = []) => t(key, values)
  };
  try { window.dispatchEvent(new Event("mobibard:simple-ready")); } catch (_) {}

  function finishSeek() {
    isSeeking = false;
    if (!seekWasPlaying) return;
    seekWasPlaying = false;
    void startPlayback();
  }

  els.fileButton.addEventListener("click", event => {
    event.stopPropagation();
    openFilePickerInput(els.fileInput);
  });
  els.dropZone.addEventListener("click", event => {
    if (event.target.closest("button")) return;
    openFilePickerInput(els.fileInput);
  });
  els.dropZone.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openFilePickerInput(els.fileInput);
  });
  els.fileInput.addEventListener("change", () => void selectFile(els.fileInput.files?.[0] || null));

  for (const eventName of ["dragenter", "dragover"]) {
    els.dropZone.addEventListener(eventName, event => {
      event.preventDefault();
      event.stopPropagation();
      if (window.MabiUtils?.isFolderOnlyDrag?.(event.dataTransfer)) {
        if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
        return;
      }
      els.dropZone.classList.add("dragover");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    els.dropZone.addEventListener(eventName, event => {
      event.preventDefault();
      event.stopPropagation();
      els.dropZone.classList.remove("dragover");
    });
  }
  els.dropZone.addEventListener("drop", event => {
    // 폴더는 지원하지 않으므로 무시하고, 선택된 파일이 없으면 기존 상태를 건드리지 않습니다.
    const file = (window.MabiUtils?.getDroppedFiles ? window.MabiUtils.getDroppedFiles(event.dataTransfer) : Array.from(event.dataTransfer?.files || []))[0];
    if (file) void selectFile(file);
  });

  els.quantizeOptions.addEventListener("click", event => {
    const button = event.target.closest("[data-quantize]");
    if (!button) return;
    selectQuantizeOption(button.dataset.quantize, true);
  });
  els.channelCountOptions?.addEventListener("click", event => {
    const button = event.target.closest("[data-channel-count]");
    if (!button) return;
    selectChannelCountOption(button.dataset.channelCount, true);
  });
  els.restOptions.addEventListener("click", event => {
    const button = event.target.closest("[data-rest]");
    if (!button) return;
    selectRestOption(button.dataset.rest, true);
  });
  els.volumeFixedOptions?.addEventListener("click", event => {
    const button = event.target.closest("[data-volume-fixed]");
    if (button) selectFixedVolumeOption(button.dataset.volumeFixed, true);
  });
  els.fadeInOptions?.addEventListener("click", event => {
    const button = event.target.closest("[data-fade-in]");
    if (button) selectFadeOption("in", button.dataset.fadeIn, true);
  });
  els.fadeOutOptions?.addEventListener("click", event => {
    const button = event.target.closest("[data-fade-out]");
    if (button) selectFadeOption("out", button.dataset.fadeOut, true);
  });
  els.tutorialButton?.addEventListener("click", event => { event.stopPropagation(); openSimpleTutorial(); });

  els.playButton.addEventListener("click", togglePlayback);
  els.rewindButton?.addEventListener("click", rewindPlayback);
  els.playbackSlider.addEventListener("pointerdown", () => {
    isSeeking = true;
    seekWasPlaying = playbackPlaying;
    if (playbackPlaying) stopPlayback(true);
  });
  els.playbackSlider.addEventListener("input", () => {
    if (playbackPlaying) {
      seekWasPlaying = true;
      stopPlayback(true);
    }
    updateSeekFromSlider();
  });
  els.playbackSlider.addEventListener("change", finishSeek);
  els.playbackSlider.addEventListener("pointerup", () => setTimeout(finishSeek, 0));

  els.copyAllButton.addEventListener("click", () => void copyText(withoutSilentNotes(currentMml), els.copyAllButton, "copy"));
  els.settingsButton.addEventListener("click", toggleSettingsMenu);
  els.languageSelect.addEventListener("change", () => void applyLanguage(els.languageSelect.value, true, "user"));
  els.themeButton.addEventListener("click", toggleTheme);
  document.addEventListener("pointerdown", event => {
    if (!els.settingsMenu.hidden && !els.settingsControl.contains(event.target)) setSettingsMenuOpen(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || els.settingsMenu.hidden) return;
    setSettingsMenuOpen(false);
    els.settingsButton.focus();
  });

  selectQuantizeOption(64, false);
  selectChannelCountOption(3, false);
  selectRestOption("32", false);
  selectFadeOption("in", 0, false);
  selectFadeOption("out", 0, false);
  // 스페이스: 팝업(대화상자·메뉴)이 열려 있지 않으면 포커스와 상관없이 재생/중단(Player와 같음).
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
    const button = document.getElementById("playButton");
    if (button && !button.disabled) button.click();
  }, true);

  void applyLanguage(language, false);
})();
