(() => {
  "use strict";

  const root = typeof window !== "undefined" ? window : globalThis;
  const utils = root.MabiUtils;
  if (!utils) throw new Error("utils.js must be loaded before midi-parser.js");

  const VERSION = "5.3.0";
  const DEFAULT_PPQ = 480;
  const DEFAULT_TEMPO = 120;

  const FALLBACK_MESSAGES = Object.freeze({
    "file.err_eof": "파일 끝을 예상보다 일찍 만났습니다.",
    "midi.err_header": "표준 MIDI 헤더(MThd)를 찾지 못했습니다.",
    "midi.err_header_length": "MIDI 헤더 길이가 올바르지 않습니다.",
    "midi.err_format": "지원하지 않는 MIDI Format입니다: {0}",
    "midi.err_track_header": "Track {0}의 MTrk 헤더를 찾지 못했습니다.",
    "midi.err_running_status": "MIDI running status가 올바르지 않습니다.",
    "midi.warn_missing_note_off": "Track {0}에서 Note Off가 없는 음표 {1}개를 제외했습니다.",
    "midi.warn_missing_note_off_closed": "Track {0}에서 Note Off가 없는 음표 {1}개를 트랙 끝까지 연장했습니다.",
  });

  const asUint8Array = utils.toUint8Array;
  const clampInt = utils.clampInt;

  function normalizeProgram(value) {
    return clampInt(value, 0, 127, 0);
  }

  function normalizeBank(value) {
    return clampInt(value, 0, 127, 0);
  }

  const MELODIC_CHANNELS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]);

  function defaultMelodicEndpoint(index) {
    const safeIndex = Math.max(0, Math.trunc(Number(index) || 0));
    const midiPort = Math.floor(safeIndex / MELODIC_CHANNELS.length);
    if (midiPort > 127) throw new Error("MIDI Port 메타 이벤트의 표현 범위(0~127)를 초과했습니다.");
    return { midiPort, channel: MELODIC_CHANNELS[safeIndex % MELODIC_CHANNELS.length] };
  }

  function defaultMelodicChannel(index) {
    return defaultMelodicEndpoint(index).channel;
  }

  function formatMessage(key, values = [], translate = null) {
    if (typeof translate === "function") {
      try {
        const translated = translate(key, values);
        if (translated != null && String(translated) !== key) return String(translated);
      } catch (_) {}
    }
    let text = FALLBACK_MESSAGES[key] || key;
    values.forEach((value, index) => { text = text.replaceAll(`{${index}}`, String(value)); });
    return text;
  }

  const asciiAt = utils.asciiAt;
  const looksLikeMacBinary = utils.looksLikeMacBinary;
  const extractMacBinaryDataFork = utils.extractMacBinaryDataFork;

  function normalizeContainer(sourceBytes) {
    const bytes = asUint8Array(sourceBytes);
    if (asciiAt(bytes, 0, "MThd")) {
      return {
        bytes,
        macBinary: false,
        selectedFork: "raw",
        dataForkLength: bytes.length,
        resourceForkLength: 0,
      };
    }
    const candidate = utils.macBinaryForkCandidates(bytes, { signature: "MThd" })[0];
    if (candidate?.metadata?.macBinary) return { bytes: candidate.bytes, ...candidate.metadata };
    return {
      bytes,
      macBinary: false,
      selectedFork: "raw",
      dataForkLength: bytes.length,
      resourceForkLength: 0,
    };
  }

  function normalizeTempoEvents(events) {
    const normalized = [];
    for (const event of [...(events || [])].sort((left, right) => left.tick - right.tick
      || (left.trackIndex || 0) - (right.trackIndex || 0)
      || (left.eventOrder ?? left.order ?? 0) - (right.eventOrder ?? right.order ?? 0))) {
      const tick = Math.max(0, Math.round(Number(event.tick) || 0));
      const bpm = Math.max(1, Number(event.bpm) || DEFAULT_TEMPO);
      const last = normalized[normalized.length - 1];
      if (last && last.tick === tick) last.bpm = bpm;
      else normalized.push({ tick, bpm });
    }
    if (!normalized.length || normalized[0].tick !== 0) normalized.unshift({ tick: 0, bpm: DEFAULT_TEMPO });
    return normalized.filter((event, index, array) => index === 0 || event.bpm !== array[index - 1].bpm || event.tick === 0);
  }

  function cleanDecodedText(value) {
    return String(value || "")
      .replace(/\0/g, "")
      .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .trim();
  }

  function scoreDecodedText(value, encoding = "") {
    const text = cleanDecodedText(value);
    if (!text) return -100000;
    const replacementCount = (text.match(/\uFFFD/g) || []).length;
    const controlCount = (text.match(/[\u0080-\u009F]/g) || []).length;
    const mojibakeCount = (text.match(/[ÃÂÐÑØÞæ€ž™œšžŸ]/g) || []).length;
    const hangulCount = (text.match(/[\uAC00-\uD7A3]/g) || []).length;
    const kanaCount = (text.match(/[\u3040-\u30FF]/g) || []).length;
    const halfwidthKanaCount = (text.match(/[\uFF66-\uFF9F]/g) || []).length;
    const hanCount = (text.match(/[\u3400-\u9FFF]/g) || []).length;
    const visibleCount = (text.match(/[^\s]/g) || []).length;
    let score = visibleCount * 2
      - replacementCount * 80
      - controlCount * 24
      - mojibakeCount * 12
      - halfwidthKanaCount * 6;
    if (encoding === "shift_jis") score += kanaCount * 8 + hanCount * 1.2;
    if (encoding === "euc-kr") score += hangulCount * 9 + hanCount * 0.8;
    if (encoding === "gb18030" || encoding === "big5") score += hanCount * 2.2;
    if (encoding === "windows-1252") score -= (hangulCount + kanaCount + halfwidthKanaCount + hanCount) * 3;
    const locale = String(globalThis.navigator?.language || "").toLowerCase();
    if (locale.startsWith("ko") && encoding === "euc-kr") score += 20;
    if (locale.startsWith("ja") && encoding === "shift_jis") score += 20;
    if (/^zh-(tw|hk|mo)/.test(locale) && encoding === "big5") score += 20;
    if (locale.startsWith("zh") && !/^zh-(tw|hk|mo)/.test(locale) && encoding === "gb18030") score += 20;
    return score;
  }

  function decodeMetaText(bytes) {
    const source = asUint8Array(bytes);
    if (!source.length) return "";
    const Decoder = globalThis.TextDecoder;
    if (!Decoder) return cleanDecodedText(Array.from(source, byte => String.fromCharCode(byte)).join(""));

    if (source.length >= 2 && source[0] === 0xff && source[1] === 0xfe) {
      try { return cleanDecodedText(new Decoder("utf-16le").decode(source.subarray(2))); } catch (_) {}
    }
    if (source.length >= 2 && source[0] === 0xfe && source[1] === 0xff) {
      try { return cleanDecodedText(new Decoder("utf-16be").decode(source.subarray(2))); } catch (_) {}
    }
    if (source.length >= 3 && source[0] === 0xef && source[1] === 0xbb && source[2] === 0xbf) {
      try { return cleanDecodedText(new Decoder("utf-8").decode(source.subarray(3))); } catch (_) {}
    }
    if (source.every(value => value < 0x80)) {
      return cleanDecodedText(Array.from(source, value => String.fromCharCode(value)).join(""));
    }
    try {
      return cleanDecodedText(new Decoder("utf-8", { fatal: true }).decode(source));
    } catch (_) {}

    const candidates = [];
    for (const encoding of ["shift_jis", "euc-kr", "big5", "gb18030", "windows-1252"]) {
      try {
        const decoded = cleanDecodedText(new Decoder(encoding, { fatal: true }).decode(source));
        if (decoded) candidates.push({ decoded, score: scoreDecodedText(decoded, encoding) });
      } catch (_) {}
    }
    candidates.sort((left, right) => right.score - left.score);
    if (candidates.length) return candidates[0].decoded;
    try { return cleanDecodedText(new Decoder("utf-8", { fatal: false }).decode(source)); } catch (_) {}
    return cleanDecodedText(Array.from(source, value => String.fromCharCode(value)).join(""));
  }

  class ByteReader {
    constructor(bytes, translate) {
      this.bytes = asUint8Array(bytes);
      this.pos = 0;
      this.translate = translate;
    }
    remaining() { return this.bytes.length - this.pos; }
    readU8() {
      if (this.pos >= this.bytes.length) throw new Error(formatMessage("file.err_eof", [], this.translate));
      return this.bytes[this.pos++];
    }
    readU16() { return ((this.readU8() << 8) | this.readU8()) >>> 0; }
    readU32() {
      return (((this.readU8() << 24) >>> 0) | (this.readU8() << 16) | (this.readU8() << 8) | this.readU8()) >>> 0;
    }
    readAscii(length) {
      let output = "";
      for (let index = 0; index < length; index++) output += String.fromCharCode(this.readU8());
      return output;
    }
    readBytes(length) {
      if (this.pos + length > this.bytes.length) throw new Error(formatMessage("file.err_eof", [], this.translate));
      const output = this.bytes.slice(this.pos, this.pos + length);
      this.pos += length;
      return output;
    }
    readVarLen() {
      let value = 0;
      for (let index = 0; index < 4; index++) {
        const byte = this.readU8();
        value = (value << 7) | (byte & 0x7f);
        if ((byte & 0x80) === 0) return value;
      }
      return value;
    }
    skip(length) {
      this.pos = Math.min(this.bytes.length, this.pos + Math.max(0, Number(length) || 0));
    }
  }

  function parseTrack(reader, end, trackIndex, document, translate) {
    let tick = 0;
    let runningStatus = null;
    let eventOrder = 0;
    let midiPort = 0;
    const meta = document.trackMeta[trackIndex];

    while (reader.pos < end && reader.remaining() > 0) {
      tick += reader.readVarLen();
      document.durationTicks = Math.max(document.durationTicks, tick);
      eventOrder++;
      let status = reader.readU8();
      if (status < 0x80) {
        if (runningStatus == null) throw new Error(formatMessage("midi.err_running_status", [], translate));
        reader.pos--;
        status = runningStatus;
      } else if (status < 0xf0) {
        runningStatus = status;
      }

      if (status === 0xff) {
        const type = reader.readU8();
        const length = reader.readVarLen();
        const data = reader.readBytes(length);
        const base = { tick, trackIndex, eventOrder };
        if (type === 0x21 && data.length >= 1) {
          midiPort = clampInt(data[0], 0, 127, 0);
          meta.midiPort = midiPort;
          document.midiPortEvents.push({ ...base, port: midiPort });
        } else if (type === 0x51 && data.length === 3) {
          const mpqn = (data[0] << 16) | (data[1] << 8) | data[2];
          if (mpqn > 0) document.tempoEvents.push({ ...base, bpm: 60000000 / mpqn, mpqn });
        } else if (type === 0x58 && data.length >= 2) {
          document.timeSignatures.push({
            ...base,
            numerator: data[0] || 4,
            denominator: 2 ** (data[1] || 0),
            clocksPerMetronome: data[2] ?? 24,
            thirtySecondsPerQuarter: data[3] ?? 8,
          });
        } else if (type === 0x59 && data.length >= 2) {
          document.keySignatures.push({ ...base, sharps: data[0] & 0x80 ? data[0] - 0x100 : data[0], minor: data[1] === 1 });
        } else if (type === 0x03) {
          meta.trackName = decodeMetaText(data);
        } else if (type === 0x04) {
          meta.instrumentName = decodeMetaText(data);
        } else if (type === 0x01 || type === 0x02 || type === 0x05 || type === 0x06 || type === 0x07) {
          document.textEvents.push({ ...base, type, text: decodeMetaText(data) });
        } else if (type === 0x7f && data.length === 7 && data[0] === 0x7d && data[1] === 0x6d && data[2] === 0x62 && data[3] === 0x56 && data[4] === 0x30) {
          // 모비바드가 MML의 V0 음에 붙인 표시(music-format-core.js buildMidi): 뒤따르는 note-on이 소리 없는 음이다.
          document.channelEvents.push({ ...base, port: midiPort, channel: data[5] & 0x0f, kind: "silentMark", midi: data[6] & 0x7f });
        }
        if (type === 0x2f) break;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const length = reader.readVarLen();
        document.sysexEvents.push({ tick, trackIndex, eventOrder, status, data: reader.readBytes(length) });
        continue;
      }

      if (status >= 0xf0) {
        const systemLength = status === 0xf1 || status === 0xf3 ? 1 : status === 0xf2 ? 2 : 0;
        const data = [];
        for (let index = 0; index < systemLength && reader.pos < end; index++) data.push(reader.readU8());
        document.systemEvents.push({ tick, trackIndex, eventOrder, status, data });
        continue;
      }

      const command = status & 0xf0;
      const channel = status & 0x0f;
      const data1 = reader.readU8();
      const needsSecond = command !== 0xc0 && command !== 0xd0;
      const data2 = needsSecond ? reader.readU8() : 0;
      const base = { tick, trackIndex, eventOrder, port: midiPort, channel };

      if (command === 0x80) {
        document.channelEvents.push({ ...base, kind: "noteOff", midi: data1, velocity: data2 });
      } else if (command === 0x90) {
        document.channelEvents.push(data2 > 0
          ? { ...base, kind: "noteOn", midi: data1, velocity: data2 }
          : { ...base, kind: "noteOff", midi: data1, velocity: 0 });
      } else if (command === 0xa0) {
        document.polyPressureEvents.push({ ...base, midi: data1, value: data2 });
      } else if (command === 0xb0) {
        const control = { ...base, controller: data1, value: data2 };
        document.controlChanges.push(control);
        if (data1 === 0) document.channelEvents.push({ ...base, kind: "bankMsb", value: data2 });
        else if (data1 === 32) document.channelEvents.push({ ...base, kind: "bankLsb", value: data2 });
        else if (data1 === 7 || data1 === 10 || data1 === 11 || data1 === 68 || data1 === 91 || data1 === 93) {
          document.channelEvents.push({ ...base, kind: "control", controller: data1, value: data2 });
        }
      } else if (command === 0xc0) {
        const program = { ...base, program: data1 };
        document.programChanges.push(program);
        document.channelEvents.push({ ...base, kind: "program", value: data1 });
      } else if (command === 0xd0) {
        document.channelPressureEvents.push({ ...base, value: data1 });
      } else if (command === 0xe0) {
        document.pitchBendEvents.push({ ...base, value: ((data2 << 7) | data1) - 8192 });
      }
    }
    document.trackEndTicks[trackIndex] = Math.max(document.trackEndTicks[trackIndex] || 0, tick);
    reader.pos = end;
  }

  function buildNotes(document, translate, options = {}) {
    const channelStates = new Map();
    const open = new Map();
    const notes = [];
    const silentMarks = new Set();

    const stateFor = (port, channel) => {
      const safePort = clampInt(port, 0, 127, 0);
      const safeChannel = clampInt(channel, 0, 15, 0);
      const key = `${safePort}:${safeChannel}`;
      let state = channelStates.get(key);
      if (!state) {
        state = {
          port: safePort,
          channel: safeChannel,
          currentProgram: 0,
          pendingBankMsb: 0,
          pendingBankLsb: 0,
          activeBankMsb: 0,
          activeBankLsb: 0,
          volume: 127,
          expression: 127,
          pan: 64,
          reverb: 0,   // CC91 리버브 깊이(파일에 없으면 0)
          chorus: 0,   // CC93 코러스 깊이(파일에 없으면 0)
        };
        channelStates.set(key, state);
      }
      return state;
    };

    const events = [...document.channelEvents].sort((left, right) => left.tick - right.tick
      || left.trackIndex - right.trackIndex
      || left.eventOrder - right.eventOrder);

    for (const event of events) {
      const port = clampInt(event.port, 0, 127, 0);
      const channel = clampInt(event.channel, 0, 15, 0);
      const state = stateFor(port, channel);
      const portInfo = getPortChannelInfo(document, port, channel);
      if (event.kind === "bankMsb") {
        state.pendingBankMsb = normalizeBank(event.value);
        continue;
      }
      if (event.kind === "bankLsb") {
        state.pendingBankLsb = normalizeBank(event.value);
        continue;
      }
      if (event.kind === "program") {
        state.currentProgram = normalizeProgram(event.value);
        state.activeBankMsb = state.pendingBankMsb;
        state.activeBankLsb = state.pendingBankLsb;
        for (const info of [document.channelInfo[channel], portInfo]) {
          info.programs.add(state.currentProgram);
          info.bankPrograms.add(`${state.activeBankMsb}:${state.activeBankLsb}:${state.currentProgram}`);
        }
        continue;
      }
      if (event.kind === "control") {
        if (event.controller === 7) state.volume = clampInt(event.value, 0, 127, 127);
        else if (event.controller === 11) state.expression = clampInt(event.value, 0, 127, 127);
        else if (event.controller === 10) state.pan = clampInt(event.value, 0, 127, 64);
        else if (event.controller === 68) state.legato = Number(event.value) >= 64;
        else if (event.controller === 91) state.reverb = clampInt(event.value, 0, 127, 0);
        else if (event.controller === 93) state.chorus = clampInt(event.value, 0, 127, 0);
        continue;
      }

      const midi = clampInt(event.midi, 0, 127, 0);
      const key = `${port}:${channel}:${midi}`;
      if (event.kind === "silentMark") {
        silentMarks.add(key);
        continue;
      }
      if (event.kind === "noteOn") {
        const silent = silentMarks.delete(key);
        if (!open.has(key)) open.set(key, []);
        open.get(key).push({
          tick: event.tick,
          velocity: clampInt(event.velocity, 1, 127, 1),
          silent,
          volume: state.volume,
          expression: state.expression,
          legato: Boolean(state.legato),
          pan: state.pan,
          reverb: state.reverb,
          chorus: state.chorus,
          port,
          channel,
          midi,
          trackIndex: event.trackIndex,
          program: state.currentProgram,
          bankMsb: state.activeBankMsb,
          bankLsb: state.activeBankLsb,
        });
        continue;
      }
      if (event.kind !== "noteOff") continue;
      const queue = open.get(key);
      if (!queue?.length) continue;
      const started = queue.shift();
      if (!queue.length) open.delete(key);
      if (event.tick <= started.tick) continue;
      const meta = document.trackMeta[started.trackIndex] || {};
      const effectiveVelocity = clampInt(Math.round(
        started.velocity * (started.volume / 127) * (started.expression / 127)
      ), 1, 127, started.velocity);
      notes.push({
        startTick: started.tick,
        endTick: event.tick,
        durationTick: event.tick - started.tick,
        midi,
        pitch: midi,
        velocity: started.velocity,
        effectiveVelocity,
        channelVolume: started.volume,
        expression: started.expression,
        ...(started.legato ? { legato: true } : {}),
        ...(started.silent ? { silent: true } : {}),
        ...(started.reverb > 0 ? { reverb: started.reverb } : {}),
        ...(started.chorus > 0 ? { chorus: started.chorus } : {}),
        pan: started.pan,
        releaseVelocity: clampInt(event.velocity, 0, 127, 0),
        port: started.port,
        channel,
        trackIndex: started.trackIndex,
        program: started.program,
        bankMsb: started.bankMsb,
        bankLsb: started.bankLsb,
        bank: started.bankMsb * 128 + started.bankLsb,
        trackName: meta.trackName || "",
        instrumentMetaName: meta.instrumentName || "",
      });
      registerNoteChannel(document.channelInfo[channel], channel, midi, started.trackIndex, meta);
      registerNoteChannel(getPortChannelInfo(document, started.port, channel), channel, midi, started.trackIndex, meta);
    }

    if (open.size) {
      const missingByTrack = new Map();
      for (const queue of open.values()) {
        for (const item of queue) {
          missingByTrack.set(item.trackIndex, (missingByTrack.get(item.trackIndex) || 0) + 1);
          if (!options.closeOpenNotes) continue;
          const endTick = Math.max(item.tick + 1, document.trackEndTicks[item.trackIndex] || document.durationTicks || item.tick + 1);
          const meta = document.trackMeta[item.trackIndex] || {};
          notes.push({
            startTick: item.tick,
            endTick,
            durationTick: endTick - item.tick,
            midi: item.midi,
            pitch: item.midi,
            velocity: item.velocity,
            effectiveVelocity: clampInt(Math.round(
              item.velocity * ((item.volume ?? 127) / 127) * ((item.expression ?? 127) / 127)
            ), 1, 127, item.velocity),
            channelVolume: item.volume ?? 127,
            expression: item.expression ?? 127,
            pan: item.pan ?? 64,
            ...(item.silent ? { silent: true } : {}),
            ...(item.reverb > 0 ? { reverb: item.reverb } : {}),
            ...(item.chorus > 0 ? { chorus: item.chorus } : {}),
            releaseVelocity: 0,
            port: item.port,
            channel: item.channel,
            trackIndex: item.trackIndex,
            program: item.program,
            bankMsb: item.bankMsb,
            bankLsb: item.bankLsb,
            bank: item.bankMsb * 128 + item.bankLsb,
            trackName: meta.trackName || "",
            instrumentMetaName: meta.instrumentName || "",
            synthesizedNoteOff: true,
          });
          registerNoteChannel(document.channelInfo[item.channel], item.channel, item.midi, item.trackIndex, meta);
          registerNoteChannel(getPortChannelInfo(document, item.port, item.channel), item.channel, item.midi, item.trackIndex, meta);
        }
      }
      for (const [trackIndex, count] of [...missingByTrack.entries()].sort((left, right) => left[0] - right[0])) {
        const key = options.closeOpenNotes ? "midi.warn_missing_note_off_closed" : "midi.warn_missing_note_off";
        document.warnings.push(formatMessage(key, [trackIndex + 1, count], translate));
      }
    }

    notes.sort((left, right) => left.startTick - right.startTick
      || left.midi - right.midi
      || (left.port || 0) - (right.port || 0)
      || left.channel - right.channel
      || left.trackIndex - right.trackIndex);
    return notes;
  }

  function getPortChannelInfo(document, port, channel) {
    const safePort = clampInt(port, 0, 127, 0);
    const safeChannel = clampInt(channel, 0, 15, 0);
    const key = `${safePort}:${safeChannel}`;
    let info = document.portChannelInfo[key];
    if (!info) {
      info = {
        port: safePort,
        channel: safeChannel,
        noteCount: 0,
        programs: new Set(),
        bankPrograms: new Set(),
        tracks: new Set(),
        trackNames: new Set(),
        instrumentNames: new Set(),
        drumNotes: new Set(),
      };
      document.portChannelInfo[key] = info;
    }
    return info;
  }

  function registerNoteChannel(info, channel, midi, trackIndex, meta) {
    info.noteCount++;
    info.tracks.add(trackIndex);
    if (meta?.trackName) info.trackNames.add(meta.trackName);
    if (meta?.instrumentName) info.instrumentNames.add(meta.instrumentName);
    if (channel === 9) info.drumNotes.add(midi);
  }

  function parse(sourceBytes, options = {}) {
    const translate = typeof options.translate === "function" ? options.translate : null;
    const container = normalizeContainer(sourceBytes);
    const reader = new ByteReader(container.bytes, translate);
    if (reader.remaining() < 14 || reader.readAscii(4) !== "MThd") {
      throw new Error(formatMessage("midi.err_header", [], translate));
    }
    const headerLength = reader.readU32();
    if (headerLength < 6 || headerLength > reader.remaining()) {
      throw new Error(formatMessage("midi.err_header_length", [], translate));
    }
    const format = reader.readU16();
    const sourceTrackCount = reader.readU16();
    const divisionRaw = reader.readU16();
    if (format > 2) throw new Error(formatMessage("midi.err_format", [format], translate));
    if (headerLength > 6) reader.skip(headerLength - 6);
    const smpteDivision = (divisionRaw & 0x8000) !== 0;
    const ppq = smpteDivision ? DEFAULT_PPQ : Math.max(1, divisionRaw & 0x7fff);
    const requestedTrackCount = format === 2 && options.type2Policy !== "all"
      ? Math.min(sourceTrackCount, 1)
      : sourceTrackCount;

    const document = {
      version: VERSION,
      format,
      sourceTrackCount,
      trackCount: requestedTrackCount,
      parsedTrackCount: 0,
      divisionRaw,
      division: ppq,
      ppq,
      smpteDivision,
      durationTicks: 0,
      notes: [],
      tempoEvents: [{ tick: 0, bpm: DEFAULT_TEMPO, mpqn: 500000, trackIndex: -1, eventOrder: -1 }],
      timeSignatures: [],
      keySignatures: [],
      textEvents: [],
      programChanges: [],
      controlChanges: [],
      pitchBendEvents: [],
      polyPressureEvents: [],
      channelPressureEvents: [],
      sysexEvents: [],
      systemEvents: [],
      midiPortEvents: [],
      channelEvents: [],
      warnings: [],
      portChannelInfo: Object.create(null),
      channelInfo: Array.from({ length: 16 }, () => ({
        noteCount: 0,
        programs: new Set(),
        bankPrograms: new Set(),
        tracks: new Set(),
        trackNames: new Set(),
        instrumentNames: new Set(),
        drumNotes: new Set(),
      })),
      trackMeta: Array.from({ length: requestedTrackCount }, () => ({ trackName: "", instrumentName: "", midiPort: 0 })),
      trackEndTicks: Array(requestedTrackCount).fill(0),
      metadata: {
        macBinary: Boolean(container.macBinary),
        selectedFork: container.selectedFork || (container.macBinary ? "data" : "raw"),
        fileName: container.fileName || "",
        fileType: container.fileType || "",
        creator: container.creator || "",
        dataForkLength: container.dataForkLength,
        resourceForkLength: container.resourceForkLength || 0,
        secondaryHeaderLength: container.secondaryHeaderLength || 0,
        headerCrcValid: container.headerCrcValid ?? null,
      },
    };

    for (let trackIndex = 0; trackIndex < requestedTrackCount; trackIndex++) {
      if (reader.remaining() < 8) break;
      const id = reader.readAscii(4);
      const length = reader.readU32();
      if (id !== "MTrk") throw new Error(formatMessage("midi.err_track_header", [trackIndex + 1], translate));
      if (length > reader.remaining()) throw new Error(formatMessage("file.err_eof", [], translate));
      const trackBytes = reader.readBytes(length);
      const trackReader = new ByteReader(trackBytes, translate);
      parseTrack(trackReader, trackBytes.length, trackIndex, document, translate);
      document.parsedTrackCount++;
    }

    document.trackCount = document.parsedTrackCount;
    document.notes = buildNotes(document, translate, options);
    document.durationTicks = Math.max(document.durationTicks, ...document.notes.map(note => note.endTick), 0);
    document.tempoEvents.sort((left, right) => left.tick - right.tick || (left.trackIndex || 0) - (right.trackIndex || 0) || (left.eventOrder || 0) - (right.eventOrder || 0));
    document.timeSignatures.sort((left, right) => left.tick - right.tick);
    document.keySignatures.sort((left, right) => left.tick - right.tick);
    return document;
  }

  // ---- 연주 조작(페달 · 피치벤드 · 조율 · 드럼 파트 · 음소거) 해석 -----------------------------------
  // parse 결과(document)의 노트에 연주 조작을 반영한 새 노트 목록을 돌려준다(document는 건드리지 않는다).
  //   늘 적용(파일이 뜻하는 소리를 바로잡는 규칙)
  //     음소거        : 채널 볼륨(CC7) · 익스프레션(CC11)이 0인 채 친 음은 버리고, 울리는 중에 0이 되면 거기서 끝낸다.
  //     드럼 파트     : GS 'Use for Rhythm Part'(SysEx)로 드럼이 된 채널, XG 드럼 키트(뱅크 MSB 127 · 126, XG On일 때),
  //                     GM2 리듬 뱅크(MSB 120)의 음을 드럼 채널(10번)로 옮긴다 → note.channel = 9, note.drumPart = 원래 채널
  //     조율          : RPN 2(큰 조율, 반음) · RPN 1(미세 조율, ±1반음)을 음 높이에 더한다.
  //   options.pedal (기본 켬)
  //     서스테인(CC64) · 홀드(CC69) : 건반을 뗄 때 페달이 내려가 있으면 페달을 뗄 때까지 울린다 → note.pedalEndTick
  //     소스테누토(CC66) : 페달을 밟는 순간 울리고 있던 음만 페달을 뗄 때까지 붙잡는다(뒤에 친 음은 그대로) → pedalEndTick
  //     소프트(CC67)     : 페달을 밟고 친 음을 약하게(세기 × SOFT_PEDAL_SCALE) → effectiveVelocity, softPedal
  //     같은 건반을 다시 치면 앞 음은 거기서 끝나고, 모든 소리 끄기(CC120 · 123)와 컨트롤러 초기화(CC121)도 따른다.
  //     endTick(건반을 뗀 때)은 그대로 두므로 쓰는 쪽이 pedalEndTick을 얼마나 살릴지 정한다.
  //   options.bend (기본 켬)
  //     피치벤드(+ RPN 0 벤드 폭, 기본 ±2반음): 반음 단위로 반올림한 높이가 바뀌는 곳에서 음을 나누고
  //       뒤 조각에 legato · bendLink를 붙인다(슬러로 이어 다시 치지 않음). 반음 미만의 흔들림(비브라토)은 버린다.
  //     포르타멘토(CC65)가 켜진 채 친 음은 legato(앞 음과 슬러).
  //     모노 모드(CC126, CC127로 해제): 한 번에 한 음만 나므로 겹친 앞 음은 다음 음 시작에서 끊고 다음 음은 legato.
  //   드럼 채널에는 벤드 · 페달 · 모노를 쓰지 않는다.
  const SOFT_PEDAL_SCALE = 0.75;   // 우나 코르다: 약 -2.5dB
  const BEND_HYSTERESIS = 0.75;    // 지금 높이에서 0.75반음 이상 벗어나야 다음 반음으로 넘어간다(경계 떨림 방지)
  // GS 파트 번호(SysEx 주소 40 1p 15의 p) → MIDI 채널: 파트 0 = 10번 채널, 1~9 = 1~9번, 10~15 = 11~16번
  const GS_PART_CHANNEL = [9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];

  // SysEx에서 드럼 파트 지정과 XG On을 읽는다. data는 F0 다음 바이트부터.
  function readDrumSysex(document) {
    const parts = [];   // [tick, channel, isDrum]
    let xgOn = false;
    for (const event of document.sysexEvents || []) {
      if (event.status !== 0xf0) continue;
      const d = Array.from(event.data || []);
      // GS: 41 dev 42 12 40 1p 15 vv sum F7
      if (d[0] === 0x41 && d[2] === 0x42 && d[3] === 0x12 && d[4] === 0x40 && (d[5] & 0xf0) === 0x10 && d[6] === 0x15) {
        parts.push([event.tick, GS_PART_CHANNEL[d[5] & 0x0f], (d[7] || 0) > 0]);
      }
      // XG System On: 43 1n 4C 00 00 7E 00 F7
      if (d[0] === 0x43 && (d[1] & 0xf0) === 0x10 && d[2] === 0x4c && d[3] === 0 && d[4] === 0 && d[5] === 0x7e) xgOn = true;
    }
    parts.sort((left, right) => left[0] - right[0]);
    return { parts, xgOn };
  }

  function applyPerformance(document, options = {}) {
    const usePedal = options.pedal !== false;
    const useBend = options.bend !== false;
    const source = Array.isArray(document?.notes) ? document.notes : [];
    const ppq = Math.max(1, Number(document.ppq) || DEFAULT_PPQ);
    const minSegment = Math.max(1, Math.round(ppq / 16));   // 64분음표보다 짧은 벤드 조각은 앞뒤에 붙인다
    const songEnd = Math.max(Number(document.durationTicks) || 0, ...source.map(note => note.endTick || 0), 0);
    const keyOf = (port, channel) => `${clampInt(port, 0, 127, 0)}:${clampInt(channel, 0, 15, 0)}`;
    const byOrder = (left, right) => left.tick - right.tick || (left.trackIndex || 0) - (right.trackIndex || 0) || (left.eventOrder || 0) - (right.eventOrder || 0);

    // 채널별 이벤트 줄(컨트롤 + 피치벤드)을 시간순으로
    const lanes = new Map();
    const lane = key => { let list = lanes.get(key); if (!list) lanes.set(key, list = []); return list; };
    for (const event of document.controlChanges || []) lane(keyOf(event.port, event.channel)).push({ ...event, type: "cc" });
    for (const event of document.pitchBendEvents || []) lane(keyOf(event.port, event.channel)).push({ ...event, type: "bend" });
    for (const list of lanes.values()) list.sort(byOrder);

    // 채널별 페달 구간, 음 높이 곡선(벤드 + 조율), 음소거 시점
    const info = new Map();
    for (const [key, events] of lanes) {
      const sustain = [], sostenuto = [], soft = [], porta = [], mono = [], cuts = [], pitch = [], tunes = [], mutes = [];
      const open = { sustain: null, hold: null, sostenuto: null, soft: null, porta: null, mono: null };
      const lists = { sustain, hold: sustain, sostenuto, soft, porta, mono };
      const toggle = (name, tick, down) => {
        if (down && open[name] == null) open[name] = tick;
        else if (!down && open[name] != null) { if (tick > open[name]) lists[name].push([open[name], tick]); open[name] = null; }
      };
      let rpnMsb = 127, rpnLsb = 127, range = 2, bend = 0, coarse = 0, fineMsb = 64, fineLsb = 0;
      let volume = 127, expression = 127;
      const tune = () => coarse + (((fineMsb << 7) | fineLsb) - 8192) / 8192;
      const mark = tick => { pitch.push([tick, bend * range / 8192 + tune()]); tunes.push([tick, tune()]); };
      for (const event of events) {
        const tick = event.tick;
        if (event.type === "bend") { bend = event.value; mark(tick); continue; }
        const value = Number(event.value) || 0;
        const rpn = rpnMsb === 0 ? rpnLsb : -1;
        switch (event.controller) {
          case 7: case 11: {
            if (event.controller === 7) volume = value; else expression = value;
            mutes.push([tick, volume > 0 && expression > 0]);
            break;
          }
          case 64: toggle("sustain", tick, value >= 64); break;
          case 69: toggle("hold", tick, value >= 64); break;
          case 66: toggle("sostenuto", tick, value >= 64); break;
          case 67: toggle("soft", tick, value >= 64); break;
          case 65: toggle("porta", tick, value >= 64); break;
          case 126: toggle("mono", tick, true); break;
          case 127: toggle("mono", tick, false); break;
          case 101: rpnMsb = value; break;
          case 100: rpnLsb = value; break;
          case 99: case 98: rpnMsb = 127; rpnLsb = 127; break;   // NRPN을 고르면 RPN 데이터 입력이 아니다
          case 6:
            if (rpn === 0) range = Math.max(0, Math.min(48, value)) + (range % 1);
            else if (rpn === 1) fineMsb = value;
            else if (rpn === 2) coarse = Math.max(-64, Math.min(63, value - 64));
            else break;
            mark(tick);
            break;
          case 38:
            if (rpn === 0) range = Math.floor(range) + Math.max(0, Math.min(99, value)) / 100;
            else if (rpn === 1) fineLsb = value;
            else break;
            mark(tick);
            break;
          case 121:   // 컨트롤러 초기화: 페달을 떼고 벤드를 가운데로, 볼륨은 그대로 · 익스프레션은 최대로(GM 권장)
            ["sustain", "hold", "sostenuto", "soft", "porta"].forEach(name => toggle(name, tick, false));
            bend = 0; mark(tick);
            expression = 127; mutes.push([tick, volume > 0]);
            break;
          case 120: case 123: cuts.push(tick); break;
          default: break;
        }
      }
      for (const name of Object.keys(open)) {
        if (open[name] != null && songEnd > open[name]) lists[name].push([open[name], songEnd]);
      }
      sustain.sort((left, right) => left[0] - right[0]);
      info.set(key, { sustain, sostenuto, soft, porta, mono, cuts, pitch, tunes, mutes });
    }
    const downAt = (list, tick) => list.find(([down, up]) => down <= tick && tick < up) || null;
    const heldWhenReleased = (list, tick) => list.find(([down, up]) => down < tick && tick < up) || null;
    const valueAt = (points, tick, fallback = 0) => { let value = fallback; for (const [at, v] of points) { if (at > tick) break; value = v; } return value; };

    // 드럼 파트(10번 채널이 아닌 채널의 드럼)
    const drumSysex = readDrumSysex(document);
    const drumPartAt = (channel, tick) => {
      let state = null;
      for (const [at, ch, isDrum] of drumSysex.parts) { if (at > tick) break; if (ch === channel) state = isDrum; }
      return state;
    };
    const isDrumNote = note => {
      if (note.channel === 9) return true;
      if (drumPartAt(note.channel, note.startTick)) return true;
      const msb = Number(note.bankMsb) || 0;
      return msb === 120 || (drumSysex.xgOn && (msb === 127 || msb === 126));
    };

    // 1) 음소거 · 조율 · 드럼 파트를 먼저 정리한다.
    let work = [];
    for (const original of source) {
      if (original.channelVolume === 0 || original.expression === 0) continue;   // 소리가 나지 않는 음
      const note = { ...original };
      const lanesInfo = info.get(keyOf(note.port, note.channel));
      if (lanesInfo?.mutes.length) {
        const silent = lanesInfo.mutes.find(([tick, audible]) => !audible && tick > note.startTick && tick < note.endTick);
        if (silent) { note.endTick = silent[0]; note.durationTick = note.endTick - note.startTick; note.mutedTail = true; }
      }
      note.isDrum = isDrumNote(note);
      if (note.isDrum && note.channel !== 9) { note.drumPart = note.channel; note.channel = 9; }
      work.push(note);
    }

    // 2) 모노 모드: 같은 채널에서 겹친 앞 음을 다음 음 시작에서 끊고, 다음 음은 앞 음과 슬러
    const monoNext = new Map();
    if (useBend) {
      const byChannel = new Map();
      for (const note of work) {
        if (note.isDrum) continue;
        const lanesInfo = info.get(keyOf(note.port, note.channel));
        if (!lanesInfo?.mono.length || !downAt(lanesInfo.mono, note.startTick)) continue;
        const key = keyOf(note.port, note.channel);
        if (!byChannel.has(key)) byChannel.set(key, []);
        byChannel.get(key).push(note);
      }
      for (const list of byChannel.values()) {
        list.sort((left, right) => left.startTick - right.startTick || right.midi - left.midi);
        for (let i = 0; i + 1 < list.length; i++) {
          const current = list[i], next = list[i + 1];
          if (next.startTick === current.startTick) { current.monoDrop = true; continue; }   // 같은 순간의 화음은 위 음 하나만
          monoNext.set(current, next.startTick);
          if (current.endTick > next.startTick) {
            current.endTick = next.startTick;
            current.durationTick = current.endTick - current.startTick;
            if (next.midi !== current.midi) next.legato = true;
          }
        }
      }
      work = work.filter(note => !note.monoDrop);
    }

    // 같은 채널 · 같은 건반의 다음 타건(다시 치면 앞 음이 끝난다)
    const nextStrike = new Map();
    const byKey = new Map();
    for (const note of work) {
      const key = `${keyOf(note.port, note.channel)}:${note.midi}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(note);
    }
    for (const list of byKey.values()) {
      list.sort((left, right) => left.startTick - right.startTick);
      let next = Infinity;
      for (let i = list.length - 1; i >= 0; i--) {
        nextStrike.set(list[i], next);
        if (i > 0 && list[i - 1].startTick < list[i].startTick) next = list[i].startTick;
      }
    }

    const result = [];
    for (const note of work) {
      const lanesInfo = info.get(keyOf(note.port, note.drumPart ?? note.channel));
      const isDrum = note.isDrum;
      delete note.isDrum;
      if (usePedal && lanesInfo && !isDrum) {
        // 서스테인과 소스테누토가 서로 넘겨받으며 붙잡을 수 있으므로 더 늘지 않을 때까지 반복한다.
        let end = note.endTick;
        for (let guard = 0; guard < 16; guard++) {
          let next = end;
          const held = heldWhenReleased(lanesInfo.sustain, next);
          if (held) next = held[1];
          // 소스테누토: 밟는 순간(down) 이 음이 울리고 있었으면(시작 ≤ down < 지금까지의 끝) 뗄 때까지
          for (const [down, up] of lanesInfo.sostenuto) {
            if (note.startTick <= down && down < next && up > next) next = up;
          }
          if (next <= end) break;
          end = next;
        }
        const restrike = Math.min(nextStrike.get(note) ?? Infinity, monoNext.get(note) ?? Infinity);
        if (end > note.endTick && restrike < end) end = Math.max(note.endTick, restrike);
        const cut = lanesInfo.cuts.find(tick => tick > note.startTick && tick < end);
        if (cut != null) end = Math.max(Math.min(end, cut), Math.min(note.endTick, cut));
        const silent = lanesInfo.mutes.find(([tick, audible]) => !audible && tick > note.endTick && tick < end);
        if (silent) end = silent[0];
        if (end > note.endTick) note.pedalEndTick = end;
        if (downAt(lanesInfo.soft, note.startTick)) {
          note.softPedal = true;
          const base = Number.isFinite(Number(note.effectiveVelocity)) ? Number(note.effectiveVelocity) : Number(note.velocity) || 1;
          note.effectiveVelocity = clampInt(Math.round(base * SOFT_PEDAL_SCALE), 1, 127, 1);
        }
      }
      if (!lanesInfo || isDrum) { result.push(note); continue; }
      if (!useBend) {
        // 벤드를 끄더라도 조율(RPN 1 · 2)은 음 높이에 넣는다.
        const shift = Math.round(valueAt(lanesInfo.tunes, note.startTick));
        if (shift) { note.midi = clampInt(note.midi + shift, 0, 127, note.midi); note.pitch = note.midi; note.tuneOffset = shift; }
        result.push(note);
        continue;
      }
      if (downAt(lanesInfo.porta, note.startTick)) note.legato = true;

      // 음 높이(벤드 + 조율): 음 시작 시점의 높이 + 음 안에서 바뀌는 높이
      let atStart = 0;
      const inside = [];
      for (const [tick, semis] of lanesInfo.pitch) {
        if (tick <= note.startTick) atStart = semis;
        else if (tick < note.endTick) inside.push([tick, semis]);
        else break;
      }
      let current = Math.round(atStart);
      const segments = [{ tick: note.startTick, offset: current }];
      for (const [tick, semis] of inside) {
        if (Math.abs(semis - current) < BEND_HYSTERESIS) continue;
        const target = Math.round(semis);
        if (target === current) continue;
        current = target;
        const last = segments[segments.length - 1];
        if (last.tick === tick) last.offset = target; else segments.push({ tick, offset: target });
      }
      // 너무 짧은 조각 정리: 첫 조각은 다음 높이로 시작(스쿱), 가운데 · 끝 조각은 앞 조각에 붙인다.
      const edges = segments.map((segment, index) => [segment, index + 1 < segments.length ? segments[index + 1].tick : note.endTick]);
      let kept = [];
      edges.forEach(([segment, end], index) => {
        const short = end - segment.tick < minSegment;
        if (short && index === 0 && edges.length > 1) { edges[1][0].tick = segment.tick; return; }
        if (short && kept.length) return;
        kept.push({ ...segment });
      });
      kept = kept.filter((segment, index) => index === 0 || segment.offset !== kept[index - 1].offset);
      if (kept.length === 1 && kept[0].offset === 0) { result.push(note); continue; }
      kept.forEach((segment, index) => {
        const endTick = index + 1 < kept.length ? kept[index + 1].tick : note.endTick;
        const midi = clampInt(note.midi + segment.offset, 0, 127, note.midi);
        const piece = { ...note, startTick: segment.tick, endTick, durationTick: endTick - segment.tick, midi, pitch: midi };
        if (segment.offset) piece.bendOffset = segment.offset;
        if (index > 0) { piece.legato = true; piece.bendLink = true; }
        if (index + 1 < kept.length) delete piece.pedalEndTick;
        result.push(piece);
      });
    }
    result.sort((left, right) => left.startTick - right.startTick
      || left.midi - right.midi
      || (left.port || 0) - (right.port || 0)
      || left.channel - right.channel
      || left.trackIndex - right.trackIndex);
    return result;
  }

  root.MabiMidiParser = Object.freeze({
    version: VERSION,
    parse,
    applyPerformance,
    asUint8Array,
    asciiAt,
    looksLikeMacBinary,
    extractMacBinaryDataFork,
    normalizeContainer,
    normalizeTempoEvents,
    normalizeProgram,
    normalizeBank,
    melodicChannels: MELODIC_CHANNELS,
    defaultMelodicChannel,
    defaultMelodicEndpoint,
    decodeMetaText,
  });
})();
