(() => {
  "use strict";

  /*
   * 모비비츠 곡 불러오기.
   * 어떤 파일이든 마비노기 MML(최대 6채널)과 채널별 마비노기 악기로 바꿔 게임에 넘긴다.
   *  - MML 텍스트 · 3MLE(.mml/.3mle) · MabiIcco(.mmi): 파일 안의 MML을 그대로 쓴다(Player와 같은 읽기 규칙).
   *  - 모비바드 프로젝트(.mmlproj.json): 저장된 MML 원문(sourceMml)이 있으면 그 MML, 없으면 MIDI로 바꿔 정리한다.
   *  - MIDI와 공용 형식(MusicXML · Guitar Pro 등): 공용 변환기로 MIDI를 만든 뒤 Simple과 같은 채널 정리 엔진으로 MML을 만든다.
   * 악기 값은 기본 음원(default-instrument-map.js)의 모비바드 악기 id("piano", "flute", "drum" …)다.
   */

  const MAX_CHANNELS = 6;
  const MAX_DETECTED_PARTS = 96;

  // 채널 정리 엔진(mml-arranger.js)과 MabiIcco 표의 악기 id 중 기본 음원과 이름이 다른 것.
  const INSTRUMENT_ALIASES = Object.freeze({
    folkGuitar: "guitar",
    catHarmonica: "vocal",
    bigdrum: "drum",
    cymbal: "metal",
    cymbals: "metal",
  });

  const INSTRUMENT_NAMES = Object.freeze({
    piano: "피아노",
    chalumeau: "샬루모",
    flute: "플루트",
    harp: "하프",
    lute: "류트",
    mandolin: "만돌린",
    violin: "바이올린",
    xylophone: "실로폰",
    musicBox: "오르골",
    guitar: "기타",
    harmonica: "하모니카",
    vocal: "고양이의 하모니카",
    drum: "북",
    metal: "심벌즈",
    gramophone: "축음기",
  });

  function instrumentMap() {
    return window.MobibardDefaultInstrumentMap || null;
  }

  function instrumentTargets() {
    return instrumentMap()?.targets || [];
  }

  function targetById(id) {
    return instrumentTargets().find((target) => target.id === id) || null;
  }

  // 여러 표기(모비바드 악기 id, 정리 엔진 id, 예전 "뱅크:프리셋" 값, GM 번호)를 모비바드 악기 id로 맞춘다.
  function normalizeInstrumentId(value) {
    const fallback = "piano";
    if (value == null || value === "") return fallback;
    if (typeof value === "object") {
      if (value.id != null) return normalizeInstrumentId(value.id);
      if (value.key != null) return normalizeInstrumentId(value.key);
      if (value.program != null || value.preset != null) return normalizeInstrumentId(`${Number(value.bank) || 0}:${Number(value.preset ?? value.program) || 0}`);
      return fallback;
    }
    const text = String(value).trim();
    // 사용자 사운드폰트(GM 번호)를 쓰는 채널: "gm:뱅크:프로그램"
    const gm = /^gm:(\d{1,5}):(\d{1,3})$/i.exec(text);
    if (gm) return Number(gm[1]) === 128 ? "drum" : (instrumentMap()?.resolveProgram?.(Number(gm[2]))?.id || fallback);
    const alias = INSTRUMENT_ALIASES[text] || text;
    if (targetById(alias)) return alias;
    const match = /^(\d{1,5}):(\d{1,3})$/.exec(text) || (/^\d{1,3}$/.test(text) ? [text, "0", text] : null);
    if (!match) return fallback;
    const bank = Number(match[1]);
    const preset = Number(match[2]);
    // 예전 모비비츠는 기본 음원의 프리셋 번호(0~14 = 모비바드 악기)를 그대로 저장했다.
    if (bank === 0) {
      const byPreset = instrumentTargets().find((target) => target.preset === preset);
      if (byPreset && preset <= 14) return byPreset.id;
    }
    if (bank === 128) return "drum";
    return instrumentMap()?.resolveProgram?.(preset)?.id || fallback;
  }

  // 화면 언어에 맞춘 악기 이름(i18n.js). 없으면 한국어.
  function localName(id) {
    const ko = INSTRUMENT_NAMES[id] || targetById(id)?.name || id;
    return window.MobiBeatsI18n?.instrument ? window.MobiBeatsI18n.instrument(id, ko) : ko;
  }

  function instrumentLabel(id) {
    return localName(normalizeInstrumentId(id));
  }

  function instrumentOptions() {
    return instrumentTargets().map((target) => ({ id: target.id, label: localName(target.id), preset: target.preset }));
  }

  const tr = (text, values) => (window.MobiBeatsI18n?.t ? window.MobiBeatsI18n.t(text, values) : text);

  // ---- 텍스트 ----

  function decodeText(bytes) {
    if (typeof bytes === "string") return bytes;
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
    if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
    const utf8 = new TextDecoder("utf-8").decode(data);
    const bad = (utf8.match(/\uFFFD/g) || []).length;
    if (bad > 0) {
      for (const encoding of ["shift_jis", "windows-31j", "euc-kr"]) {
        try {
          const decoded = new TextDecoder(encoding).decode(data);
          if ((decoded.match(/\uFFFD/g) || []).length < bad) return decoded;
        } catch (_) {}
      }
    }
    return utf8;
  }

  function composeParts(parts) {
    const list = parts.slice(0, MAX_CHANNELS).map((part) => String(part || ""));
    while (list.length < MAX_CHANNELS) list.push("");
    return window.MabiMml.composeMml(list, { preserveEmpty: true, partCount: MAX_CHANNELS });
  }

  function findMmlBlock(text) {
    const match = /MML\s*@[\s\S]*?;/i.exec(String(text || ""));
    return match ? match[0].replace(/^MML\s*@/i, "MML@") : "";
  }

  function looksLikeMmlPart(value) {
    const s = String(value || "").trim();
    if (!s) return false;
    if (/[^cdefgabronltv<>+#\-&.0-9\s]/i.test(s)) return false;
    if (!/[cdefgabnrltvo<>]/i.test(s)) return false;
    try {
      const normalized = window.MabiMmi.normalizeLegacyLengths(s);
      const parsed = window.MabiMml.parseMabinogiMml(window.MabiMml.composeMml([normalized], { preserveEmpty: true, partCount: 1 }));
      const part = parsed.parts?.[0];
      return Boolean(part && (part.notes.length || part.tempos.length || /r/i.test(normalized)));
    } catch (_) {
      return false;
    }
  }

  function hasNotes(value) {
    return /[cdefgabn]/i.test(String(value || ""));
  }

  // ---- MabiIcco(.mmi) ----
  // 템포는 트랙 밖의 tempo= 줄(4분음표 96틱)에, 트랙 시작 위치는 startOffset 등에 따로 있다. Player와 같은 규칙으로 MML 안에 옮긴다.

  function ticksToRests(ticks) {
    const cells = Math.max(0, Math.round((Number(ticks) || 0) / 2));
    const T = window.MabiTime;
    const tokens = T.lengthTokens(T.nearestWritableCells(cells, { minimum: 0 })) || [];
    return tokens.map((token) => `r${token}`).join("");
  }

  function scanPartBeats(part) {
    const src = String(part || "");
    const starts = [];
    let i = 0;
    let beat = 0;
    let defLen = 4;
    let defDots = 0;
    const readNum = () => { const m = /^\d+/.exec(src.slice(i)); if (!m) return null; i += m[0].length; return Number(m[0]); };
    const readDots = () => { let n = 0; while (src[i] === ".") { n++; i++; } return n; };
    const beatsOf = (len, dots) => { let b = 4 / Math.max(1, len); let add = b / 2; for (let d = 0; d < dots; d++) { b += add; add /= 2; } return b; };
    while (i < src.length) {
      const ch = src[i].toLowerCase();
      if ("cdefgabr".includes(ch)) {
        starts.push({ index: i, beat });
        i++;
        if (ch !== "r" && "+#-".includes(src[i] || "")) i++;
        const len = readNum();
        const dots = readDots();
        beat += len ? beatsOf(len, dots) : beatsOf(defLen, defDots + dots);
      } else if (ch === "n") {
        starts.push({ index: i, beat });
        i++;
        readNum();
        beat += beatsOf(defLen, defDots + readDots());
      } else if (ch === "l") {
        i++;
        const len = readNum();
        const dots = readDots();
        if (len) { defLen = len; defDots = dots; }
      } else {
        i++;
      }
    }
    return { starts, total: beat };
  }

  function insertTempoEvents(part, events) {
    let out = String(part || "");
    const list = (events || [])
      .filter((e) => Number.isFinite(Number(e?.beat)) && Number.isFinite(Number(e?.bpm)))
      .map((e) => ({ beat: Math.max(0, Number(e.beat)), bpm: Math.round(Number(e.bpm)) }))
      .sort((a, b) => a.beat - b.beat);
    if (!list.length) return out;
    const { starts, total } = scanPartBeats(out);
    const inserts = [];
    let tail = "";
    let tailBeat = total;
    for (const ev of list) {
      const hit = starts.find((item) => item.beat >= ev.beat - 1e-6);
      if (hit) inserts.push({ index: hit.index, text: `t${ev.bpm}` });
      else {
        if (ev.beat > tailBeat + 1e-6) { tail += ticksToRests((ev.beat - tailBeat) * 96); tailBeat = ev.beat; }
        tail += `t${ev.bpm}`;
      }
    }
    for (const item of inserts.sort((a, b) => b.index - a.index)) out = out.slice(0, item.index) + item.text + out.slice(item.index);
    return out + tail;
  }

  function readMmi(text) {
    const api = window.MabiMmi;
    const nameOptions = { isMmlPart: looksLikeMmlPart };
    const raw = api.extractCandidates(text, { isMmlPart: looksLikeMmlPart, nameOptions });
    const globalTempo = raw.find((c) => Array.isArray(c.mmiGlobalTempoEvents) && c.mmiGlobalTempoEvents.length)?.mmiGlobalTempoEvents || [];
    const candidates = raw.map((candidate) => {
      let value = api.normalizeLegacyLengths(api.cleanupMmlValue(candidate.value || ""));
      if (globalTempo.length) value = value.replace(/t\d+/gi, "");
      const startTick = Math.max(0, Number(candidate.mmiStartTick) || 0);
      if (startTick > 0) value = ticksToRests(startTick) + value;
      return { ...candidate, value };
    }).filter((candidate) => hasNotes(candidate.value));
    if (!candidates.length) throw new Error(tr("MabiIcco 파일에서 MML을 찾지 못했습니다."));
    const chosen = candidates.slice(0, MAX_CHANNELS);
    let parts = chosen.map((candidate) => candidate.value);
    // 템포는 모든 채널에 공통이므로 가장 긴 채널 하나에만 넣는다.
    if (globalTempo.length) {
      let carrier = 0;
      let longest = -1;
      parts.forEach((part, index) => { const total = scanPartBeats(part).total; if (total > longest) { longest = total; carrier = index; } });
      parts = parts.map((part, index) => (index === carrier ? insertTempoEvents(part, globalTempo) : part));
    }
    return {
      mml: composeParts(parts),
      instruments: chosen.map((candidate) => normalizeInstrumentId(candidate.mmiTarget || "piano")),
      channelNames: chosen.map((candidate) => String(candidate.name || candidate.mmiTrackName || "")),
      skippedChannels: Math.max(0, candidates.length - chosen.length),
      sourceLabel: "MabiIcco",
    };
  }

  // ---- 3MLE(.mml/.3mle) ----

  function sectionBlock(text, sectionName) {
    const source = String(text || "");
    const escaped = String(sectionName || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`^\\s*\\[${escaped}\\]\\s*$`, "im").exec(source);
    if (!match) return "";
    const start = match.index + match[0].length;
    const next = /^\s*\[[^\]]+\]\s*$/gim;
    next.lastIndex = start;
    const nextMatch = next.exec(source);
    return source.slice(start, nextMatch ? nextMatch.index : source.length);
  }

  function cleanupThreeMleCode(value) {
    let s = String(value || "");
    s = s.replace(/\bEXx[^\s]*/gi, "");
    s = s.replace(/[Yy]\s*\d+\s*,\s*-?\d+/g, "");
    s = s.replace(/@\s*-?\d+/g, "");
    s = s.replace(/~\s*-?\d+(?:\s*,\s*-?\d+)*/g, "");
    s = s.replace(/[Vv]\s*(\d+)/g, (_, raw) => {
      const n = Math.max(0, Number(raw) || 0);
      const scaled = n > 15 ? Math.round(Math.min(127, n) * 15 / 127) : n;
      return `v${Math.max(0, Math.min(15, scaled))}`;
    });
    s = s.replace(/[^cdefgabronltv<>+#\-&.0-9*,\s]/gi, "");
    return s.replace(/\s+/g, "").trim();
  }

  function cleanupThreeMleLine(line) {
    let s = String(line || "");
    if (!s.trim() || /^\s*\/\//.test(s)) return "";
    s = s.replace(/^\s*\/\*\s*M\s*\d+\s*\*\/\s*/i, "");
    s = s.replace(/\/\*[\s\S]*?\*\//g, "");
    s = s.replace(/\/\/.*$/g, "");
    return cleanupThreeMleCode(s);
  }

  function threeMleGlobalTempo(text) {
    const channel1 = sectionBlock(text, "Channel1");
    for (const scanSource of [channel1, String(text || "")].filter(Boolean)) {
      for (const line of scanSource.split(/\r?\n/)) {
        const m = /(?:^|[^a-z])t\s*(\d{2,3})/i.exec(cleanupThreeMleLine(line));
        if (m) return `t${Math.max(32, Math.min(255, Number(m[1]) || 120))}`;
      }
      const rawMatch = /(?:^|[^a-z])t\s*(\d{2,3})/i.exec(scanSource);
      if (rawMatch) return `t${Math.max(32, Math.min(255, Number(rawMatch[1]) || 120))}`;
    }
    return "";
  }

  function threeMleChannelName(block) {
    for (const line of String(block || "").split(/\r?\n/)) {
      const m = /^\s*\/\/\s*(.+?)\s*$/.exec(line);
      if (!m) continue;
      const raw = m[1] || "";
      if (!raw || /^#/.test(raw)) continue;
      if (/^(initialize|init|using_extension|using_channel)$/i.test(raw.trim())) continue;
      const name = window.MabiMmi.cleanupNameValue(raw, { isMmlPart: looksLikeMmlPart });
      if (name) return name;
    }
    return "";
  }

  function readThreeMle(text) {
    const source = String(text || "");
    const headers = [];
    const headerRe = /^\s*\[([^\]]+)\]\s*$/gim;
    let m;
    while ((m = headerRe.exec(source))) headers.push({ title: String(m[1] || "").trim(), index: m.index, end: headerRe.lastIndex });
    const channelInfo = window.MabiThreeMle?.readChannelInfo(source);
    const records = [];
    for (let i = 0; i < headers.length; i++) {
      const channel = /^Channel\s*(\d+)$/i.exec(headers[i].title);
      if (!channel) continue;
      const block = source.slice(headers[i].end, headers[i + 1]?.index ?? source.length);
      const codes = window.MabiThreeMle.splitChannelParts(cleanupThreeMleCode(block.split(/\r?\n/).map(cleanupThreeMleLine).filter(Boolean).join("")))
        .filter((code) => hasNotes(code) && looksLikeMmlPart(code));
      const info = channelInfo?.get(Number(channel[1]));
      for (const code of codes) records.push({ value: code, name: threeMleChannelName(block) || info?.name || "", target: info?.target || "" });
      if (records.length >= MAX_DETECTED_PARTS) break;
    }
    if (!records.length) throw new Error(tr("3MLE 파일에서 채널을 찾지 못했습니다."));
    const tempo = threeMleGlobalTempo(source);
    const chosen = records.slice(0, MAX_CHANNELS).map((record) => ({
      ...record,
      value: window.MabiMmi.normalizeLegacyLengths(tempo && !/^t\s*\d+/i.test(record.value) ? `${tempo}${record.value}` : record.value),
    }));
    return {
      mml: composeParts(chosen.map((record) => record.value)),
      instruments: chosen.map((record) => normalizeInstrumentId(record.target || "piano")),
      channelNames: chosen.map((record) => record.name),
      skippedChannels: Math.max(0, records.length - chosen.length),
      sourceLabel: "3MLE",
    };
  }

  // ---- MML 텍스트 ----

  function readMmlText(text) {
    const block = findMmlBlock(text);
    if (!block) throw new Error(tr("파일에서 MML@ … ; 형식의 MML을 찾지 못했습니다."));
    const parsed = window.MabiMml.parseMabinogiMml(block, { maxParts: 64 });
    const partCount = (parsed.parts || []).length;
    return {
      mml: block,
      instruments: [],
      channelNames: [],
      skippedChannels: Math.max(0, partCount - MAX_CHANNELS),
      sourceLabel: "MML",
    };
  }

  // ---- 프로젝트 ----

  function projectChannelInstrument(channel) {
    const name = String(channel?.instrument || "");
    const lower = name.toLowerCase();
    if (/cymbal|심벌/.test(lower)) return "metal";
    if (Number(channel?.instrumentBank) === 128 || /drum|percussion|북|드럼/.test(lower)) return "drum";
    const direct = targetById(INSTRUMENT_ALIASES[name] || name) || instrumentTargets().find((target) => target.name.toLowerCase() === lower);
    if (direct) return direct.id;
    return normalizeInstrumentId(Number(channel?.instrumentProgram) || 0);
  }

  function readProjectSource(bytes) {
    const project = window.MabiEditorProject.decode(bytes);
    const sourceMml = String(project.sourceMml || "").split(/\r?\n/).map((line) => line.trim()).find((line) => /^MML\s*@/i.test(line)) || "";
    if (!sourceMml) return null;
    const channels = Array.isArray(project.channels) ? project.channels : [];
    return {
      title: String(project.projectName || ""),
      mml: sourceMml,
      instruments: channels.slice(0, MAX_CHANNELS).map(projectChannelInstrument),
      channelNames: channels.slice(0, MAX_CHANNELS).map((channel) => String(channel?.name || "")),
      skippedChannels: 0,
      sourceLabel: "모비바드 프로젝트",
    };
  }

  // ---- MIDI ----

  // 파일에 있는 타악기를 북(가죽) · 심벌즈(금속)로 나눠 본다. 공용 표(default-instrument-map.js)의 분류를 쓴다.
  function drumKindsOf(midiBytes, fileName) {
    const kinds = { drum: false, metal: false };
    try {
      const analysis = window.MabiMidi.analyzeMidi(midiBytes, fileName);
      for (const group of analysis?.instrumentGroups || []) {
        if (!(group?.isBeat || group?.isPercussion || group?.isDrumNoteGroup)) continue;
        if (!(Number(group.noteCount) > 0)) continue;
        const note = Number.isInteger(group.drumMidi) ? group.drumMidi : Number(/note:(\d+)/.exec(String(group.id || ""))?.[1]);
        const target = instrumentMap()?.resolveDrumNote?.(note)?.id;
        if (target === "drum") kinds.drum = true;
        else if (target === "metal") kinds.metal = true;
      }
    } catch (_) {}
    return kinds;
  }

  // Simple의 기본 설정과 같은 채널 정리(6채널: 주 3 + 보조 3, 64분 격자)로 MML을 만든다.
  // 파일에 드럼이 있으면 보조 채널 끝자리를 북 · 심벌즈 채널로 쓴다(Player의 드럼 주자와 같은 규칙).
  function midiToSource(midiBytes, fileName = "MIDI") {
    const api = window.MabiMidi;
    if (typeof api?.arrangeMidiToMml !== "function") throw new Error(tr("MIDI 변환기를 불러오지 못했습니다."));
    const drums = drumKindsOf(midiBytes, fileName);
    const rows = ["auto", "auto", "auto"];
    if (drums.metal) rows[2] = "cymbal";
    if (drums.drum) rows[drums.metal ? 1 : 2] = "bigdrum";
    const converted = api.arrangeMidiToMml(midiBytes, fileName, { channelCount: MAX_CHANNELS, mainCount: 3, rows, quantizeDivision: 64, trust: 0.5 });
    const mml = String(converted?.mml || "");
    if (!mml || !/[cdefgabn]/i.test(mml.replace(/^MML@/i, ""))) throw new Error(tr("MIDI에서 연주할 음표를 찾지 못했습니다."));
    return {
      mml,
      instruments: (converted.instIds || []).slice(0, MAX_CHANNELS).map(normalizeInstrumentId),
      channelNames: (converted.channels || []).slice(0, MAX_CHANNELS).map((channel) => String(channel?.inst || "")),
      skippedChannels: 0,
      sourceLabel: "MIDI",
      converted: true,
      warnings: [...(converted.warnings || [])],
    };
  }

  // ---- 파일 ----

  function fileExtension(name) {
    const lower = String(name || "").toLowerCase();
    if (lower.endsWith(".mmlproj.json")) return "mmlproj.json";
    const dot = lower.lastIndexOf(".");
    return dot >= 0 ? lower.slice(dot + 1) : "";
  }

  function baseTitle(name) {
    return String(name || "")
      .replace(/\.mmlproj(\.json)?$/i, "")
      .replace(/\.[^.]+$/, "")
      .trim()
      .slice(0, 80);
  }

  const TEXT_EXTENSIONS = new Set(["txt", "mml", "3mle", "mmi"]);

  function isSupportedFile(file) {
    const ext = fileExtension(file?.name);
    if (TEXT_EXTENSIONS.has(ext) || ext === "mmlproj" || ext === "mmlproj.json" || ext === "json") return true;
    const core = window.MabiMusicFormats;
    const list = core?.inputExtensions?.() || core?.supportedExtensions?.() || [];
    return list.includes(ext);
  }

  function acceptAttribute() {
    const extra = [".txt", ".mml", ".3mle", ".mmi", ".mmlproj", ".json"];
    const core = window.MabiMusicFormats;
    return core?.acceptAttribute ? core.acceptAttribute(extra) : extra.join(",");
  }

  async function readFile(file) {
    if (!file) throw new Error(tr("파일이 없습니다."));
    const ext = fileExtension(file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let result = null;
    if (ext === "mmi") {
      const text = decodeText(bytes).replace(/^\uFEFF/, "");
      result = window.MabiThreeMle?.isThreeMleText(text) ? readThreeMle(text) : readMmi(text);
    } else if (ext === "txt" || ext === "mml" || ext === "3mle") {
      const text = decodeText(bytes).replace(/^\uFEFF/, "");
      // 3MLE 채널 안에도 MML@ … ; 가 들어 있을 수 있으므로 3MLE 인지 먼저 본다.
      result = window.MabiThreeMle?.isThreeMleText(text) ? readThreeMle(text) : readMmlText(text);
    } else {
      if (ext === "mmlproj" || ext === "mmlproj.json" || ext === "json") {
        result = readProjectSource(bytes);
      }
      if (!result) {
        const core = window.MabiMusicFormats;
        if (!core?.convertBytes) throw new Error(tr("공용 파일 변환기를 불러오지 못했습니다."));
        const converted = await core.convertBytes(bytes, file.name || "music", file.type || "");
        result = midiToSource(converted.midiBytes, file.name || "MIDI");
        if (converted.format?.label && converted.format.id !== "midi") result.sourceLabel = converted.format.label;
      }
    }
    return { ...result, title: result.title || baseTitle(file.name), fileName: file.name };
  }

  window.MobiBeatsSource = Object.freeze({
    maxChannels: MAX_CHANNELS,
    instrumentOptions,
    instrumentLabel,
    normalizeInstrumentId,
    targetById,
    isSupportedFile,
    acceptAttribute,
    readFile,
    midiToSource,
  });
})();
