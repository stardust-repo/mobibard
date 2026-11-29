(() => {
  "use strict";

  const FALLBACK_MESSAGES = Object.freeze({
    "mml.err_brackets_parts": "마비노기 MML에서는 [] 표기를 사용할 수 없습니다. 채널은 쉼표로 나눠 입력해 주세요.",
    "mml.err_empty": "MML이 비어 있습니다.",
    "mml.err_max_parts": "이 샘플은 최대 6채널까지만 재생합니다.",
    "mml.err_part_l_range": "{0}채널: L은 1,2,4,8,16,32,64 중 하나를 사용해 주세요.",
    "mml.err_part_length": "{0}채널: 길이 {1}은 지원하지 않습니다. 1,2,4,8,16,32,64를 사용해 주세요.",
    "mml.err_part_n_required": "{0}채널: N 뒤에 음 번호가 필요합니다.",
    "mml.err_part_o_range": "{0}채널: O{1}은 지원 범위를 벗어났습니다.",
    "mml.err_part_o_required": "{0}채널: O 뒤에 숫자가 필요합니다.",
    "mml.err_part_octave_high": "{0}채널: 옥타브가 너무 높습니다.",
    "mml.err_part_octave_low": "{0}채널: 옥타브가 너무 낮습니다.",
    "mml.err_part_pitch_range": "{0}채널: 음역이 너무 높거나 낮습니다.",
    "mml.err_part_t_required": "{0}채널: T 뒤에 숫자가 필요합니다.",
    "mml.err_part_tie_after": "{0}채널: & 뒤에 이어질 음표가 필요합니다.",
    "mml.err_part_tie_before": "{0}채널: & 앞에 이어질 음표가 필요합니다.",
    "mml.err_part_tie_repeat": "{0}채널: &가 연속으로 나왔습니다.",
    "mml.err_part_tie_same": "{0}채널: &는 쉼표와 이을 수 없습니다. 음끼리만 이어 주세요.",
    "mml.err_part_unknown_char": "{0}채널: 알 수 없는 문자 '{1}'가 있습니다.",
    "mml.err_part_v_range": "{0}채널: V{1}은 지원 범위를 벗어났습니다. 0~15를 사용해 주세요.",
    "mml.err_part_v_required": "{0}채널: V 뒤에 숫자가 필요합니다.",
    "mml.err_tempo_range": "T{0}은 지원 범위를 벗어났습니다. 템포는 32~255로 입력해 주세요.",
    "mml.estimated_length": "예상 길이 {0}",
  });
  const tr = (key, values = []) => {
    const translated = window.MobibardI18n?.t?.(key, values);
    if (translated != null && String(translated) !== key) return String(translated);
    let message = FALLBACK_MESSAGES[key] || String(key);
    values.forEach((value, index) => { message = message.replaceAll(`{${index}}`, String(value)); });
    return message;
  };
  const { clampInt, formatTime, composeMml, nCodeToMidi } = window.MabiUtils;
  const NOTE_BASE = { c:0, d:2, e:4, f:5, g:7, a:9, b:11 };
  const VALID_LENGTHS = [1, 2, 4, 8, 16, 32, 64];
  const VALID_LENGTH_SET = new Set(VALID_LENGTHS);
  const APPROX_WHOLE_UNITS = 1024;
  const APPROX_MAX_DOTS = 1;
  const approxDurationPlanCache = new Map();
  const EPS = 1e-9;

function parseMabinogiMml(text, options = {}) {
  if (!String(text || "").trim()) throw new Error(tr("mml.err_empty"));
  if (/\[|\]/.test(text)) throw new Error(tr("mml.err_brackets_parts"));
  const partInfos = splitMmlPartsDetailed(text);

  // Shared parser policy: do not impose an application channel/part limit.
  // Apps with a UI/runtime limit (for example Player/Simple) must opt into it.
  const requestedMaxParts = Number(options.maxParts);
  const maxParts = Number.isFinite(requestedMaxParts) && requestedMaxParts > 0
    ? Math.floor(requestedMaxParts)
    : Infinity;
  if (partInfos.length > maxParts) {
    if (maxParts === 6) throw new Error(tr("mml.err_max_parts"));
    throw new Error(`이 앱은 최대 ${maxParts}파트까지 사용할 수 있습니다.`);
  }
  const requestedPad = Number(options.padToParts);
  const padToParts = Number.isFinite(requestedPad) && requestedPad > 0
    ? Math.min(maxParts, Math.floor(requestedPad))
    : 0;
  while (partInfos.length < padToParts) {
    partInfos.push({ text: "", sourceStart: 0, sourceEnd: 0, rawStart: 0, rawEnd: 0 });
  }
  const parsedParts = partInfos.map((p, i) => parseMmlPart(p.text, i, { globalOffset: p.sourceStart }));
  const tempos = [{ beat: 0, bpm: 120, part: -1, order: -1, explicit: false, sourceStart: -1, sourceEnd: -1, globalSourceStart: -1, globalSourceEnd: -1 }];
  for (const p of parsedParts) tempos.push(...p.tempos);
  tempos.sort((a, b) => a.beat - b.beat || a.order - b.order || a.part - b.part);
  for (const t of tempos) {
    if (t.bpm < 32 || t.bpm > 255) throw new Error(tr("mml.err_tempo_range", [t.bpm]));
  }
  return { parts: parsedParts, tempos: normalizeTempoMap(tempos) };
}

function splitMmlParts(text) {
  return splitMmlPartsDetailed(text).map(p => p.text);
}

function splitMmlPartsDetailed(text) {
  const raw = String(text || "");
  let bodyStart = 0;
  const header = raw.match(/^\s*MML\s*@/i);
  if (header) bodyStart = header[0].length;
  let bodyEnd = raw.length;
  const lastSemi = raw.lastIndexOf(";");
  if (lastSemi >= bodyStart) bodyEnd = lastSemi;

  const body = raw.slice(bodyStart, bodyEnd);
  if (body.trim() === "") return [];

  const result = [];
  let partRawStart = bodyStart;
  for (let i = 0; i <= body.length; i++) {
    if (i < body.length && body[i] !== ",") continue;
    const rawEnd = bodyStart + i;
    const rawText = raw.slice(partRawStart, rawEnd);
    const leading = rawText.match(/^\s*/)?.[0].length || 0;
    const trailing = rawText.match(/\s*$/)?.[0].length || 0;
    const sourceStart = partRawStart + leading;
    const sourceEnd = Math.max(sourceStart, rawEnd - trailing);
    result.push({
      text: raw.slice(sourceStart, sourceEnd),
      sourceStart,
      sourceEnd,
      rawStart: partRawStart,
      rawEnd
    });
    partRawStart = rawEnd + 1;
  }
  return result;
}

function parseMmlPart(s, partIndex, options = {}) {
  const globalOffset = Number(options.globalOffset) || 0;
  let i = 0, beat = 0, octave = 4, defaultDuration = 1, volume = 8, order = 0;
  let pendingTie = false;
  let lastTieTarget = null;
  const notes = [];
  const rests = [];
  const tempos = [];
  const makeSourceRange = (start, end) => ({
    start,
    end,
    globalStart: globalOffset + start,
    globalEnd: globalOffset + end
  });
  const readNumber = () => { let start = i; while (i < s.length && /\d/.test(s[i])) i++; return i > start ? Number(s.slice(start, i)) : null; };
  const skipSpace = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const readDots = (base) => { let dur = base, add = base / 2; while (s[i] === ".") { dur += add; add /= 2; i++; } return dur; };
  const readLengthBeats = () => {
    const n = readNumber();
    if (n == null) return readDots(defaultDuration);
    // 비정규 길이(3, 5, 6, 12...)도 편집/재생을 막지 않는다.
    // 0 이하만 실제 길이로 해석할 수 없는 치명적 오류로 유지한다.
    if (!Number.isFinite(n) || n <= 0) throw new Error(tr("mml.err_part_length", [partIndex + 1, n]));
    return readDots(4 / n);
  };
  const readNoteToken = () => {
    skipSpace();
    const tokenStart = i;
    const ch = s[i]?.toLowerCase();
    if (!(ch in NOTE_BASE) && ch !== "r" && ch !== "n") return null;
    if (ch === "r") {
      i++;
      const dur = readLengthBeats();
      return { rest: true, midi: null, dur, sourceRange: makeSourceRange(tokenStart, i) };
    }
    if (ch === "n") {
      i++;
      const num = readNumber();
      if (num == null) throw new Error(tr("mml.err_part_n_required", [partIndex + 1]));
      const dur = readDots(defaultDuration);
      if (num === 0) return { rest: true, midi: null, dur, sourceRange: makeSourceRange(tokenStart, i) };
      // N 코드 기준(o4 c = 48)은 MabiUtils가 정한다. 내부 음높이는 MIDI 번호로 환산한다.
      return { rest: false, midi: clampInt(nCodeToMidi(num), 0, 127), dur, sourceRange: makeSourceRange(tokenStart, i) };
    }
    i++;
    let semitone = NOTE_BASE[ch];
    if (s[i] === "+" || s[i] === "#") { semitone++; i++; }
    else if (s[i] === "-") { semitone--; i++; }
    const midi = (octave + 1) * 12 + semitone;
    const dur = readLengthBeats();
    return { rest: false, midi, dur, sourceRange: makeSourceRange(tokenStart, i) };
  };
  let chainStartMidi = null;
  const applyNoteToken = (token) => {
    if (!token) return;
    let slurred = false;
    if (pendingTie) {
      if (!lastTieTarget) throw new Error(tr("mml.err_part_tie_before", [partIndex + 1]));
      const sameKind = lastTieTarget.rest === token.rest;
      // 쉼표와는 이을 수 없다. 음끼리는 같은 음이면 타이, 다른 음이면 슬러다.
      if (!sameKind || (token.rest && lastTieTarget.midi !== token.midi)) {
        throw new Error(tr("mml.err_part_tie_same", [partIndex + 1]));
      }
      // SLUR_WINDOW_RULE(임시, utils.js 참고): 이어진 음은 옥타브 설정을 무시하고 음 이름만 본다. 그래서 같은 음 이름이면 옥타브가 달라도 타이다.
      if (token.rest || window.MabiUtils.isTiePitch(lastTieTarget.midi, token.midi)) {
        if (lastTieTarget.note) {
          lastTieTarget.note.duration += token.dur;
          lastTieTarget.note.sourceRanges.push(token.sourceRange);
          lastTieTarget.note.sourceStart = Math.min(lastTieTarget.note.sourceStart, token.sourceRange.start);
          lastTieTarget.note.sourceEnd = Math.max(lastTieTarget.note.sourceEnd, token.sourceRange.end);
          lastTieTarget.note.globalSourceStart = Math.min(lastTieTarget.note.globalSourceStart, token.sourceRange.globalStart);
          lastTieTarget.note.globalSourceEnd = Math.max(lastTieTarget.note.globalSourceEnd, token.sourceRange.globalEnd);
        }
        beat += token.dur;
        pendingTie = false;
        return;
      }
      // 음높이가 다른 두 음을 &로 잇는 것은 슬러다(PMD 계열 MML과 같음).
      // 뒤의 음을 새로 울리지 않고 앞 음의 소리에서 음높이만 바꾼다.
      // SLUR_WINDOW_RULE(임시, utils.js 참고): 슬러로 이어진 음은 첫 음 기준 E~D#(12반음) 창 안에서 음 이름만으로 음높이가 정해지고,
      // 볼륨도 첫 음의 것을 그대로 쓴다. 이어진 동안의 O·V 설정은 끝난 뒤부터 적용된다(상태는 그대로 이어서 바뀐다).
      slurred = true;
      pendingTie = false;
      if (chainStartMidi != null) token = { ...token, midi: window.MabiUtils.slurFoldMidi(chainStartMidi, token.midi) };
    }

    if (token.rest) {
      const rest = {
        part: partIndex,
        beat,
        duration: token.dur,
        rest: true,
        midi: null,
        sourceStart: token.sourceRange.start,
        sourceEnd: token.sourceRange.end,
        globalSourceStart: token.sourceRange.globalStart,
        globalSourceEnd: token.sourceRange.globalEnd,
        sourceRanges: [token.sourceRange]
      };
      rests.push(rest);
      beat += token.dur;
      lastTieTarget = { rest: true, midi: null, note: rest };
      return;
    }

    if (token.midi < 0 || token.midi > 127) throw new Error(tr("mml.err_part_pitch_range", [partIndex + 1]));
    const note = {
      part: partIndex,
      beat,
      duration: token.dur,
      midi: token.midi,
      volume: slurred && lastTieTarget?.note && window.MabiUtils.isMabinogiMmlRule() ? lastTieTarget.note.volume : volume,
      sourceStart: token.sourceRange.start,
      sourceEnd: token.sourceRange.end,
      globalSourceStart: token.sourceRange.globalStart,
      globalSourceEnd: token.sourceRange.globalEnd,
      sourceRanges: [token.sourceRange]
    };
    if (slurred) note.slur = true;
    else chainStartMidi = token.midi;
    notes.push(note);
    beat += token.dur;
    lastTieTarget = { rest: false, midi: token.midi, note };
  };

  while (i < s.length) {
    skipSpace();
    if (i >= s.length) break;
    const ch = s[i].toLowerCase();
    if (ch in NOTE_BASE || ch === "r" || ch === "n") {
      const token = readNoteToken();
      applyNoteToken(token);
    } else if (ch === "&") {
      i++;
      if (!lastTieTarget) throw new Error(tr("mml.err_part_tie_before", [partIndex + 1]));
      if (pendingTie) throw new Error(tr("mml.err_part_tie_repeat", [partIndex + 1]));
      pendingTie = true;
    } else if (ch === "t") {
      const tempoStart = i;
      i++;
      const bpm = readNumber();
      if (bpm == null) throw new Error(tr("mml.err_part_t_required", [partIndex + 1]));
      tempos.push({
        beat,
        bpm,
        part: partIndex,
        order: order++,
        explicit: true,
        sourceStart: tempoStart,
        sourceEnd: i,
        globalSourceStart: globalOffset + tempoStart,
        globalSourceEnd: globalOffset + i
      });
    } else if (ch === "o") {
      i++; const v = readNumber(); if (v == null) throw new Error(tr("mml.err_part_o_required", [partIndex + 1]));
      if (v < 0 || v > 9) throw new Error(tr("mml.err_part_o_range", [partIndex + 1, v])); octave = v;
    } else if (ch === "l") {
      i++; const v = readNumber();
      if (v == null || !Number.isFinite(v) || v <= 0) throw new Error(tr("mml.err_part_l_range", [partIndex + 1]));
      defaultDuration = readDots(4 / v);
    } else if (ch === "v") {
      i++; const v = readNumber(); if (v == null) throw new Error(tr("mml.err_part_v_required", [partIndex + 1]));
      if (v < 0 || v > 15) throw new Error(tr("mml.err_part_v_range", [partIndex + 1, v])); volume = v;
    } else if (ch === ">") { i++; octave++; if (octave > 9) throw new Error(tr("mml.err_part_octave_high", [partIndex + 1])); }
    else if (ch === "<") { i++; octave--; if (octave < 0) throw new Error(tr("mml.err_part_octave_low", [partIndex + 1])); }
    else if (ch === ";") { i++; break; }
    else { throw new Error(tr("mml.err_part_unknown_char", [partIndex + 1, s[i]])); }
  }
  if (pendingTie) throw new Error(tr("mml.err_part_tie_after", [partIndex + 1]));
  return { notes, rests, tempos, lengthBeats: beat };
}

function normalizeTempoMap(events) {
  const map = [];
  for (const ev of events) {
    const normalized = {
      beat: Number(ev.beat) || 0,
      bpm: Number(ev.bpm) || 120,
      part: Number.isInteger(ev.part) ? ev.part : -1,
      order: Number.isFinite(ev.order) ? ev.order : -1,
      explicit: Boolean(ev.explicit),
      sourceStart: Number.isFinite(ev.sourceStart) ? ev.sourceStart : -1,
      sourceEnd: Number.isFinite(ev.sourceEnd) ? ev.sourceEnd : -1,
      globalSourceStart: Number.isFinite(ev.globalSourceStart) ? ev.globalSourceStart : -1,
      globalSourceEnd: Number.isFinite(ev.globalSourceEnd) ? ev.globalSourceEnd : -1
    };
    const last = map[map.length - 1];
    if (last && Math.abs(last.beat - normalized.beat) < EPS) map[map.length - 1] = normalized;
    else map.push(normalized);
  }
  if (!map.length || map[0].beat !== 0) {
    map.unshift({ beat: 0, bpm: 120, part: -1, order: -1, explicit: false, sourceStart: -1, sourceEnd: -1, globalSourceStart: -1, globalSourceEnd: -1 });
  }
  return map;
}

function buildSchedule(parsed) {
  const notes = [];
  const rests = [];
  for (const p of parsed.parts) {
    for (const n of p.notes) {
      const start = beatToSeconds(n.beat, parsed.tempos);
      const end = beatToSeconds(n.beat + n.duration, parsed.tempos);
      notes.push({ ...n, start, durationSec: Math.max(0.02, end - start) });
    }
    for (const r of (p.rests || [])) {
      const start = beatToSeconds(r.beat, parsed.tempos);
      const end = beatToSeconds(r.beat + r.duration, parsed.tempos);
      rests.push({ ...r, start, durationSec: Math.max(0, end - start) });
    }
  }
  notes.sort((a, b) => a.start - b.start || a.part - b.part);
  rests.sort((a, b) => a.start - b.start || a.part - b.part);
  const noteLen = notes.reduce((m, n) => Math.max(m, n.start + n.durationSec), 0);
  const partLen = (parsed.parts || []).reduce((m, p) => Math.max(m, beatToSeconds(Number(p.lengthBeats) || 0, parsed.tempos)), 0);
  const len = Math.max(noteLen, partLen);
  const tempoMarkers = buildTempoMarkers(parsed.tempos, len);
  const tempoMap = (parsed.tempos || []).map((tempo) => ({
    beat: Math.max(0, Number(tempo.beat) || 0),
    time: beatToSeconds(Number(tempo.beat) || 0, parsed.tempos),
    bpm: Math.max(1, Number(tempo.bpm) || 120),
    part: Number.isInteger(tempo.part) ? tempo.part : -1,
    explicit: Boolean(tempo.explicit),
    sourceStart: Number.isFinite(tempo.sourceStart) ? tempo.sourceStart : -1,
    sourceEnd: Number.isFinite(tempo.sourceEnd) ? tempo.sourceEnd : -1,
    globalSourceStart: Number.isFinite(tempo.globalSourceStart) ? tempo.globalSourceStart : -1,
    globalSourceEnd: Number.isFinite(tempo.globalSourceEnd) ? tempo.globalSourceEnd : -1
  }));
  return {
    notes,
    rests,
    duration: len,
    tempoMarkers,
    tempoMap,
    summary: tr("mml.estimated_length", [formatTime(len)])
  };
}

function buildTempoMarkers(tempoMap, durationSec) {
  const markers = [];
  if (!Array.isArray(tempoMap) || tempoMap.length === 0 || durationSec <= 0) return markers;

  // 시작 템포도 사용자가 위치를 파악할 수 있도록 표시한다.
  const first = tempoMap[0];
  markers.push(makeTempoMarker(first, 0));

  let previousBpm = first.bpm;
  for (let i = 1; i < tempoMap.length; i++) {
    const cur = tempoMap[i];
    if (cur.bpm === previousBpm) continue;
    previousBpm = cur.bpm;

    const time = beatToSeconds(cur.beat, tempoMap);
    if (time < -EPS || time > durationSec + EPS) continue;
    markers.push(makeTempoMarker(cur, Math.max(0, Math.min(durationSec, time))));
  }
  return markers;
}

function makeTempoMarker(tempo, time) {
  return {
    beat: Math.max(0, Number(tempo?.beat) || 0),
    time: Math.max(0, Number(time) || 0),
    bpm: Math.max(1, Number(tempo?.bpm) || 120),
    part: Number.isInteger(tempo?.part) ? tempo.part : -1,
    explicit: Boolean(tempo?.explicit),
    sourceStart: Number.isFinite(tempo?.sourceStart) ? tempo.sourceStart : -1,
    sourceEnd: Number.isFinite(tempo?.sourceEnd) ? tempo.sourceEnd : -1,
    globalSourceStart: Number.isFinite(tempo?.globalSourceStart) ? tempo.globalSourceStart : -1,
    globalSourceEnd: Number.isFinite(tempo?.globalSourceEnd) ? tempo.globalSourceEnd : -1
  };
}

function beatToSeconds(beat, tempoMap) {
  let sec = 0;
  for (let i = 0; i < tempoMap.length; i++) {
    const cur = tempoMap[i];
    const nextBeat = tempoMap[i + 1]?.beat ?? Infinity;
    if (beat <= cur.beat) break;
    const end = Math.min(beat, nextBeat);
    sec += Math.max(0, end - cur.beat) * 60 / cur.bpm;
    if (beat < nextBeat) break;
  }
  return sec;
}

function isValidLength(n) { return VALID_LENGTH_SET.has(n); }

function analyzeIrregularMmlLengths(text) {
  return rewriteIrregularMmlLengths(text, { convert: false });
}

function normalizeIrregularMmlLengths(text) {
  return rewriteIrregularMmlLengths(text, { convert: true });
}

function rewriteIrregularMmlLengths(text, options = {}) {
  const source = String(text || "");
  const convert = Boolean(options.convert);
  const occurrences = [];
  const denominators = new Set();
  let logicalDefault = makeApproxDuration(4, 0);
  let approximationCarry = 0;
  let i = 0;
  let out = "";

  const record = (kind, denominator, start, end) => {
    const item = { kind, denominator, start, end, text: source.slice(start, end) };
    occurrences.push(item);
    denominators.add(denominator);
    return item;
  };

  while (i < source.length) {
    const tokenStart = i;
    const raw = source[i];
    const lower = raw.toLowerCase();

    if (raw === ",") {
      logicalDefault = makeApproxDuration(4, 0);
      approximationCarry = 0;
      out += raw;
      i++;
      continue;
    }

    if (lower === "l") {
      i++;
      const numberStart = i;
      while (i < source.length && /\d/.test(source[i])) i++;
      const numberText = source.slice(numberStart, i);
      const denominator = numberText ? Number(numberText) : null;
      const dotsStart = i;
      while (source[i] === ".") i++;
      const dots = i - dotsStart;
      const tokenText = source.slice(tokenStart, i);

      if (Number.isInteger(denominator) && denominator > 0) {
        logicalDefault = makeApproxDuration(denominator, dots);
        if (logicalDefault.irregular) {
          record("default", denominator, tokenStart, i);
          if (!convert) out += tokenText;
          continue;
        }
      }
      out += tokenText;
      continue;
    }

    if (lower === "r" || lower in NOTE_BASE) {
      i++;
      if (lower !== "r" && (source[i] === "+" || source[i] === "#" || source[i] === "-")) i++;
      const coreEnd = i;
      const numberStart = i;
      while (i < source.length && /\d/.test(source[i])) i++;
      const numberText = source.slice(numberStart, i);
      const denominator = numberText ? Number(numberText) : null;
      const dotsStart = i;
      while (source[i] === ".") i++;
      const dots = i - dotsStart;
      const tokenText = source.slice(tokenStart, i);
      const core = source.slice(tokenStart, coreEnd);
      const isRest = lower === "r";

      if (Number.isInteger(denominator) && denominator > 0 && makeApproxDuration(denominator, dots).irregular) {
        record(isRest ? "rest" : "note", denominator, tokenStart, i);
        if (convert) {
          const target = makeApproxDuration(denominator, dots).units;
          const rendered = renderApproxOrdinaryToken(core, target + approximationCarry, isRest);
          approximationCarry += target - rendered.units;
          out += rendered.text;
        } else {
          out += tokenText;
        }
        continue;
      }

      if (denominator == null && logicalDefault && !logicalDefault.irregular && dots > 0 && !isOnApproxGrid(applyApproxDots(logicalDefault.units, dots))) {
        // 기본 길이는 표준인데 점이 붙어 64분음표 칸을 벗어나는 경우(l64 다음 c. 등)
        record(isRest ? "rest" : "note", logicalDefault.denominator, tokenStart, i);
        if (convert) {
          const target = applyApproxDots(logicalDefault.units, dots);
          const rendered = renderApproxOrdinaryToken(core, target + approximationCarry, isRest);
          approximationCarry += target - rendered.units;
          out += rendered.text;
        } else out += tokenText;
        continue;
      }

      if (convert && denominator == null && logicalDefault?.irregular) {
        const target = applyApproxDots(logicalDefault.units, dots);
        const rendered = renderApproxOrdinaryToken(core, target + approximationCarry, isRest);
        approximationCarry += target - rendered.units;
        out += rendered.text;
        continue;
      }

      out += tokenText;
      continue;
    }

    if (lower === "n") {
      i++;
      const numberStart = i;
      while (i < source.length && /\d/.test(source[i])) i++;
      const numberText = source.slice(numberStart, i);
      const noteNumber = numberText ? Number(numberText) : null;
      const coreEnd = i;
      const dotsStart = i;
      while (source[i] === ".") i++;
      const dots = i - dotsStart;
      const tokenText = source.slice(tokenStart, i);

      const offGridN = Number.isInteger(noteNumber) && logicalDefault && !logicalDefault.irregular && dots > 0 && !isOnApproxGrid(applyApproxDots(logicalDefault.units, dots));
      if (offGridN) record(noteNumber === 0 ? "rest" : "note", logicalDefault.denominator, tokenStart, i);
      if (convert && Number.isInteger(noteNumber) && (logicalDefault?.irregular || offGridN)) {
        const target = applyApproxDots(logicalDefault.units, dots);
        const rendered = renderApproxNumericToken(source.slice(tokenStart, coreEnd), target + approximationCarry, noteNumber === 0);
        approximationCarry += target - rendered.units;
        out += rendered.text;
      } else {
        out += tokenText;
      }
      continue;
    }

    out += raw;
    i++;
  }

  const values = Array.from(denominators).sort((a, b) => a - b);
  return {
    text: convert ? out : source,
    mml: convert ? out : source,
    changed: convert && out !== source,
    count: occurrences.length,
    occurrences,
    denominators: values
  };
}

function makeApproxDuration(denominator, dots = 0) {
  const base = APPROX_WHOLE_UNITS / denominator;
  return {
    units: applyApproxDots(base, dots),
    // 2의 거듭제곱이 아닌 길이(c38 …)뿐 아니라, 64분음표 칸(16 단위)에 맞지 않는 점 길이(64. 32.. …)도
    // 지원하지 않으므로 비표준으로 보고 누적 보정으로 바꾼다.
    irregular: !isValidLength(denominator) || !isOnApproxGrid(applyApproxDots(base, dots)),
    denominator,
    dots
  };
}

const APPROX_GRID_UNITS = APPROX_WHOLE_UNITS / 64;   // 64분음표
function isOnApproxGrid(units) {
  const q = (Number(units) || 0) / APPROX_GRID_UNITS;
  return Math.abs(q - Math.round(q)) <= 1e-9;
}

function applyApproxDots(base, dots = 0) {
  let total = Number(base) || 0;
  let add = total / 2;
  for (let d = 0; d < dots; d++) {
    total += add;
    add /= 2;
  }
  return total;
}

function getApproxDurationCandidates() {
  if (getApproxDurationCandidates.cache) return getApproxDurationCandidates.cache;
  const map = new Map();
  for (const denominator of VALID_LENGTHS) {
    for (let dots = 0; dots <= APPROX_MAX_DOTS; dots++) {
      const units = applyApproxDots(APPROX_WHOLE_UNITS / denominator, dots);
      if (!Number.isFinite(units) || Math.abs(units - Math.round(units)) > EPS) continue;
      if (!isOnApproxGrid(units)) continue;   // 64. 같은 64분음표 칸 밖 길이는 만들지 않는다
      const rounded = Math.round(units);
      const suffix = `${denominator}${".".repeat(dots)}`;
      const old = map.get(rounded);
      if (!old || suffix.length < old.suffix.length || (suffix.length === old.suffix.length && suffix < old.suffix)) {
        map.set(rounded, { units: rounded, denominator, dots, suffix });
      }
    }
  }
  getApproxDurationCandidates.cache = Array.from(map.values())
    .sort((a, b) => a.units - b.units || a.suffix.length - b.suffix.length || a.suffix.localeCompare(b.suffix));
  return getApproxDurationCandidates.cache;
}

function chooseApproxDurationPlan(targetUnits, tokenCost = 2) {
  const target = Math.max(0, Number(targetUnits) || 0);
  const cacheKey = `${Math.round(target * 1e6)}|${tokenCost}`;
  if (approxDurationPlanCache.has(cacheKey)) return approxDurationPlanCache.get(cacheKey);
  const candidates = getApproxDurationCandidates();
  const minUnit = Math.min(...candidates.map(item => item.units));
  const maxSearch = Math.max(minUnit, Math.ceil(target) + 96);
  const dp = Array(maxSearch + 1).fill(null);
  dp[0] = { cost: 0, pieces: [] };

  for (let units = 1; units <= maxSearch; units++) {
    let best = null;
    for (const candidate of candidates) {
      if (candidate.units > units) break;
      const prev = dp[units - candidate.units];
      if (!prev) continue;
      const state = {
        cost: prev.cost + candidate.suffix.length + tokenCost,
        pieces: [...prev.pieces, candidate]
      };
      if (!best || state.cost < best.cost ||
          (state.cost === best.cost && state.pieces.length < best.pieces.length) ||
          (state.cost === best.cost && state.pieces.length === best.pieces.length && approxPieceKey(state.pieces) < approxPieceKey(best.pieces))) {
        best = state;
      }
    }
    dp[units] = best;
  }

  let chosen = null;
  for (let units = minUnit; units <= maxSearch; units++) {
    const state = dp[units];
    if (!state) continue;
    const error = Math.abs(units - target);
    if (!chosen || error < chosen.error - EPS ||
        (Math.abs(error - chosen.error) <= EPS && state.cost < chosen.state.cost) ||
        (Math.abs(error - chosen.error) <= EPS && state.cost === chosen.state.cost && state.pieces.length < chosen.state.pieces.length) ||
        (Math.abs(error - chosen.error) <= EPS && state.cost === chosen.state.cost && state.pieces.length === chosen.state.pieces.length && units < chosen.units)) {
      chosen = { units, error, state };
    }
  }

  if (chosen?.state?.pieces?.length) {
    const plan = { pieces: chosen.state.pieces, units: chosen.units, error: chosen.error };
    approxDurationPlanCache.set(cacheKey, plan);
    return plan;
  }
  const fallback = { units: 16, denominator: 64, dots: 0, suffix: "64" };
  const plan = { pieces: [fallback], units: fallback.units, error: Math.abs(fallback.units - target) };
  approxDurationPlanCache.set(cacheKey, plan);
  return plan;
}

function approxPieceKey(pieces) {
  return pieces.map(item => item.suffix).join("|");
}

function renderApproxOrdinaryToken(core, targetUnits, isRest) {
  const plan = chooseApproxDurationPlan(targetUnits, isRest ? 1 : Math.max(2, String(core || "c").length + 1));
  const rendered = plan.pieces.map(piece => `${core}${piece.suffix}`);
  return { text: isRest ? rendered.join("") : rendered.join("&"), units: plan.units };
}

function renderApproxNumericToken(core, targetUnits, isRest) {
  if (isRest) {
    const plan = chooseApproxDurationPlan(targetUnits, 1);
    return { text: plan.pieces.map(piece => `r${piece.suffix}`).join(""), units: plan.units };
  }
  const plan = chooseApproxDurationPlan(targetUnits, Math.max(4, String(core || "n60").length + 3));
  return { text: plan.pieces.map(piece => `L${piece.suffix}${core}`).join("&"), units: plan.units };
}


// "노트 재계산" for a tempo change done directly in MML text (Player).
// `text` already carries the new tempo. The span [startBeat, next tempo) is rescaled by
// toBpm / fromBpm so the notes keep (about) the same real length; everything after the span
// moves with it because each part is sequential. Only the length tokens inside the span are
// rewritten (in place, the rest of the text is untouched). Positions are rounded to 1/16 beat
// relative to the span start; leftover rendering error is carried to the next token of the part.
function rescaleMmlTempoSegment(text, options = {}) {
  const source = String(text || "");
  const fromBpm = Number(options.fromBpm);
  const toBpm = Number(options.toBpm);
  const start = Math.max(0, Number(options.startBeat) || 0);
  const result = { mml: source, changed: false, changedNotes: 0, delta: 0, endBeat: Infinity, maxErrorMs: null };
  if (!(fromBpm > 0) || !(toBpm > 0) || Math.abs(fromBpm - toBpm) < EPS || !source.trim()) return result;

  const unit = 1 / 16;
  const ratio = toBpm / fromBpm;
  const before = parseMabinogiMml(source);
  const next = before.tempos.find(tempo => tempo.beat > start + 1e-7);
  const end = next ? next.beat : Infinity;
  const scale = length => Math.round((length * ratio) / unit) * unit;
  const delta = Number.isFinite(end) ? scale(end - start) - (end - start) : 0;
  const map = beat => {
    if (beat <= start + 1e-9) return beat;
    if (beat < end - 1e-9) return start + scale(beat - start);
    return beat + delta;
  };
  const UNITS_PER_BEAT = APPROX_WHOLE_UNITS / 4;

  const parts = splitMmlPartsDetailed(source);
  const edits = [];
  let changedNotes = 0;
  for (const part of parts) {
    const s = part.text;
    let i = 0;
    let beat = 0;
    let defaultBeats = 1;
    let defaultText = "L4";
    let carry = 0;
    const readNumber = () => { const from = i; while (i < s.length && /\d/.test(s[i])) i++; return i > from ? Number(s.slice(from, i)) : null; };
    const readDots = base => { let dur = base, add = base / 2; while (s[i] === ".") { dur += add; add /= 2; i++; } return dur; };
    while (i < s.length) {
      const tokenStart = i;
      const ch = s[i].toLowerCase();
      let token = null;
      if (ch in NOTE_BASE || ch === "r") {
        i++;
        if (ch !== "r" && (s[i] === "+" || s[i] === "#" || s[i] === "-")) i++;
        const core = s.slice(tokenStart, i);
        const n = readNumber();
        const dur = n == null ? readDots(defaultBeats) : (n > 0 ? readDots(4 / n) : 0);
        token = { kind: "ordinary", core, rest: ch === "r", dur };
      } else if (ch === "n") {
        i++;
        const num = readNumber();
        const core = s.slice(tokenStart, i);
        const dur = readDots(defaultBeats);
        token = { kind: "numeric", core, rest: num === 0, dur };
      } else if (ch === "l") {
        i++;
        const n = readNumber();
        if (n != null && n > 0) {
          defaultBeats = readDots(4 / n);
          defaultText = s.slice(tokenStart, i);
        }
        continue;
      } else if (ch === "t" || ch === "o" || ch === "v") {
        i++;
        readNumber();
        continue;
      } else {
        i++;
        continue;
      }
      const tokenEnd = i;
      const oldStart = beat;
      const oldEnd = beat + token.dur;
      beat = oldEnd;
      if (oldEnd <= start + 1e-9 || oldStart >= end - 1e-9) {
        if (oldStart >= end - 1e-9) carry = 0;
        continue;
      }
      const ideal = (map(oldEnd) - map(oldStart)) * UNITS_PER_BEAT;
      const oldUnits = token.dur * UNITS_PER_BEAT;
      if (Math.abs(ideal + carry - oldUnits) < 1e-6) { carry += ideal - oldUnits; continue; }
      const rendered = token.kind === "ordinary"
        ? renderApproxOrdinaryToken(token.core, Math.max(1, ideal + carry), token.rest)
        : renderApproxNumericToken(token.core, Math.max(1, ideal + carry), token.rest);
      carry += ideal - rendered.units;
      // Numeric notes change the default length to get theirs; put the part's default back.
      const textOut = token.kind === "numeric" && !token.rest ? `${rendered.text}${defaultText}` : rendered.text;
      edits.push({ start: part.sourceStart + tokenStart, end: part.sourceStart + tokenEnd, text: textOut });
      if (!token.rest) changedNotes += 1;
    }
  }
  if (!edits.length) return { ...result, delta, endBeat: end };

  let out = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, edit.start)}${edit.text}${out.slice(edit.end)}`;
  }

  // Largest timing difference of any note start/end against the old timing (old tempo map =
  // the input map with the edited tempo set back to fromBpm).
  let maxErrorMs = null;
  try {
    const after = parseMabinogiMml(out);
    const oldMap = before.tempos.map(tempo => ({ ...tempo }));
    let editedIndex = -1;
    oldMap.forEach((tempo, index) => { if (tempo.beat <= start + 1e-7) editedIndex = index; });
    if (editedIndex >= 0) oldMap[editedIndex].bpm = fromBpm;
    maxErrorMs = 0;
    before.parts.forEach((part, partIndex) => {
      const nextNotes = after.parts[partIndex]?.notes || [];
      if (nextNotes.length !== part.notes.length) { maxErrorMs = null; return; }
      part.notes.forEach((note, noteIndex) => {
        if (maxErrorMs == null) return;
        const moved = nextNotes[noteIndex];
        const startError = Math.abs(beatToSeconds(note.beat, oldMap) - beatToSeconds(moved.beat, after.tempos));
        const endError = Math.abs(beatToSeconds(note.beat + note.duration, oldMap) - beatToSeconds(moved.beat + moved.duration, after.tempos));
        maxErrorMs = Math.max(maxErrorMs, startError * 1000, endError * 1000);
      });
    });
  } catch (_) {
    maxErrorMs = null;
  }
  return { mml: out, changed: out !== source, changedNotes, delta, endBeat: end, maxErrorMs };
}




  window.MabiMml = Object.freeze({ version: "5.2.0", parseMabinogiMml, rescaleMmlTempoSegment, splitMmlParts, splitMmlPartsDetailed, parseMmlPart, buildSchedule, beatToSeconds, composeMml, analyzeIrregularMmlLengths, normalizeIrregularMmlLengths });
})();
