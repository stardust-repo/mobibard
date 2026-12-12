(() => {
  "use strict";

  const clamp = window.MabiUtils?.clamp;
  if (typeof clamp !== "function") throw new Error("utils.js must be loaded before this Editor script");

  function i18nText(key, values = []) {
    return window.MobibardI18n?.t?.(key, values) || String(key);
  }

  function normalizeSharedRange(value) {
    const source = Array.isArray(value) ? value : [0, 127];
    const rawLow = Number(source[0]);
    const rawHigh = Number(source[1]);
    const low = clamp(Math.round(Number.isFinite(rawLow) ? rawLow : 0), 0, 127);
    const high = clamp(Math.round(Number.isFinite(rawHigh) ? rawHigh : 127), low, 127);
    return { low, high };
  }

  function exactValue(value) { return typeof value === "string" && value ? value : Boolean(value); }
  function selectSharedPreset(soundBank, program = 0, bank = 0) {
    const safeBank = clamp(Math.round(Number(bank) || 0), 0, 16383);
    const shared = window.MabiSoundBank?.findPreset?.(soundBank, program, safeBank);
    if (shared) return shared;

    // A drum request must never fall back to the first melodic preset.
    if (safeBank === 128) return null;

    const presets = Array.isArray(soundBank?.presets) ? soundBank.presets : [];
    return presets[0] || null;
  }

  function resolvePresetRequest(soundBank, program = 0, bank = 0, midi = null, exactPreset = false) {
    const safeProgram = clamp(Math.round(Number(program) || 0), 0, 127);
    const safeBank = clamp(Math.round(Number(bank) || 0), 0, 16383);
    if (exactPreset || !(soundBank?.isEmbeddedDefault || soundBank?.isMobibardCompatible)) return { program: safeProgram, bank: safeBank };
    const mapper = window.MobibardDefaultInstrumentMap;
    if (!mapper?.resolveRequest) return { program: safeProgram, bank: safeBank };
    const target = mapper.resolveRequest({
      program: safeProgram,
      preset: safeProgram,
      bank: safeBank,
      midi: Number.isFinite(Number(midi)) ? Math.trunc(Number(midi)) : null,
      isDrum: safeBank === 128,
    });
    return {
      program: clamp(Math.round(Number(target?.preset) || 0), 0, 127),
      bank: 0,
    };
  }

  function findExactZone(soundFont, midi, velocity) {
    if (!soundFont || !Array.isArray(soundFont.zones)) return null;
    for (const zone of soundFont.zones) {
      if (
        midi >= zone.keyRange.low &&
        midi <= zone.keyRange.high &&
        velocity >= zone.velocityRange.low &&
        velocity <= zone.velocityRange.high
      ) {
        return zone;
      }
    }
    return null;
  }

  // 지수 램프로 만든 어택/디케이 곡선에서 time 시점의 게인을 계산합니다.
  // cancelAndHoldAtTime 은 진행 중인 램프가 없으면 값을 고정하지 못해(이전 이벤트부터 곧바로 줄어듦)
  // 길게 누른 음이 릴리즈 전에 조용해지므로, 값을 직접 계산해 고정합니다.
  function envelopeLevelAt(time, when, attack, decay, peak, sustain) {
    const floor = 0.0001;
    const top = Math.max(floor, peak);
    const low = Math.max(floor, Math.min(top, sustain));
    if (time <= when) return floor;
    if (time < when + attack) return floor * Math.pow(top / floor, (time - when) / Math.max(1e-6, attack));
    if (time < when + attack + decay) return top * Math.pow(low / top, (time - when - attack) / Math.max(1e-6, decay));
    return low;
  }

  function holdGainAndRelease(gainParam, releaseAt, releaseSeconds, level) {
    gainParam.cancelScheduledValues(releaseAt);
    gainParam.setValueAtTime(Math.max(0.0001, level), releaseAt);
    gainParam.exponentialRampToValueAtTime(0.0001, releaseAt + releaseSeconds);
  }

  function envSeconds(timecents, fallback) {
    const value = Number(timecents);
    return Number.isFinite(value) && timecents != null ? 2 ** (clamp(value, -12000, 8000) / 1200) : fallback;
  }

  function adaptSharedPreset(soundBank, preset) {
    if (!soundBank || !preset) {
      throw new Error(i18nText("soundbank.no_playable_preset"));
    }
    const zones = (Array.isArray(preset.regions) ? preset.regions : []).map((region, index) => {
      const sample = region?.sample;
      if (!sample || sample.invalid) return null;
      const channelLength = Array.isArray(sample.channelData) && sample.channelData[0]
        ? sample.channelData[0].length
        : 0;
      const frameLength = Math.max(
        1,
        Math.round(Number(sample.frameLength) || channelLength || ((Number(sample.end) || 0) - (Number(sample.start) || 0)) || 1),
      );
      const sampleRate = Math.max(8000, Number(sample.decodedSampleRate || sample.sampleRate) || 44100);
      const loopStart = clamp(Math.round(Number(sample.loopStartFrame) || 0), 0, frameLength);
      const loopEnd = clamp(Math.round(Number(sample.loopEndFrame) || 0), loopStart, frameLength);
      const sampleId = (soundBank?.stackId ? `${soundBank.stackId}|` : "") + String(sample.cacheKey || `shared:${preset.bank}:${preset.preset}:${sample.name || index}:${index}`);
      const attenuation = Math.max(0, Number(region.initialAttenuation) || 0);
      return {
        instrumentName: preset.name || `Preset ${preset.preset}`,
        sampleId,
        sampleName: sample.name || `Sample ${index + 1}`,
        sample,
        soundBank,
        start: 0,
        end: frameLength,
        loopStart,
        loopEnd,
        sampleRate,
        rootKey: clamp(Math.round(Number(region.overridingRootKey ?? sample.originalPitch ?? 60)), 0, 127),
        // createSf2Voice subtracts this value. Negating keeps the shared player sampler's
        // pitch-correction direction so editor/player/simple sound the same.
        pitchCorrection: -(Number(sample.pitchCorrection) || 0),
        coarseTune: Number(region.coarseTune) || 0,
        fineTune: Number(region.fineTune) || 0,
        scaleTuning: 100,
        keyRange: normalizeSharedRange(region.keyRange),
        velocityRange: normalizeSharedRange(region.velRange),
        pan: 0,
        gain: 10 ** (-attenuation / 200),
        // 사운드폰트의 볼륨 엔벨로프(타임센트)를 쓰고, 없으면 예전 고정값을 씁니다.
        attack: envSeconds(region.attackVolEnv, 0.006),
        decay: envSeconds(region.decayVolEnv, 1.2),
        sustainAttenuation: Number.isFinite(Number(region.sustainVolEnv)) ? clamp(Number(region.sustainVolEnv), 0, 1440) : 0,
        release: envSeconds(region.releaseVolEnv, 0.4),
        loop: ((Number(region.sampleModes) || 0) & 1) !== 0 && loopEnd - loopStart > 8,
        loopRegion: region,
      };
    }).filter(Boolean);

    if (!zones.length) {
      throw new Error(i18nText("soundbank.no_sample_region"));
    }

    return {
      soundBank,
      presetName: preset.name || `Preset ${preset.preset}`,
      bank: Number(preset.bank) || 0,
      preset: Number(preset.preset) || 0,
      zones,
    };
  }

  class MabinogiSf2Player {
    constructor(options = {}) {
      window.MobibardSoundStack?.onChange?.(() => { try { this.clearSoundBankCaches(); } catch (_) {} });
      this.presetNumber = options.presetNumber ?? 0;
      this.bankNumber = options.bankNumber ?? 0;
      this.onStatus = typeof options.onStatus === "function" ? options.onStatus : null;
      this.context = null;
      this.masterGain = null;
      this.compressor = null;
      this.soundBank = null;
      this.soundFont = null;
      this.soundFonts = new Map();
      this.preparePromise = null;
      this.bufferCache = new Map();
      this.zoneCache = new Map();
      this.zoneOutputCache = new Map();
      // Offline audio export reuses resolved SoundFont/render parameters for
      // repeated instrument/pitch/velocity-bucket combinations. This cache is
      // context-local because it also stores the resolved AudioBuffer/output node.
      this.offlineRenderTemplateCache = new Map();
      this.voices = new Set();
      this.volume = clamp(Number(options.volume ?? 1), 0, 1.5);
      const coarsePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      this.maxVoices = Math.max(24, Number(options.maxVoices) || (coarsePointer ? 56 : 96));
      // Offline export schedules the whole score before rendering starts. In that
      // mode real-time polyphony bookkeeping is unnecessary and becomes O(N^2).
      this.offlineRenderMode = Boolean(options.offlineRenderMode);
      this.mode = "loading";
    }

    emitStatus(label, mode = this.mode) {
      this.mode = mode;
      this.onStatus?.({ label, mode });
    }

    // Safari/iOS: an "interrupted" context (another app/tab or the system took the audio
    // session) often never resumes. Drop it so ensureContext() builds a fresh one.
    discardContext() {
      const old = this.context;
      if (!old) return false;
      try { old.close?.(); } catch {}
      this.context = null;
      this.masterGain = null;
      this.compressor = null;
      this.bufferCache.clear();
      this.zoneOutputCache.clear();
      this.offlineRenderTemplateCache.clear();
      this.voices.clear();
      return true;
    }

    resetClosedContext() {
      if (this.context?.state === "interrupted") return this.discardContext();
      if (!this.context || this.context.state !== "closed") return false;
      this.context = null;
      this.masterGain = null;
      this.compressor = null;
      this.bufferCache.clear();
      this.zoneOutputCache.clear();
      this.offlineRenderTemplateCache.clear();
      this.voices.clear();
      return true;
    }

    ensureContext() {
      this.resetClosedContext();
      if (this.context) {
        return this.context;
      }
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        throw new Error(i18nText("soundbank.web_audio_unsupported"));
      }
      // Safari 16.4+: declare this as media playback so the tab's audio session is (re)activated
      // as a playback session instead of an ambient one that other audio can silently take over.
      try {
        if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback";
      } catch {}
      this.context = new AudioContextClass({ latencyHint: "interactive" });
      this.masterGain = this.context.createGain();
      this.masterGain.gain.value = this.volume;
      this.compressor = this.context.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 16;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.2;
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.context.destination);
      return this.context;
    }

    unlockFromGesture() {
      const context = this.ensureContext();
      let resumePromise = Promise.resolve(context);
      if (context.state !== "running") {
        try {
          resumePromise = Promise.resolve(context.resume()).then(() => context);
        } catch (error) {
          resumePromise = Promise.reject(error);
        }
      }

      // Safari/iOS and some Chromium builds need an actual source node started
      // inside the user gesture before later async SoundBank work can make sound.
      try {
        const buffer = context.createBuffer(1, 1, Math.max(8000, Number(context.sampleRate) || 44100));
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(this.masterGain || context.destination);
        source.start(0);
        source.addEventListener?.("ended", () => { try { source.disconnect(); } catch {} }, { once: true });
      } catch {}
      return resumePromise;
    }

    async resume() {
      let context = this.ensureContext();
      if (context.state !== "running") {
        // resume() on a stuck Safari context can stay pending forever; give it a moment, then rebuild.
        // Only rebuild when the context is "interrupted" or resume() failed inside a user gesture —
        // outside a gesture a suspended context is just waiting for autoplay permission.
        const inGesture = Boolean(navigator.userActivation?.isActive);
        await Promise.race([
          Promise.resolve(context.resume()).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 600)),
        ]);
        if (context.state === "interrupted" || (inGesture && context.state === "suspended")) {
          this.discardContext();
          context = this.ensureContext();
          await context.resume();
        }
      }
      if (context.state !== "running") {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (context.state === "closed") context = this.ensureContext();
        if (context.state !== "running") await context.resume();
      }
      return context;
    }

    setVolume(value, when = null) {
      this.volume = clamp(Number(value) || 0, 0, 1.5);
      if (!this.masterGain || !this.context) {
        return this.volume;
      }
      const at = when == null ? this.context.currentTime : Math.max(this.context.currentTime, Number(when) || 0);
      const parameter = this.masterGain.gain;
      if (typeof parameter.cancelAndHoldAtTime === "function") {
        parameter.cancelAndHoldAtTime(at);
      } else {
        parameter.cancelScheduledValues(at);
        parameter.setValueAtTime(parameter.value, at);
      }
      parameter.linearRampToValueAtTime(this.volume, at + 0.018);
      return this.volume;
    }

    prepare() {
      if (this.soundFont || this.mode === "fallback") {
        return Promise.resolve(this.soundFont);
      }
      if (this.preparePromise) {
        return this.preparePromise;
      }

      this.preparePromise = (async () => {
        const soundBankApi = window.MabiSoundBank;
        if (!soundBankApi?.loadEmbeddedSoundBank) {
          this.emitStatus(i18nText("soundbank.basic_synth"), "fallback");
          return null;
        }

        try {
          this.emitStatus(i18nText("soundbank.shared_sf3_progress", [0]), "loading");
          this.soundBank = await soundBankApi.loadEmbeddedSoundBank({
            clearBase64: true,
            onProgress: (progress) => {
              const percent = Math.min(99, Math.round(progress * 100));
              this.emitStatus(i18nText("soundbank.shared_sf3_progress", [percent]), "loading");
            },
          });
          const preset = selectSharedPreset(this.soundBank, this.presetNumber, this.bankNumber);
          this.soundFont = adaptSharedPreset(this.soundBank, preset);
          this.soundFonts.set(`${this.soundFont.bank}:${this.soundFont.preset}`, this.soundFont);
          this.soundFonts.set(`${this.bankNumber}:${this.presetNumber}`, this.soundFont);
          this.emitStatus(`${this.soundBank.fileName || i18nText("soundbank.shared_sf3")} · ${this.soundFont.presetName}`, "ready");
          return this.soundFont;
        } catch (error) {
          console.error("SoundFont initialization failed", error);
          this.soundBank = null;
          this.soundFont = null;
          this.emitStatus(i18nText("soundbank.basic_synth"), "fallback");
          return null;
        }
      })();
      return this.preparePromise;
    }

    clearSoundBankCaches() {
      this.soundFonts.clear();
      this.bufferCache.clear();
      this.zoneCache.clear();
      this.zoneOutputCache.clear();
      this.offlineRenderTemplateCache.clear();
      this.preparePromise = null;
    }

    async useSoundBank(source, options = {}) {
      const shared = window.MabiSoundBank;
      if (!shared) throw new Error(i18nText("soundbank.plugin_unavailable"));
      let parsed = source;
      if (source && typeof source.arrayBuffer === "function") {
        if (typeof shared.parseSoundBankFile !== "function") throw new Error(i18nText("soundbank.file_parser_unavailable"));
        parsed = await shared.parseSoundBankFile(source, options);
      } else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
        if (typeof shared.parseSoundBank !== "function") throw new Error(i18nText("soundbank.parser_unavailable"));
        parsed = await shared.parseSoundBank(source, options);
      }
      if (!parsed || !Array.isArray(parsed.presets) || !parsed.presets.length) {
        throw new Error(i18nText("soundbank.no_playable_preset"));
      }
      this.stopAll();
      this.clearSoundBankCaches();
      this.soundBank = parsed;
      const preset = selectSharedPreset(this.soundBank, this.presetNumber, this.bankNumber);
      this.soundFont = adaptSharedPreset(this.soundBank, preset);
      this.soundFonts.set(`${this.soundFont.bank}:${this.soundFont.preset}`, this.soundFont);
      this.soundFonts.set(`${this.bankNumber}:${this.presetNumber}`, this.soundFont);
      this.preparePromise = Promise.resolve(this.soundFont);
      const label = String(options?.label || this.soundBank.fileName || "SoundBank");
      this.emitStatus(`${label} · ${this.soundFont.presetName}`, "ready");
      return this.soundFont;
    }

    async restoreDefaultSoundBank() {
      this.stopAll();
      this.clearSoundBankCaches();
      this.soundBank = null;
      this.soundFont = null;
      this.emitStatus(i18nText("soundbank.shared_sf3_preparing"), "loading");
      return this.prepare();
    }

    async ensureReady() {
      try { await window.MobibardSoundStack?.ready?.(); } catch (_) {}
      await this.resume();
      await this.prepare();
      return this;
    }

    // Shared SoundFont list: user fonts (top = highest priority) get the first chance for each instrument.
    getStackSoundFont(program, bank, midi, exactPreset) {
      const stack = window.MobibardSoundStack;
      if (!stack?.banks?.length) return null;
      const isDrum = bank === 128;
      // A font key string means "this exact preset of that font" (chosen from the instrument menu).
      // A font key string means "this exact preset of that font" (chosen from the instrument menu).
      // Plain exact presets (the fixed MobiBard list) go through stack.pick and follow the first font.
      if (typeof exactPreset === "string" && exactPreset) {
        if (exactPreset === "default") return null;
        const chosen = stack.bankForKey?.(exactPreset);
        const found = chosen && Array.isArray(chosen.presets)
          ? chosen.presets.find((p) => Number(p.bank) === bank && Number(p.preset) === program) : null;
        if (!found) return null;
        const chosenKey = `stack:${chosen.stackId}:${found.bank}:${found.preset}`;
        if (this.soundFonts.has(chosenKey)) return this.soundFonts.get(chosenKey);
        try {
          const parsed = adaptSharedPreset(chosen, found);
          parsed.stackId = chosen.stackId;
          this.soundFonts.set(chosenKey, parsed);
          return parsed;
        } catch { return null; }
      }
      const mobibardLayout = Boolean(this.soundBank?.isEmbeddedDefault || this.soundBank?.isMobibardCompatible);
      const req = exactPreset && mobibardLayout && !isDrum && bank === 0 && program <= 14
        ? { targetPreset: program }
        : { program, bankMsb: bank >> 7, bankLsb: bank & 127, isDrum, midi };
      if (exactPreset && !(req.targetPreset != null)) return null;
      const picked = stack.pick(req);
      if (!picked?.preset || !picked?.soundBank) return null;
      const key = `stack:${picked.soundBank.stackId}:${picked.preset.bank}:${picked.preset.preset}`;
      if (this.soundFonts.has(key)) return this.soundFonts.get(key);
      try {
        const parsed = adaptSharedPreset(picked.soundBank, picked.preset);
        parsed.stackId = picked.soundBank.stackId;
        this.soundFonts.set(key, parsed);
        return parsed;
      } catch { return null; }
    }

    getSoundFont(program = this.presetNumber, bank = this.bankNumber, midi = null, exactPreset = false) {
      if (!this.soundBank || !this.soundFont) return null;
      const safeProgram = clamp(Math.round(Number(program) || 0), 0, 127);
      const safeBank = clamp(Math.round(Number(bank) || 0), 0, 16383);
      const stacked = this.getStackSoundFont(safeProgram, safeBank, midi, exactPreset);
      if (stacked) return stacked;
      const resolved = resolvePresetRequest(this.soundBank, safeProgram, safeBank, midi, exactPreset);
      const key = `${resolved.bank}:${resolved.program}`;
      if (this.soundFonts.has(key)) return this.soundFonts.get(key);
      try {
        const preset = selectSharedPreset(this.soundBank, resolved.program, resolved.bank);
        const parsed = adaptSharedPreset(this.soundBank, preset);
        this.soundFonts.set(`${parsed.bank}:${parsed.preset}`, parsed);
        this.soundFonts.set(key, parsed);
        return parsed;
      } catch {
        // User SoundFonts keep the old rule: a missing percussion bank stays silent.
        if (!(this.soundBank?.isEmbeddedDefault || this.soundBank?.isMobibardCompatible) && safeBank === 128) return null;
        return this.soundFont;
      }
    }

    async prepareProgram(program = 0, bank = 0, options = null) {
      await this.ensureReady();
      const parsed = this.getSoundFont(program, bank, null, exactValue(options?.exactPreset));
      await new Promise((resolve) => setTimeout(resolve, 0));
      return parsed;
    }

    findZone(midi, velocity, program = this.presetNumber, bank = this.bankNumber, exactPreset = false) {
      const safeBank = clamp(Math.round(Number(bank) || 0), 0, 16383);
      const soundFont = this.getSoundFont(program, safeBank, midi, exactPreset);
      if (!soundFont) return null;
      const cacheKey = `${safeBank}:${soundFont.stackId || ""}:${soundFont.bank}:${soundFont.preset}:${Math.round(midi)}:${Math.floor(clamp(velocity, 0, 127) / 16)}`;
      if (this.zoneCache.has(cacheKey)) {
        return this.zoneCache.get(cacheKey);
      }

      let matched = findExactZone(soundFont, midi, velocity);

      if (safeBank === 128) {
        // Percussion keys are discrete instruments. Never transpose/borrow the nearest
        // key. If the selected drum kit lacks this key, use the same key from the
        // bundled Standard Drum Kit (Bank 128 / Program 0).
        if (!matched && Number(soundFont.preset) !== 0) {
          const standardKit = this.getSoundFont(0, 128);
          matched = findExactZone(standardKit, midi, velocity);
        }
        this.zoneCache.set(cacheKey, matched);
        return matched;
      }

      // Melodic presets keep the existing nearest-zone fallback.
      if (!matched) {
        let bestDistance = Infinity;
        for (const zone of soundFont.zones) {
          const center = (zone.keyRange.low + zone.keyRange.high) / 2;
          const distance = Math.abs(midi - center);
          if (distance < bestDistance) {
            bestDistance = distance;
            matched = zone;
          }
        }
      }
      this.zoneCache.set(cacheKey, matched);
      return matched;
    }

    async preloadPitches(notesOrPitches = []) {
      if (!this.soundFont || !Array.isArray(notesOrPitches) || !notesOrPitches.length) {
        return 0;
      }
      const zones = new Map();
      for (const item of notesOrPitches) {
        const pitch = typeof item === "number" ? item : Number(item?.pitch);
        const velocity = typeof item === "number" ? 100 : clamp(Number(item?.velocity) || 100, 1, 127);
        const program = typeof item === "number" ? this.presetNumber : clamp(Number(item?.instrumentProgram) || 0, 0, 127);
        const bank = typeof item === "number" ? this.bankNumber : clamp(Number(item?.instrumentBank) || 0, 0, 16383);
        const exactPreset = typeof item === "number" ? false : exactValue(item?.instrumentExactPreset);
        if (!Number.isFinite(pitch)) continue;
        const soundFont = this.getSoundFont(program, bank, pitch, exactPreset);
        const zone = this.findZone(pitch, velocity, program, bank, exactPreset);
        if (zone) zones.set(`${soundFont?.bank || 0}:${soundFont?.preset || program}:${zone.sampleId}`, zone);
      }
      const pending = [...zones.values()].filter((zone) => !this.bufferCache.has(zone.sampleId));
      for (let index = 0; index < pending.length; index += 1) {
        this.getSampleBuffer(pending[index]);
        if ((index + 1) % 2 === 0 && index + 1 < pending.length) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      return pending.length;
    }

    getZoneOutput(zone, customOutput = null) {
      if (!this.masterGain) this.ensureContext();
      if (customOutput) {
        // 공간 사운드: 채널 버스로 직접 보낸다(존 팬은 그대로 유지).
        if (Math.abs(zone.pan) <= 0.01 || typeof this.context.createStereoPanner !== "function") return customOutput;
        if (!this.customZoneOutputs) this.customZoneOutputs = new WeakMap();
        let map = this.customZoneOutputs.get(customOutput);
        if (!map) { map = new Map(); this.customZoneOutputs.set(customOutput, map); }
        const customKey = `${zone.sampleId}:${Math.round(zone.pan * 1000)}`;
        let panner = map.get(customKey);
        if (!panner) {
          panner = this.context.createStereoPanner();
          panner.pan.value = zone.pan;
          panner.connect(customOutput);
          map.set(customKey, panner);
        }
        return panner;
      }
      if (Math.abs(zone.pan) <= 0.01 || typeof this.context.createStereoPanner !== "function") {
        return this.masterGain;
      }
      const key = `${zone.sampleId}:${Math.round(zone.pan * 1000)}`;
      let output = this.zoneOutputCache.get(key);
      if (!output) {
        output = this.context.createStereoPanner();
        output.pan.value = zone.pan;
        output.connect(this.masterGain);
        this.zoneOutputCache.set(key, output);
      }
      return output;
    }

    enforceVoiceLimit(atTime = null) {
      const context = this.ensureContext();
      const checkAt = atTime == null ? context.currentTime : Math.max(context.currentTime, Number(atTime) || 0);
      const epsilon = 0.001;
      // Voices scheduled for the future must not consume the polyphony budget yet.
      // Count only voices that are actually alive at the instant the new note starts.
      // releaseEndAt includes the short release tail so dense chords are still bounded.
      const candidates = [...this.voices]
        .filter((voice) => {
          if (!voice || voice.ended) return false;
          const startedAt = Number.isFinite(Number(voice.startedAt)) ? Number(voice.startedAt) : -Infinity;
          const releaseEndAt = Number.isFinite(Number(voice.releaseEndAt)) ? Number(voice.releaseEndAt) : Infinity;
          return startedAt <= checkAt + epsilon && releaseEndAt > checkAt + epsilon;
        })
        .sort((left, right) => (left.startedAt || 0) - (right.startedAt || 0));
      if (candidates.length < this.maxVoices) {
        return;
      }
      const removeCount = Math.max(1, candidates.length - this.maxVoices + 1);
      for (let index = 0; index < removeCount; index += 1) {
        candidates[index]?.release(checkAt, 0.025);
      }
    }

    getSampleBuffer(zone) {
      const cached = this.bufferCache.get(zone.sampleId);
      if (cached) {
        return cached;
      }
      const context = this.ensureContext();
      const soundBank = zone.soundBank || this.soundBank;
      if (!soundBank?.getBufferForSample || !zone.sample) {
        throw new Error(i18nText("soundbank.sample_buffer_unavailable"));
      }
      const buffer = soundBank.getBufferForSample(context, zone.sample);
      this.bufferCache.set(zone.sampleId, buffer);
      return buffer;
    }

    getOfflineRenderTemplate(midi, velocity, program = this.presetNumber, bank = this.bankNumber, exactPreset = false) {
      const safeMidi = clamp(Math.round(Number(midi) || 60), 0, 127);
      const safeVelocity = clamp(Number(velocity) || 0, 0, 127);
      const safeProgram = clamp(Math.round(Number(program) || 0), 0, 127);
      const safeBank = clamp(Math.round(Number(bank) || 0), 0, 16383);
      const velocityBucket = Math.floor(safeVelocity / 16);
      const cacheKey = `${safeBank}:${safeProgram}:${typeof exactPreset === "string" ? exactPreset : (exactPreset ? 1 : 0)}:${safeMidi}:${velocityBucket}`;
      if (this.offlineRenderTemplateCache.has(cacheKey)) {
        return this.offlineRenderTemplateCache.get(cacheKey);
      }

      const zone = this.findZone(safeMidi, safeVelocity, safeProgram, safeBank, exactPreset);
      if (!zone) {
        const missing = Object.freeze({ kind: safeBank === 128 ? "silent" : "fallback" });
        this.offlineRenderTemplateCache.set(cacheKey, missing);
        return missing;
      }

      const buffer = this.getSampleBuffer(zone);
      const outputNode = this.getZoneOutput(zone);
      const centsFromRoot = (safeMidi - zone.rootKey) * zone.scaleTuning - zone.pitchCorrection + zone.coarseTune * 100 + zone.fineTune;
      let loopStart = null;
      let loopEnd = null;
      if (zone.loop) {
        const resolvedLoop = window.MabiSoundBank?.resolveLoopFrames?.(zone.sample, zone.loopRegion, buffer);
        if (resolvedLoop && resolvedLoop.endFrame > resolvedLoop.startFrame + 1) {
          const loopRate = Math.max(8000, Number(buffer.sampleRate || zone.sampleRate) || 44100);
          loopStart = resolvedLoop.startFrame / loopRate;
          loopEnd = Math.max(loopStart + 0.001, resolvedLoop.endFrame / loopRate);
        }
      }

      const template = Object.freeze({
        kind: "sf2",
        buffer,
        outputNode,
        playbackRate: 2 ** (centsFromRoot / 1200),
        loopStart,
        loopEnd,
        zoneGain: zone.gain,
        sustainRatio: 10 ** (-zone.sustainAttenuation / 200),
        attack: clamp(zone.attack, 0.001, 20),
        decay: clamp(zone.decay, 0.001, 20),
        release: clamp(zone.release, 0.004, 20),
      });
      this.offlineRenderTemplateCache.set(cacheKey, template);
      return template;
    }

    createOfflineSf2Voice(midi, velocity, when, duration, program = this.presetNumber, bank = this.bankNumber, gainScale = 1, exactPreset = false, mmlVolume = null) {
      const context = this.ensureContext();
      const safeGainScale = Number.isFinite(Number(gainScale))
        ? clamp(Number(gainScale), 0, 1.5)
        : 1;
      const template = this.getOfflineRenderTemplate(midi, velocity, program, bank, exactPreset);
      if (!template || template.kind === "silent") return null;
      if (template.kind === "fallback") {
        return this.createOfflineFallbackVoice(midi, velocity, when, duration, safeGainScale, mmlVolume);
      }

      const source = context.createBufferSource();
      const gain = context.createGain();
      const hasMmlVolume = Number.isFinite(Number(mmlVolume));
      const mmlVolumeLevel = hasMmlVolume ? clamp(Number(mmlVolume), 0, 15) : null;
      const peakBase = hasMmlVolume
        ? Math.pow(mmlVolumeLevel / 15, 1.6) * template.zoneGain * safeGainScale
        : Math.pow(velocity / 127, 1.5) * template.zoneGain * 0.9 * safeGainScale;
      const peak = clamp(peakBase, 0.0001, 1.2);
      const sustain = peak * template.sustainRatio;

      source.buffer = template.buffer;
      source.playbackRate.value = template.playbackRate;
      if (template.loopStart != null && template.loopEnd != null) {
        source.loop = true;
        source.loopStart = template.loopStart;
        source.loopEnd = template.loopEnd;
      }

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(peak, when + template.attack);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, sustain), when + template.attack + template.decay);
      source.connect(gain);
      gain.connect(template.outputNode);
      source.start(when);

      if (Number.isFinite(duration) && duration > 0) {
        const releaseAt = Math.max(context.currentTime, when + duration);
        const releaseSeconds = template.release;
        holdGainAndRelease(gain.gain, releaseAt, releaseSeconds, envelopeLevelAt(releaseAt, when, template.attack, template.decay, peak, sustain));
        try { source.stop(releaseAt + releaseSeconds + 0.03); } catch {}
      }
      // Detach finished voices so the offline graph stays small during long renders.
      source.onended = () => {
        try { source.disconnect(); } catch {}
        try { gain.disconnect(); } catch {}
      };

      // Offline export never needs release/cancel bookkeeping after scheduling, so
      // avoid allocating one voice object and two closures per note.
      return source;
    }

    createOfflineFallbackVoice(midi, velocity, when, duration, gainScale = 1, mmlVolume = null) {
      const context = this.ensureContext();
      const safeGainScale = Number.isFinite(Number(gainScale))
        ? clamp(Number(gainScale), 0, 1.5)
        : 1;
      const gain = context.createGain();
      const filter = context.createBiquadFilter();
      const oscillatorA = context.createOscillator();
      const oscillatorB = context.createOscillator();
      const frequency = 440 * 2 ** ((midi - 69) / 12);
      const hasMmlVolume = Number.isFinite(Number(mmlVolume));
      const mmlVolumeLevel = hasMmlVolume ? clamp(Number(mmlVolume), 0, 15) : null;
      const peakBase = hasMmlVolume
        ? Math.pow(mmlVolumeLevel / 15, 1.6) * 0.24 * safeGainScale
        : Math.pow(velocity / 127, 1.4) * 0.24 * safeGainScale;
      const peak = clamp(peakBase, 0.0001, 0.3);
      const releaseSeconds = 0.32;

      oscillatorA.type = "triangle";
      oscillatorA.frequency.value = frequency;
      oscillatorB.type = "sine";
      oscillatorB.frequency.value = frequency * 2;
      oscillatorB.detune.value = 2;
      filter.type = "lowpass";
      filter.frequency.value = Math.min(9000, 1800 + frequency * 5);
      filter.Q.value = 0.7;

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(peak, when + 0.008);
      gain.gain.exponentialRampToValueAtTime(peak * 0.32, when + 0.7);
      oscillatorA.connect(filter);
      oscillatorB.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      oscillatorA.start(when);
      oscillatorB.start(when);

      if (Number.isFinite(duration) && duration > 0) {
        const releaseAt = Math.max(context.currentTime, when + duration);
        holdGainAndRelease(gain.gain, releaseAt, releaseSeconds, envelopeLevelAt(releaseAt, when, 0.008, 0.692, peak, peak * 0.32));
        try { oscillatorA.stop(releaseAt + releaseSeconds + 0.03); } catch {}
        try { oscillatorB.stop(releaseAt + releaseSeconds + 0.03); } catch {}
      }
      return oscillatorA;
    }

    createSf2Voice(midi, velocity, when, duration, program = this.presetNumber, bank = this.bankNumber, gainScale = 1, exactPreset = false, mmlVolume = null, customOutput = null) {
      const context = this.ensureContext();
      const safeGainScale = Number.isFinite(Number(gainScale))
        ? clamp(Number(gainScale), 0, 1.5)
        : 1;
      if (this.offlineRenderMode) {
        return this.createOfflineSf2Voice(midi, velocity, when, duration, program, bank, safeGainScale, exactPreset, mmlVolume);
      }
      const zone = this.findZone(midi, velocity, program, bank, exactPreset);
      if (!zone) {
        // A missing drum key should stay silent rather than become a pitched synth.
        if (clamp(Math.round(Number(bank) || 0), 0, 16383) === 128) return null;
        return this.createFallbackVoice(midi, velocity, when, duration, safeGainScale, mmlVolume, customOutput);
      }

      if (!this.offlineRenderMode) this.enforceVoiceLimit(when);
      const source = context.createBufferSource();
      const gain = context.createGain();
      const outputNode = this.getZoneOutput(zone, customOutput);
      const buffer = this.getSampleBuffer(zone);
      const centsFromRoot = (midi - zone.rootKey) * zone.scaleTuning - zone.pitchCorrection + zone.coarseTune * 100 + zone.fineTune;
      const hasMmlVolume = Number.isFinite(Number(mmlVolume));
      const mmlVolumeLevel = hasMmlVolume ? clamp(Number(mmlVolume), 0, 15) : null;
      const peakBase = hasMmlVolume
        ? Math.pow(mmlVolumeLevel / 15, 1.6) * zone.gain * safeGainScale
        : Math.pow(velocity / 127, 1.5) * zone.gain * 0.9 * safeGainScale;
      const peak = clamp(peakBase, 0.0001, 1.2);
      const sustain = peak * 10 ** (-zone.sustainAttenuation / 200);
      const attack = clamp(zone.attack, 0.001, 20);
      const decay = clamp(zone.decay, 0.001, 20);
      const release = clamp(zone.release, 0.004, 20);

      source.buffer = buffer;
      source.playbackRate.value = 2 ** (centsFromRoot / 1200);
      if (zone.loop) {
        const resolvedLoop = window.MabiSoundBank?.resolveLoopFrames?.(zone.sample, zone.loopRegion, buffer);
        if (resolvedLoop && resolvedLoop.endFrame > resolvedLoop.startFrame + 1) {
          source.loop = true;
          const loopRate = Math.max(8000, Number(buffer.sampleRate || zone.sampleRate) || 44100);
          source.loopStart = resolvedLoop.startFrame / loopRate;
          source.loopEnd = Math.max(source.loopStart + 0.001, resolvedLoop.endFrame / loopRate);
        }
      }

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(peak, when + attack);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, sustain), when + attack + decay);
      source.connect(gain);
      gain.connect(outputNode);

      const voice = {
        source,
        gain,
        ended: false,
        releaseAt: Infinity,
        releaseEndAt: Infinity,
        startedAt: when,
        release: (time = context.currentTime, releaseOverride = release) => {
          if (voice.ended) {
            return;
          }
          const releaseAt = Math.max(context.currentTime, time);
          if (releaseAt >= voice.releaseAt) {
            return;
          }
          voice.releaseAt = releaseAt;
          const releaseSeconds = clamp(releaseOverride, 0.004, 20);
          voice.releaseEndAt = releaseAt + releaseSeconds + 0.03;
          holdGainAndRelease(gain.gain, releaseAt, releaseSeconds, envelopeLevelAt(releaseAt, when, attack, decay, peak, sustain));
          try {
            source.stop(releaseAt + releaseSeconds + 0.03);
          } catch {
            // The source may already be stopped.
          }
        },
        // 슬러: 새로 울리지 않고 같은 소리에서 음높이만 바꾸고, 소리 끝(릴리즈)을 뒤 음의 끝으로 미룬다.
        slurTo: (newMidi, at, newReleaseAt) => {
          if (window.MabiUtils?.mabinogiSoundMidi) newMidi = window.MabiUtils.mabinogiSoundMidi(newMidi, voice.soundMin);
          if (voice.ended) return false;
          const nowTime = context.currentTime;
          if (voice.releaseAt <= nowTime + 0.001) return false;
          try {
            const stepAt = Math.max(at, nowTime);
            const rate = source.playbackRate;
            rate.setValueAtTime(2 ** ((centsFromRoot + (newMidi - midi) * zone.scaleTuning) / 1200), stepAt);
            if (Number.isFinite(newReleaseAt) && newReleaseAt > voice.releaseAt) {
              gain.gain.cancelScheduledValues(voice.releaseAt);
              voice.releaseAt = Infinity;
              voice.releaseEndAt = Infinity;
              voice.release(newReleaseAt);
            }
            return true;
          } catch {
            return false;
          }
        },
        cancel: (time = context.currentTime) => {
          if (voice.ended) return;
          const stopAt = Math.max(context.currentTime, time);
          const fadeEnd = stopAt + 0.012;
          voice.releaseAt = Math.min(voice.releaseAt, stopAt);
          voice.releaseEndAt = Math.min(voice.releaseEndAt, fadeEnd + 0.004);
          try {
            // 곧바로 멈추는 용도라 지금 게인 값을 읽어 고정한 뒤 짧게 줄입니다.
            const currentLevel = Math.max(0.0001, gain.gain.value || peak);
            gain.gain.cancelScheduledValues(stopAt);
            gain.gain.setValueAtTime(currentLevel, stopAt);
            gain.gain.linearRampToValueAtTime(0.0001, fadeEnd);
          } catch {}
          try { source.stop(fadeEnd + 0.004); } catch {}
        },
      };

      if (!this.offlineRenderMode) {
        source.addEventListener("ended", () => {
          voice.ended = true;
          this.voices.delete(voice);
          try { source.disconnect(); } catch {}
          try { gain.disconnect(); } catch {}
        }, { once: true });
      }
      source.start(when);
      if (!this.offlineRenderMode) this.voices.add(voice);
      if (Number.isFinite(duration) && duration > 0) {
        voice.release(when + duration);
      }
      return voice;
    }

    createFallbackVoice(midi, velocity, when, duration, gainScale = 1, mmlVolume = null, customOutput = null) {
      const context = this.ensureContext();
      const safeGainScale = Number.isFinite(Number(gainScale))
        ? clamp(Number(gainScale), 0, 1.5)
        : 1;
      if (this.offlineRenderMode) {
        return this.createOfflineFallbackVoice(midi, velocity, when, duration, safeGainScale, mmlVolume);
      }
      this.enforceVoiceLimit(when);
      const gain = context.createGain();
      const filter = context.createBiquadFilter();
      const oscillatorA = context.createOscillator();
      const oscillatorB = context.createOscillator();
      const frequency = 440 * 2 ** ((midi - 69) / 12);
      const hasMmlVolume = Number.isFinite(Number(mmlVolume));
      const mmlVolumeLevel = hasMmlVolume ? clamp(Number(mmlVolume), 0, 15) : null;
      const peakBase = hasMmlVolume
        ? Math.pow(mmlVolumeLevel / 15, 1.6) * 0.24 * safeGainScale
        : Math.pow(velocity / 127, 1.4) * 0.24 * safeGainScale;
      const peak = clamp(peakBase, 0.0001, 0.3);
      const release = 0.32;

      oscillatorA.type = "triangle";
      oscillatorA.frequency.value = frequency;
      oscillatorB.type = "sine";
      oscillatorB.frequency.value = frequency * 2;
      oscillatorB.detune.value = 2;
      filter.type = "lowpass";
      filter.frequency.value = Math.min(9000, 1800 + frequency * 5);
      filter.Q.value = 0.7;

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(peak, when + 0.008);
      gain.gain.exponentialRampToValueAtTime(peak * 0.32, when + 0.7);
      oscillatorA.connect(filter);
      oscillatorB.connect(filter);
      filter.connect(gain);
      gain.connect(customOutput || this.masterGain);

      const voice = {
        gain,
        source: oscillatorA,
        sourceB: oscillatorB,
        ended: false,
        releaseAt: Infinity,
        releaseEndAt: Infinity,
        startedAt: when,
        release: (time = context.currentTime, releaseOverride = release) => {
          if (voice.ended) {
            return;
          }
          const releaseAt = Math.max(context.currentTime, time);
          if (releaseAt >= voice.releaseAt) {
            return;
          }
          voice.releaseAt = releaseAt;
          const releaseSeconds = clamp(releaseOverride, 0.025, 1.5);
          voice.releaseEndAt = releaseAt + releaseSeconds + 0.03;
          holdGainAndRelease(gain.gain, releaseAt, releaseSeconds, envelopeLevelAt(releaseAt, when, 0.008, 0.692, peak, peak * 0.32));
          try { oscillatorA.stop(releaseAt + releaseSeconds + 0.03); } catch {}
          try { oscillatorB.stop(releaseAt + releaseSeconds + 0.03); } catch {}
        },
        slurTo: (newMidi, at, newReleaseAt) => {
          if (window.MabiUtils?.mabinogiSoundMidi) newMidi = window.MabiUtils.mabinogiSoundMidi(newMidi, voice.soundMin);
          if (voice.ended) return false;
          const nowTime = context.currentTime;
          if (voice.releaseAt <= nowTime + 0.001) return false;
          try {
            const stepAt = Math.max(at, nowTime);
            const nextFrequency = 440 * 2 ** ((newMidi - 69) / 12);
            oscillatorA.frequency.setValueAtTime(nextFrequency, stepAt);
            oscillatorB.frequency.setValueAtTime(nextFrequency * 2, stepAt);
            if (Number.isFinite(newReleaseAt) && newReleaseAt > voice.releaseAt) {
              gain.gain.cancelScheduledValues(voice.releaseAt);
              voice.releaseAt = Infinity;
              voice.releaseEndAt = Infinity;
              voice.release(newReleaseAt);
            }
            return true;
          } catch {
            return false;
          }
        },
        cancel: (time = context.currentTime) => {
          if (voice.ended) return;
          const stopAt = Math.max(context.currentTime, time);
          voice.releaseAt = Math.min(voice.releaseAt, stopAt);
          voice.releaseEndAt = Math.min(voice.releaseEndAt, stopAt);
          try {
            gain.gain.cancelScheduledValues(stopAt);
            gain.gain.setValueAtTime(0.0001, stopAt);
          } catch {}
          try { oscillatorA.stop(stopAt); } catch {}
          try { oscillatorB.stop(stopAt); } catch {}
        },
      };

      if (!this.offlineRenderMode) {
        const cleanup = () => {
          voice.ended = true;
          this.voices.delete(voice);
          try { oscillatorA.disconnect(); } catch {}
          try { oscillatorB.disconnect(); } catch {}
          try { filter.disconnect(); } catch {}
          try { gain.disconnect(); } catch {}
        };
        oscillatorA.addEventListener("ended", cleanup, { once: true });
      }
      oscillatorA.start(when);
      oscillatorB.start(when);
      if (!this.offlineRenderMode) this.voices.add(voice);
      if (Number.isFinite(duration) && duration > 0) {
        voice.release(when + duration);
      }
      return voice;
    }

    playNote(midi, velocity = 100, when = null, duration = null, options = null) {
      // MABINOGI_SOUND_RANGE: 마비노기 규칙에서 게임이 소리 내지 못하는 음역은 범위 안의 같은 음 이름으로 옮겨서 낸다.
      // options.soundMin: 악기별 아래 끝(MABINOGI_INSTRUMENT_RANGE, 플루트 · 샬루모 · 고양이). 슬러로 이어진 음에도 같은 값을 쓴다.
      const soundMin = Number.isFinite(Number(options?.soundMin)) && options?.soundMin != null ? Number(options.soundMin) : null;
      if (window.MabiUtils?.mabinogiSoundMidi) midi = window.MabiUtils.mabinogiSoundMidi(midi, soundMin);
      const context = this.ensureContext();
      const startAt = when == null ? context.currentTime + 0.005 : Math.max(context.currentTime, when);
      const program = clamp(Number(options?.program) || 0, 0, 127);
      const bank = clamp(Number(options?.bank) || 0, 0, 16383);
      const gainScale = Number.isFinite(Number(options?.gainScale))
        ? clamp(Number(options.gainScale), 0, 1.5)
        : 1;
      const exactPreset = exactValue(options?.exactPreset);
      const customOutput = options?.output && !this.offlineRenderMode ? options.output : null;
      const rawMmlVolume = Number(options?.mmlVolume);
      const mmlVolume = Number.isFinite(rawMmlVolume) ? clamp(rawMmlVolume, 0, 15) : null;
      if (mmlVolume != null && mmlVolume <= 0) return null;
      const voice = this.soundFont
        ? this.createSf2Voice(midi, velocity, startAt, duration, program, bank, gainScale, exactPreset, mmlVolume, customOutput)
        : this.createFallbackVoice(midi, velocity, startAt, duration, gainScale, mmlVolume, customOutput);
      if (voice && typeof voice === "object") voice.soundMin = soundMin;
      return voice;
    }

    stopAll(time = null) {
      if (!this.context) {
        return;
      }
      const stopAt = time == null ? this.context.currentTime : time;
      for (const voice of [...this.voices]) {
        voice.release(stopAt, 0.035);
      }
    }
  }

  const editorSoundBankApi = Object.freeze({
    version: "5.1.0",
    parse(source, options = {}) {
      const shared = window.MabiSoundBank;
      if (source && typeof source.arrayBuffer === "function") return shared?.parseSoundBankFile?.(source, options);
      return shared?.parseSoundBank?.(source, options);
    },
    loadDefault: (...args) => window.MabiSoundBank?.loadEmbeddedSoundBank?.(...args),
    findPreset: (...args) => window.MabiSoundBank?.findPreset?.(...args),
    Player: MabinogiSf2Player,
  });

  window.MobibardEditorSoundBank = editorSoundBankApi;
  window.MabinogiSf2Player = MabinogiSf2Player; // Backward-compatible editor API.
  window.MabinogiSf2Debug = Object.freeze({
    parseSharedSoundBank: editorSoundBankApi.parse,
  });
})();
