(() => {
  "use strict";

  // 확장 채널(Player 12채널): 악보 한 장은 6채널. 6채널 묶음마다 첫 채널(0·6번)이 그 악보의 템포를 갖는다.
  const SCORE_PARTS = 6;
  const MAX_PART_COUNT = 12;
  const isScoreHead = index => Number(index) % SCORE_PARTS === 0;

  const tr = (key, values = []) => window.MobibardI18n?.t?.(key, values) || String(key);
  const clamp = window.MabiUtils?.clampInt;
  const composeMml = window.MabiUtils?.composeMml;
  if (!clamp || !composeMml) throw new Error("utils.js must be loaded before mml-optimizer.js");

  const NOTE_BASE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const NOTE_NAMES = ["c", "c+", "d", "d+", "e", "f", "f+", "g", "g+", "a", "a+", "b"];
  const MabiTime = window.MabiTime;
  if (!MabiTime) throw new Error("mml-time.js must be loaded before mml-optimizer.js");
  // 일반 길이 1~64와 셋잇단 3 · 6 · 12 · 24 · 48(공용 MabiTime)
  const VALID_LENGTHS = MabiTime.VALID_LENGTHS;
  const STRAIGHT_LENGTHS = MabiTime.STRAIGHT_LENGTHS;
  const DEFAULT_TEMPO = 120;
  const DEFAULT_VOLUME = 8;
  const DEFAULT_OCTAVE = 4;
  const DEFAULT_LENGTH = 4;
  // whole note = 3072 units = 192 cells x 16. Triplet lengths (L3 · 6 · 12 · 24 · 48) are integer too.
  const WHOLE_UNITS = MabiTime.CELLS_PER_WHOLE * 16;
  const CELL_UNITS = WHOLE_UNITS / MabiTime.CELLS_PER_WHOLE;
  const EPS = 1e-9;

  const L_STATES = VALID_LENGTHS.map(denom => ({ label: String(denom), units: durationUnits(denom, 0), triplet: MabiTime.isTripletLength(denom) }));
  const STRAIGHT_L_STATES = L_STATES.filter(state => !state.triplet);
  const durationCandidateCache = new Map();
  const noteDurationCache = new Map();
  const restDurationCache = new Map();
  const durationPlanCache = new Map();

  const isUsableInputLength = value => Number.isInteger(value) && value > 0;
  // Optimizer rendering is integer-unit based. Irregular source lengths are accepted and
  // quantized here so editing tools remain usable even when their exact rhythm cannot be preserved.
  const quantizeInputDurationUnits = value => {
    const raw = Number(value) || 0;
    // 비정규 길이는 가장 가까운 "쓸 수 있는 칸 수"(64분음표 3칸 이상, 1 · 2 · 5칸 제외)로 맞춰
    // 후속 렌더러가 반드시 표준 길이로 출력할 수 있게 한다.
    return MabiTime.nearestWritableCells(raw / CELL_UNITS, { minimum: MabiTime.MIN_NOTE_CELLS }) * CELL_UNITS;
  };
  // 자르기 · 앞 공백 · 쪽 나누기 등으로 생긴 쓸 수 없는 길이(1 · 2 · 5칸)를 가장 가까운 길이로 바꾸고,
  // 차이는 다음 음 · 쉼표로 넘긴다(공용 MabiTime 길이 쓰기 규칙). 원래 목록은 건드리지 않는다.
  function ensureWritableDurations(events) {
    const list = events || [];
    const ok = ev => !(ev.type === "note" || ev.type === "rest") || (ev.type === "note"
      ? MabiTime.isWritableNoteCells(ev.duration / CELL_UNITS)
      : MabiTime.isWritableCells(ev.duration / CELL_UNITS));
    if (list.every(ok)) return list;
    const writer = MabiTime.createLengthWriter();
    return list.map(ev => {
      if (ev.type !== "note" && ev.type !== "rest") return ev;
      const taken = writer.take(Math.round(ev.duration / CELL_UNITS), { note: ev.type === "note" });
      return taken.cells * CELL_UNITS === ev.duration ? ev : { ...ev, duration: taken.cells * CELL_UNITS };
    }).filter(ev => !(ev.type === "rest" && !(ev.duration > 0)));
  }
  // 첫 L 후보: 셋잇단 길이가 있는 채널만 셋잇단 L도 따져 본다(계산을 줄인다).
  function initialLStatesFor(events) {
    const hasTriplet = (events || []).some(ev => (ev.type === "note" || ev.type === "rest") && Math.round(ev.duration / CELL_UNITS) % 3 !== 0);
    return hasTriplet ? L_STATES : STRAIGHT_L_STATES;
  }

  function optimizeMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const hasAnyContent = parsedParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());

    const outputParts = [];
    for (let i = 0; i < partCount; i++) {
      let events = parsedParts[i].events;
      if (isScoreHead(i)) events = injectTempoEvents(events, tempoMap);
      outputParts.push(renderPart(events, {
        isMelody: isScoreHead(i),
        startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO,
        tempoMap,
        forceHeader: isScoreHead(i) && hasAnyContent,
        partIndex: i
      }));
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return { mml, parts: outputParts, before, after, saved: before - after, tempoMap };
  }

  // V0(소리 없는) 음 지우기: 최종 복사 · 내보내기에서만 쓴다. 편집 중에는 볼륨을 올리면 소리가 날 수 있으므로 지우지 않는다.
  // 음 자리를 같은 길이의 쉼표로 바꾸고, V0 음뒤에 남은 끝 쉼표는 없앤다. V0 음이 없는 채널은 원본 그대로 둔다.
  // (슬러로 이어진 음은 읽을 때 이미 첫 음의 볼륨을 받으므로, 마비노기 규칙에서는 V0에 이어진 음도 함께 지워진다.)
  function silentEventsToRests(events) {
    let removed = 0;
    let previousSilent = false;
    let out = events.map(ev => {
      if (ev.type !== "note") { previousSilent = false; return ev; }
      if (clamp(ev.volume, 0, 15) <= 0) {
        removed++;
        previousSilent = true;
        const rest = { ...ev, type: "rest", silentRest: true };
        delete rest.midi; delete rest.volume; delete rest.slurFromPrev;
        return rest;
      }
      const next = previousSilent && ev.slurFromPrev ? { ...ev, slurFromPrev: false } : ev;
      previousSilent = false;
      return next;
    });
    if (removed) {
      let end = out.length;
      while (end > 0 && out[end - 1].type === "rest") end--;
      if (out.slice(end).some(ev => ev.silentRest)) out = out.slice(0, end);
    }
    return { events: out, removed };
  }

  function removeSilentNotesMml(text, options = {}) {
    const source = String(text || "");
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || Math.max(6, splitMmlPartsStrict(source).length)));
    const sourceParts = splitMmlPartsStrict(source).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");
    if (!/v\s*0*0(?!\d)/i.test(source)) return { mml: source, parts: sourceParts, removed: 0 };
    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const hasAnyContent = parsedParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());
    const cleaned = parsedParts.map(p => silentEventsToRests(p.events));
    const removed = cleaned.reduce((sum, item) => sum + item.removed, 0);
    if (!removed) return { mml: source, parts: sourceParts, removed: 0 };
    const tempoOutsideFirst = parsedParts.some((p, index) => index > 0 && p.tempos.length);
    const outputParts = sourceParts.slice();
    for (let i = 0; i < partCount; i++) {
      if (!cleaned[i].removed && !(tempoOutsideFirst && (isScoreHead(i) || parsedParts[i].tempos.length))) continue;
      let events = mergeAdjacentRests(cleaned[i].events);
      if (isScoreHead(i)) events = injectTempoEvents(events, tempoMap);
      outputParts[i] = renderPart(events, { isMelody: isScoreHead(i), startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO, tempoMap, forceHeader: isScoreHead(i) && hasAnyContent, partIndex: i });
    }
    return { mml: composeMml(outputParts, { preserveEmpty: true, partCount }), parts: outputParts, removed };
  }

  // 슬러 규칙 적용(마비노기 규칙일 때만): 붙여넣은 원본에 &가 있어도, 슬러 창(SLUR_WINDOW_RULE)이나 MABI_MAX_SUSTAIN(3초 · 50%)
  // 때문에 실제로는 이어지지 않는 음이 있는 채널만 다시 써서 그 자리를 새로 울리는 음으로 바꾼다. 해당 없는 채널은 원본 그대로 둔다.
  // 템포가 첫 채널이 아닌 곳에 있으면 템포를 잃지 않도록 모든 채널을 함께 다시 쓴다.
  function applySlurRulesMml(text, options = {}) {
    const source = String(text || "");
    if (!window.MabiUtils?.isMabinogiMmlRule?.()) return { mml: source, broken: 0 };
    // 채널 수를 받지 못하면 원본의 채널 수를 그대로 쓴다(기본 6으로 자르면 병렬 악보의 악보 B 채널이 사라진다).
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || Math.max(6, splitMmlPartsStrict(source).length)));
    const sourceParts = splitMmlPartsStrict(source).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");
    const parsedParts = sourceParts.map((part, index) => parsePart(part, index));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const startTempo = tempoMap[0]?.bpm || DEFAULT_TEMPO;
    // options.maxSeconds: 슬러 탐색 시간(초, 0.1~3). 숫자 하나면 모든 채널, 배열이면 채널별. 없으면 MABI_MAX_SUSTAIN(3초).
    const secondsFor = index => normalizeSlurWindowSeconds(Array.isArray(options.maxSeconds) ? options.maxSeconds[index] : options.maxSeconds);
    const brokenByPart = parsedParts.map((p, partIndex) => {
      if (!p.events.some(ev => ev.slurFromPrev)) return 0;
      const kinds = computeChainKinds(p.events, tempoMap, startTempo, secondsFor(partIndex));
      let count = 0;
      // 끊긴 자리는 &를 지운 음으로 바꿔 둔다(다시 그릴 때 기본 3초로 판단해 되살아나지 않도록).
      p.events = p.events.map((ev, index) => {
        if (ev.type === "note" && ev.slurFromPrev && !kinds[index]) { count++; return { ...ev, slurFromPrev: false }; }
        return ev;
      });
      return count;
    });
    const broken = brokenByPart.reduce((sum, value) => sum + value, 0);
    if (!broken) return { mml: source, broken: 0 };
    const tempoOutsideFirst = parsedParts.some((p, index) => index > 0 && p.tempos.length);
    const hasAnyContent = parsedParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());
    const outputParts = sourceParts.slice();
    for (let i = 0; i < partCount; i++) {
      if (!brokenByPart[i] && !(tempoOutsideFirst && (isScoreHead(i) || parsedParts[i].tempos.length))) continue;
      let events = parsedParts[i].events;
      if (isScoreHead(i)) events = injectTempoEvents(events, tempoMap);
      outputParts[i] = renderPart(events, { isMelody: isScoreHead(i), startTempo, tempoMap, forceHeader: isScoreHead(i) && hasAnyContent, partIndex: i });
    }
    return { mml: composeMml(outputParts, { preserveEmpty: true, partCount }), broken };
  }

  // 슬러 탐색 시간(초): 0.1~3, 0.1초 단위. 값이 없거나 잘못되면 MABI_MAX_SUSTAIN(3초).
  function normalizeSlurWindowSeconds(value) {
    const max = Number(window.MabiUtils?.MABI_MAX_SUSTAIN_SECONDS) || 3;
    const raw = Number(value);
    if (value == null || value === "" || !Number.isFinite(raw)) return max;
    return Math.max(0.1, Math.min(max, Math.round(raw * 10) / 10));
  }

  function normalizeGenerationStrength(value) {
    const raw = String(value || "normal").trim().toLowerCase();
    return ["light", "normal", "strong"].includes(raw) ? raw : "normal";
  }



  function medianNumber(values, fallback = 0) {
    const sorted = Array.from(values || []).filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return fallback;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }



  // ---------------------------------------------------------------- 볼륨 생성 (v2)
  // 1) 모든 채널의 노트로 박자(3/4·4/4)와 마디 시작 위치를 추정한다. 앞쪽 공백이 마디 단위가 아니어도 강박이 맞는다.
  // 2) 마디별 에너지(노트 밀도·연주 채널 수·음높이)를 모든 채널 공통으로 계산해 구간 단위 셈여림을 만든다.
  // 3) 채널별로 프레이즈 곡선·박자 강세·당김음·음 길이·선율 윤곽을 더해 연속값 목표를 만든다.
  // 4) 기준 볼륨(중앙값)을 유지하도록 맞추고, 히스테리시스로 V 명령 수를 줄여 정수 볼륨으로 바꾼다.
  const DYNAMICS_GENRES = ["pop", "jazz", "ballad", "bossa", "rock", "funk", "classical"];
  const DYNAMICS_PROFILES = {
    //            박자 강세(4/4)                3/4      8분 엇박 16분 엇박 당김음 구간  프레이즈 길이  음높이 밀도
    pop:       { beat: [1.00, -0.25, 0.50, -0.20], beat3: [1.00, -0.25, -0.15], off8: 0.10, off16: -0.15, sync: 0.35, macro: 0.70, phrase: 0.70, length: 0.35, pitch: 0.25, density: 0.30 },
    jazz:      { beat: [0.20, 0.35, 0.10, 0.40],   beat3: [0.30, 0.20, 0.30],    off8: 0.55, off16: -0.05, sync: 0.60, macro: 0.60, phrase: 0.55, length: 0.30, pitch: 0.25, density: 0.25 },
    ballad:    { beat: [0.55, -0.15, 0.25, -0.15], beat3: [0.60, -0.15, -0.10], off8: 0.00, off16: -0.20, sync: 0.20, macro: 1.00, phrase: 1.05, length: 0.60, pitch: 0.40, density: 0.35 },
    bossa:     { beat: [0.50, 0.05, 0.25, 0.10],   beat3: [0.50, 0.05, 0.10],    off8: 0.40, off16: -0.05, sync: 0.45, macro: 0.50, phrase: 0.50, length: 0.25, pitch: 0.15, density: 0.25 },
    rock:      { beat: [1.00, 0.10, 0.85, 0.10],   beat3: [1.00, 0.10, 0.10],    off8: 0.05, off16: -0.15, sync: 0.30, macro: 0.55, phrase: 0.40, length: 0.20, pitch: 0.15, density: 0.20 },
    funk:      { beat: [0.55, -0.10, 0.25, -0.10], beat3: [0.55, -0.10, -0.10], off8: 0.30, off16: 0.55,  sync: 0.55, macro: 0.40, phrase: 0.35, length: 0.10, pitch: 0.10, density: 0.15 },
    classical: { beat: [0.80, -0.25, 0.35, -0.20], beat3: [0.85, -0.25, -0.15], off8: 0.00, off16: -0.15, sync: 0.25, macro: 1.10, phrase: 1.10, length: 0.65, pitch: 0.50, density: 0.35 }
  };
  // 강약: 점수 배율, 기준 볼륨 위/아래로 허용하는 폭, 같은 볼륨을 유지할 최소 노트 수, 바꿀 때 필요한 차이(히스테리시스).
  const DYNAMICS_STRENGTHS = {
    light:  { gain: 1.0, spanUp: 2, spanDown: 2, minHold: 3, hysteresis: 0.85 },
    normal: { gain: 1.7, spanUp: 3, spanDown: 3, minHold: 2, hysteresis: 0.75 },
    strong: { gain: 2.6, spanUp: 4, spanDown: 5, minHold: 1, hysteresis: 0.65 }
  };

  function generateDynamicsMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const genre = String(options.genre || "pop").trim().toLowerCase();
    if (!DYNAMICS_GENRES.includes(genre)) throw new Error(tr("vol.err_genre"));
    const strength = normalizeGenerationStrength(options.strength);
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");
    const targetPartIndexes = normalizeTargetPartIndexes(options, partCount);
    const outputParts = [...sourceParts];
    const partResults = [];
    let generatedCommands = 0;
    let changedNotes = 0;
    let processedPartCount = 0;
    let skippedExpressivePartCount = 0;
    let existingExpressivePartCount = 0;

    // 대상 채널은 파싱 오류를 그대로 알리고, 대상이 아닌 채널은 박자·구간 분석에만 쓰므로 실패해도 건너뛴다.
    const scannedParts = sourceParts.map((part, partIndex) => {
      const selected = targetPartIndexes == null || targetPartIndexes.has(partIndex);
      if (selected) return scanPartForDynamics(part, partIndex);
      try { return scanPartForDynamics(part, partIndex); } catch (_) { return null; }
    });
    const context = analyzeDynamicsContext(scannedParts);

    for (let partIndex = 0; partIndex < partCount; partIndex++) {
      const selected = targetPartIndexes == null || targetPartIndexes.has(partIndex);
      if (!selected) {
        partResults.push({ partIndex, status: "unselected", generatedCommands: 0, changedNotes: 0 });
        continue;
      }

      const scanned = scannedParts[partIndex];
      const soundingNotes = scanned.notes.filter(note => note.volume > 0);
      if (soundingNotes.length < 2) {
        partResults.push({ partIndex, status: "no_notes", generatedCommands: 0, changedNotes: 0 });
        continue;
      }

      const distinctVolumes = [...new Set(soundingNotes.map(note => clamp(note.volume, 2, 15)))];
      const minVolume = Math.min(...distinctVolumes);
      const maxVolume = Math.max(...distinctVolumes);
      const volumeRange = maxVolume - minVolume;
      const hasExistingExpression = distinctVolumes.length >= 3 || volumeRange >= 2;
      if (hasExistingExpression) existingExpressivePartCount++;
      if (hasExistingExpression && options.overwriteExisting !== true) {
        skippedExpressivePartCount++;
        partResults.push({
          partIndex,
          status: "existing_expression",
          generatedCommands: 0,
          changedNotes: 0,
          distinctVolumeCount: distinctVolumes.length,
          minVolume,
          maxVolume,
          volumeRange,
          matchedConditions: [
            ...(distinctVolumes.length >= 3 ? ["distinct_values"] : []),
            ...(volumeRange >= 2 ? ["volume_range"] : [])
          ]
        });
        continue;
      }

      const generated = buildDynamicsTargets(scanned.notes, {
        genre,
        strength,
        partIndex,
        context,
        baseVolume: clamp(Math.round(medianNumber(soundingNotes.map(note => note.volume), DEFAULT_VOLUME)), 2, 15)
      });
      const rewritten = rewritePartWithDynamics(sourceParts[partIndex], scanned, generated.targets);
      outputParts[partIndex] = rewritten.part;
      generatedCommands += rewritten.generatedCommands;
      changedNotes += generated.changedNotes;
      processedPartCount++;
      partResults.push({
        partIndex,
        status: "generated",
        generatedCommands: rewritten.generatedCommands,
        changedNotes: generated.changedNotes,
        baseVolume: generated.baseVolume,
        minVolume: generated.minVolume,
        maxVolume: generated.maxVolume
      });
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      genre,
      strength,
      meter: { beatsPerBar: context.beatsPerBar, phaseUnits: context.phase, confident: context.confident },
      generatedCommands,
      changedNotes,
      processedPartCount,
      skippedExpressivePartCount,
      existingExpressivePartCount,
      partResults
    };
  }

  // 모든 채널의 노트로 박자·마디 위치·마디별 에너지를 구한다.
  function analyzeDynamicsContext(scannedParts) {
    const q = durationUnits(4, 0);
    const s16 = durationUnits(16, 0);
    const onsets = [];
    let firstStart = Infinity;
    for (const part of scannedParts) {
      for (const note of part?.notes || []) {
        if (!(note.volume > 0)) continue;
        onsets.push(note);
        if (note.start < firstStart) firstStart = note.start;
      }
    }
    const fallback = { beatsPerBar: 4, bar: 4 * q, phase: 0, confident: false, barEnergy: [] };
    if (onsets.length < 8) return withBarEnergy(fallback, scannedParts);

    // 길게 울리는 음, 여러 채널이 같이 시작하는 자리, 가장 낮은 채널(베이스)이 들어오는 자리가 강박일 가능성이 높다.
    // 곡의 첫 음도 강박으로 본다. (왈츠처럼 매 박 음이 있어도 베이스가 1박에만 들어오면 3박자로 잡힌다.)
    let bassPart = null;
    let bassMedian = Infinity;
    for (const part of scannedParts) {
      const pitches = (part?.notes || []).filter(note => note.volume > 0).map(note => note.midi);
      if (pitches.length < 8) continue;
      const median = medianNumber(pitches, 60);
      if (median < bassMedian) { bassMedian = median; bassPart = part; }
    }
    const weightAt = new Map();
    for (const part of scannedParts) {
      const bassBonus = part && part === bassPart && scannedParts.filter(Boolean).length > 1 ? 2 : 0;
      for (const note of part?.notes || []) {
        if (!(note.volume > 0)) continue;
        const grid = Math.round(note.start / s16);
        const weight = 0.5 + Math.min(note.duration / q, 2) * 0.5 + bassBonus + (note.start === firstStart ? 2 : 0);
        weightAt.set(grid, (weightAt.get(grid) || 0) + weight);
      }
    }
    // 4분음표 안의 위치(16분 단위 0~3) 중 무게가 가장 큰 곳을 박 위치로 본다(대부분 0).
    const subWeights = [0, 0, 0, 0];
    for (const [grid, weight] of weightAt) subWeights[((grid % 4) + 4) % 4] += weight;
    const subPhase = subWeights.indexOf(Math.max(...subWeights));

    let best = null;
    for (const beatsPerBar of [4, 3]) {
      const sums = new Array(beatsPerBar).fill(0);
      for (const [grid, weight] of weightAt) {
        const rel = grid - subPhase;
        if (((rel % 4) + 4) % 4 !== 0) continue;
        sums[(((rel / 4) % beatsPerBar) + beatsPerBar) % beatsPerBar] += weight;
      }
      const mean = sums.reduce((a, b) => a + b, 0) / beatsPerBar || 1;
      const firstBeat = ((Math.round(firstStart / s16) - subPhase) / 4);
      const firstIndex = ((Math.round(firstBeat) % beatsPerBar) + beatsPerBar) % beatsPerBar;
      let top = 0;
      for (let k = 1; k < beatsPerBar; k++) if (sums[k] > sums[top]) top = k;
      // 첫 음 위치가 거의 같은 무게면 첫 음 쪽을 마디 시작으로 둔다.
      const downbeat = sums[firstIndex] >= sums[top] * 0.9 ? firstIndex : top;
      const salience = sums[downbeat] / mean;
      const candidate = { beatsPerBar, downbeat, salience };
      if (!best) best = candidate;
      else if (beatsPerBar === 3 && candidate.salience > best.salience * 1.15 && candidate.salience >= 1.35) best = candidate;
    }
    const bar = best.beatsPerBar * q;
    const phase = (((subPhase * s16 + best.downbeat * q) % bar) + bar) % bar;
    return withBarEnergy({ beatsPerBar: best.beatsPerBar, bar, phase, confident: best.salience >= 1.25, barEnergy: [] }, scannedParts);
  }

  // 마디별 에너지: 노트 시작 수, 연주 중인 채널 수, 평균 음높이를 순위로 정규화해 -1~1, 앞뒤 2마디로 부드럽게.
  function withBarEnergy(context, scannedParts) {
    const { bar, phase } = context;
    const stats = [];
    const statAt = index => {
      while (stats.length <= index) stats.push({ onsets: 0, parts: new Set(), pitchSum: 0, sounding: 0 });
      return stats[index];
    };
    scannedParts.forEach((part, partIndex) => {
      for (const note of part?.notes || []) {
        if (!(note.volume > 0)) continue;
        const index = Math.max(0, Math.floor((note.start - phase) / bar) + (phase > 0 ? 1 : 0));
        const stat = statAt(index);
        stat.onsets++;
        stat.parts.add(partIndex);
        stat.pitchSum += note.midi;
        stat.sounding += note.duration;
      }
    });
    if (stats.length < 4) return { ...context, barEnergy: stats.map(() => 0) };
    const active = stats.map((stat, index) => ({ index, stat })).filter(item => item.stat.onsets > 0);
    const rankOf = values => {
      const order = values.map((value, i) => [value, i]).sort((a, b) => a[0] - b[0]);
      const ranks = new Array(values.length);
      order.forEach(([, i], r) => { ranks[i] = values.length > 1 ? r / (values.length - 1) : 0.5; });
      return ranks;
    };
    const density = rankOf(active.map(item => item.stat.onsets));
    const parts = rankOf(active.map(item => item.stat.parts.size));
    const pitch = rankOf(active.map(item => item.stat.pitchSum / item.stat.onsets));
    const raw = new Array(stats.length).fill(-1);
    active.forEach((item, i) => { raw[item.index] = (0.5 * density[i] + 0.3 * parts[i] + 0.2 * pitch[i]) * 2 - 1; });
    const barEnergy = raw.map((_, index) => {
      let sum = 0;
      let weight = 0;
      for (let k = -2; k <= 2; k++) {
        const value = raw[index + k];
        if (value == null) continue;
        const w = 3 - Math.abs(k);
        sum += value * w;
        weight += w;
      }
      return weight ? sum / weight : 0;
    });
    return { ...context, barEnergy };
  }

  function scanPartForDynamics(input, partIndex) {
    const s = String(input || "").trim();
    let i = 0;
    let pos = 0;
    let octave = DEFAULT_OCTAVE;
    let defaultUnits = durationUnits(DEFAULT_LENGTH, 0);
    let volume = DEFAULT_VOLUME;
    let pendingTie = false;
    let lastTieTarget = null;
    let chainStartMidi = null;
    const notes = [];
    const volumeRanges = [];

    const fail = message => { throw new Error(tr("mml.err_part_detail", [partIndex + 1, message])); };
    const skipSpace = () => { while (i < s.length && /\s/.test(s[i])) i++; };
    const readNumber = () => {
      const start = i;
      while (i < s.length && /\d/.test(s[i])) i++;
      return i > start ? { value: Number(s.slice(start, i)), text: s.slice(start, i) } : null;
    };
    const readDotsCount = () => {
      let dots = 0;
      while (s[i] === ".") { dots++; i++; }
      return dots;
    };
    const readLengthUnits = () => {
      const n = readNumber();
      const dots = readDotsCount();
      if (!n) return durationUnitsFromBase(defaultUnits, dots);
      if (!isUsableInputLength(n.value)) fail(tr("mml.err_length", [n.value]));
      return durationUnits(n.value, dots);
    };
    const appendToken = token => {
      token.duration = quantizeInputDurationUnits(token.duration);
      let slurredToken = false;
      if (pendingTie) {
        if (!lastTieTarget || lastTieTarget.kind !== token.kind) fail(tr("mml.err_tie_same"));
        // 같은 음이면 타이(길이를 합침), 다른 음이면 슬러(새 음으로 따로 센다).
        // SLUR_WINDOW_RULE(임시, utils.js 참고): 이어진 음은 옥타브를 무시하고 음 이름만 보며, 첫 음 기준 E~D#(12반음) 창으로 접힌다.
        if (token.kind === "note" && lastTieTarget.kind === "note" ? window.MabiUtils.isTiePitch(lastTieTarget.midi, token.midi) : lastTieTarget.midi === token.midi) {
          if (lastTieTarget.note) lastTieTarget.note.duration += token.duration;
          pos += token.duration;
          pendingTie = false;
          return;
        }
        if (token.kind !== "note") fail(tr("mml.err_tie_same"));
        pendingTie = false;
        slurredToken = true;
        if (chainStartMidi != null) token.midi = window.MabiUtils.slurFoldMidi(chainStartMidi, token.midi);
      }
      let note = null;
      if (token.kind === "note") {
        note = { start: pos, duration: token.duration, midi: token.midi, volume: slurredToken && lastTieTarget?.note && window.MabiUtils.isMabinogiMmlRule() ? lastTieTarget.note.volume : volume, sourceIndex: token.sourceIndex };
        if (!slurredToken) chainStartMidi = token.midi;
        notes.push(note);
      }
      pos += token.duration;
      lastTieTarget = { kind: token.kind, midi: token.midi, note };
    };

    while (i < s.length) {
      skipSpace();
      if (i >= s.length) break;
      const raw = s[i];
      const ch = raw.toLowerCase();
      if (ch in NOTE_BASE || ch === "r" || ch === "n") {
        const sourceIndex = i;
        if (ch === "r") {
          i++;
          appendToken({ kind: "rest", duration: readLengthUnits(), sourceIndex });
          continue;
        }
        if (ch === "n") {
          i++;
          const n = readNumber();
          if (!n) fail(tr("mml.err_n_required"));
          const duration = durationUnitsFromBase(defaultUnits, readDotsCount());
          if (n.value === 0) appendToken({ kind: "rest", duration, sourceIndex });
          // N 코드 기준(o4 c = 48)은 MabiUtils가 정한다.
          else appendToken({ kind: "note", midi: Math.min(127, window.MabiUtils.nCodeToMidi(n.value)), duration, sourceIndex });
          continue;
        }
        i++;
        let semitone = NOTE_BASE[ch];
        if (s[i] === "+" || s[i] === "#") { semitone++; i++; }
        else if (s[i] === "-") { semitone--; i++; }
        appendToken({ kind: "note", midi: (octave + 1) * 12 + semitone, duration: readLengthUnits(), sourceIndex });
      } else if (ch === "&") {
        i++;
        if (!lastTieTarget || pendingTie) fail(tr("mml.err_tie_invalid"));
        pendingTie = true;
      } else if (ch === "t") {
        i++;
        if (!readNumber()) fail(tr("mml.err_t_required"));
      } else if (ch === "o") {
        i++;
        const n = readNumber();
        if (!n) fail(tr("mml.err_o_required"));
        octave = n.value;
      } else if (ch === "l") {
        i++;
        const n = readNumber();
        const dots = readDotsCount();
        if (!n || !isUsableInputLength(n.value)) fail(tr("mml.err_l_check"));
        defaultUnits = quantizeInputDurationUnits(durationUnits(n.value, dots));
      } else if (ch === "v") {
        const start = i++;
        const n = readNumber();
        if (!n) fail(tr("mml.err_v_required"));
        volume = clamp(n.value, 0, 15);
        volumeRanges.push({ start, end: i });
      } else if (raw === ">") {
        octave++;
        i++;
      } else if (raw === "<") {
        octave--;
        i++;
      } else if (raw === ";") {
        i++;
        break;
      } else {
        fail(tr("mml.err_unknown_char", [raw]));
      }
    }
    if (pendingTie) fail(tr("mml.err_tie_after"));
    return { source: s, notes, volumeRanges, length: pos };
  }

  function buildDynamicsTargets(allNotes, options) {
    const sounding = allNotes.filter(note => note.volume > 0);
    const baseVolume = clamp(options.baseVolume, 2, 15);
    const strengthConfig = DYNAMICS_STRENGTHS[options.strength] || DYNAMICS_STRENGTHS.normal;
    const profile = DYNAMICS_PROFILES[options.genre] || DYNAMICS_PROFILES.pop;
    const context = options.context || { beatsPerBar: 4, bar: WHOLE_UNITS, phase: 0, barEnergy: [] };
    const q = durationUnits(4, 0);
    const e = durationUnits(8, 0);
    const s16 = durationUnits(16, 0);
    const bar = context.bar;
    const isMelody = isScoreHead(options.partIndex);
    const roleFactor = isMelody ? 1 : 0.7;
    const beatProfile = context.beatsPerBar === 3 ? profile.beat3 : profile.beat;
    const positionInBar = start => ((((start - context.phase) % bar) + bar) % bar);
    const barIndexOf = start => Math.max(0, Math.floor((start - context.phase) / bar) + (context.phase > 0 ? 1 : 0));

    // 프레이즈: 8분 쉼표 이상 끊기거나, 4마디 이상 이어진 뒤 마디 첫 박에서 새로 시작.
    const phrases = [];
    let current = [];
    let phraseStart = sounding[0]?.start || 0;
    for (let i = 0; i < sounding.length; i++) {
      const note = sounding[i];
      if (current.length) {
        const previous = sounding[i - 1];
        const gap = note.start - (previous.start + previous.duration);
        const longRun = note.start - phraseStart >= bar * 4 && positionInBar(note.start) < s16;
        if (gap >= e || longRun) {
          phrases.push(current);
          current = [];
          phraseStart = note.start;
        }
      }
      current.push(i);
    }
    if (current.length) phrases.push(current);

    // 구간 안의 노트 밀도(앞뒤 반 박)를 두 포인터로 센다.
    const localDensity = new Array(sounding.length).fill(0);
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < sounding.length; i++) {
      const start = sounding[i].start;
      while (lo < sounding.length && sounding[lo].start < start - q / 2) lo++;
      while (hi < sounding.length && sounding[hi].start < start + q / 2) hi++;
      localDensity[i] = hi - lo;
    }

    const continuous = new Array(sounding.length).fill(0);
    const forceChange = new Set();
    for (const indexes of phrases) {
      const pitches = indexes.map(i => sounding[i].midi);
      const phraseMean = pitches.reduce((a, b) => a + b, 0) / pitches.length;
      indexes.forEach((noteIndex, localIndex) => {
        const note = sounding[noteIndex];
        // 프레이즈 곡선: 60% 지점에서 정점, 시작은 약간 여리게, 끝은 풀어 준다.
        const progress = indexes.length <= 1 ? 0.6 : localIndex / (indexes.length - 1);
        const arch = progress <= 0.6 ? Math.sin((Math.PI / 2) * (progress / 0.6)) : Math.cos((Math.PI / 2) * ((progress - 0.6) / 0.4));
        let phraseScore = (arch - 0.45) * profile.phrase * roleFactor;
        if (localIndex === indexes.length - 1 && indexes.length > 1 && note.duration < q) phraseScore -= 0.25 * profile.phrase;

        // 박자 강세와 엇박.
        const withinBar = positionInBar(note.start);
        const beatIndex = Math.min(beatProfile.length - 1, Math.floor(withinBar / q));
        const withinBeat = withinBar - beatIndex * q;
        let metric = withinBeat < s16 / 2 ? beatProfile[beatIndex] : 0;
        if (Math.abs(withinBeat - e) < s16 / 2) metric += profile.off8;
        else if (withinBeat >= s16 / 2 && Math.abs(withinBeat - e) >= s16 / 2) metric += profile.off16;
        // 당김음: 박 사이에서 시작해 다음 박을 넘겨 이어지는 음.
        const nextBeat = note.start - withinBeat + q;
        const syncopated = withinBeat >= s16 / 2 && note.start + note.duration > nextBeat + s16 / 2;
        if (syncopated) metric += profile.sync;

        // 음 길이: 길수록 조금 세게, 아주 짧으면 조금 여리게.
        const lengthScore = Math.max(-1, Math.min(1, Math.log2(Math.max(note.duration, 1) / e) / 2)) * profile.length;
        // 선율 윤곽: 프레이즈 평균보다 높으면 세게, 앞뒤보다 2반음 이상 높은 정점은 추가 강세.
        let pitchScore = Math.max(-1, Math.min(1, (note.midi - phraseMean) / 7)) * profile.pitch * roleFactor;
        const prev = localIndex > 0 ? sounding[indexes[localIndex - 1]] : null;
        const next = localIndex < indexes.length - 1 ? sounding[indexes[localIndex + 1]] : null;
        if (prev && next && note.midi - prev.midi >= 2 && note.midi - next.midi >= 2) pitchScore += 0.3 * profile.pitch * roleFactor;
        // 빠른 음이 몰린 곳의 개별 음은 강세를 덜 준다.
        const density = localDensity[noteIndex];
        const densityScore = density >= 5 ? -profile.density : (density <= 1 ? profile.density * 0.2 : 0);
        // 구간 셈여림(모든 채널 공통).
        const macro = (context.barEnergy[barIndexOf(note.start)] || 0) * profile.macro;

        continuous[noteIndex] = (macro + phraseScore + metric + lengthScore + pitchScore + densityScore) * strengthConfig.gain;
        if (localIndex === 0 || (withinBar < s16 / 2 && beatProfile[0] >= 0.5)) forceChange.add(note);
      });
    }

    // 기준 볼륨(원래 중앙값)이 유지되도록 가운데를 맞춘 뒤, 허용 폭 안으로 위/아래를 따로 눌러 담는다.
    const center = medianNumber(continuous, 0);
    const upRoom = Math.max(0, Math.min(strengthConfig.spanUp, 15 - baseVolume));
    const downRoom = Math.max(0, Math.min(strengthConfig.spanDown, baseVolume - 2));
    const centered = continuous.map(value => value - center);
    const maxUp = Math.max(0, ...centered);
    const maxDown = Math.max(0, ...centered.map(value => -value));
    const values = new Map();
    sounding.forEach((note, i) => {
      const value = centered[i];
      const scaled = value >= 0 ? (maxUp > upRoom ? value * (upRoom / maxUp) : value) : (maxDown > downRoom ? value * (downRoom / maxDown) : value);
      values.set(note, baseVolume + scaled);
    });

    const targets = new Map();
    let currentVolume = null;
    let notesSinceChange = 0;
    let changedNotes = 0;
    let minVolume = 15;
    let maxVolume = 2;
    for (const note of allNotes) {
      if (note.volume <= 0) {
        targets.set(note, 0);
        currentVolume = 0;
        notesSinceChange = 0;
        continue;
      }
      const value = values.get(note) ?? baseVolume;
      const rounded = clamp(Math.round(value), 2, 15);
      if (currentVolume == null || currentVolume === 0) {
        currentVolume = rounded;
        notesSinceChange = 0;
      } else if (rounded !== currentVolume && Math.abs(value - currentVolume) >= strengthConfig.hysteresis) {
        const allow = forceChange.has(note) || Math.abs(rounded - currentVolume) >= 2 || notesSinceChange >= strengthConfig.minHold;
        if (allow) {
          currentVolume = rounded;
          notesSinceChange = 0;
        }
      }
      targets.set(note, currentVolume);
      notesSinceChange++;
      if (currentVolume !== clamp(note.volume, 2, 15)) changedNotes++;
      minVolume = Math.min(minVolume, currentVolume);
      maxVolume = Math.max(maxVolume, currentVolume);
    }
    return { targets, changedNotes, baseVolume, minVolume, maxVolume };
  }

  function rewritePartWithDynamics(source, scanned, targets) {
    const insertions = new Map();
    let currentVolume = null;
    let generatedCommands = 0;
    for (const note of scanned.notes) {
      const target = targets.get(note);
      if (!Number.isFinite(target)) continue;
      if (currentVolume === target) continue;
      insertions.set(note.sourceIndex, `${insertions.get(note.sourceIndex) || ""}V${target}`);
      currentVolume = target;
      generatedCommands++;
    }
    const skipped = new Set();
    for (const range of scanned.volumeRanges) for (let index = range.start; index < range.end; index++) skipped.add(index);
    let out = "";
    for (let index = 0; index <= source.length; index++) {
      if (insertions.has(index)) out += insertions.get(index);
      if (index < source.length && !skipped.has(index)) out += source[index];
    }
    return { part: out, generatedCommands };
  }

  function countShortRestsMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const threshold = normalizeRestTrimThreshold(options);
    const counts = sourceParts.map((part, index) => {
      const parsed = parsePart(part, index, { mergeRests: false });
      return countAbsorbableShortRests(parsed.events, threshold);
    });

    return {
      counts,
      total: counts.reduce((sum, count) => sum + count, 0),
      threshold
    };
  }

  function trimShortRestsMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const perPartModes = Array.isArray(options.partModes) ? options.partModes.slice(0, partCount) : null;
    const threshold = perPartModes ? null : normalizeRestTrimThreshold(options);
    const targetPartIndexes = perPartModes ? null : normalizeTargetPartIndexes(options, partCount);
    const partThresholds = perPartModes
      ? Array.from({ length: partCount }, (_, index) => {
          const mode = String(perPartModes[index] ?? "keep").toLowerCase();
          if (!mode || mode === "keep") return null;
          return normalizeRestTrimThreshold(mode === "all" ? { all: true } : { denom: /^d\d+$/i.test(mode) ? mode : Number(mode) });
        })
      : null;

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const hasAnyContent = parsedParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());

    let removed = 0;
    let removedUnits = 0;
    const outputParts = [];

    for (let i = 0; i < partCount; i++) {
      const partThreshold = partThresholds ? partThresholds[i] : threshold;
      const shouldTrim = partThresholds ? Boolean(partThreshold) : (targetPartIndexes == null || targetPartIndexes.has(i));
      let events;
      if (shouldTrim) {
        const trimmed = absorbShortRests(parsedParts[i].events, partThreshold, tempoMap);
        events = trimmed.events;
        removed += trimmed.removed;
        removedUnits += trimmed.removedUnits;
      } else {
        events = mergeAdjacentRests(parsedParts[i].events);
      }

      // 템포 안쪽으로 늘어난 음표는 해당 템포 위치에서 tie로 나누어 둔다.
      // 실제 T 문자는 멜로디에만 들어가지만, 다른 파트도 같은 박자 지점에서
      // 음 길이가 나뉘어야 템포 변화 구간을 더 안전하게 보존할 수 있다.
      events = splitMarkedNotesAtTempoPositions(events, tempoMap);
      if (isScoreHead(i)) events = injectTempoEvents(events, tempoMap);

      outputParts.push(renderPart(events, {
        isMelody: isScoreHead(i),
        startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO,
        tempoMap,
        forceHeader: isScoreHead(i) && hasAnyContent,
        partIndex: i
      }));
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      removed,
      removedUnits,
      tempoMap
    };
  }


  function adjustVolumesMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const preserveZeroMinOne = Boolean(options.preserveZeroMinOne);
    const raiseZeroMinOne = Boolean(options.raiseZeroMinOne);   // V0 음도 올리면 소리가 난다. 소리 나던 음은 V1 아래로 내리지 않는다.
    const partDeltas = Array.isArray(options.partDeltas)
      ? Array.from({ length: partCount }, (_, index) => {
          const value = Number(options.partDeltas[index] ?? 0);
          if (!Number.isFinite(value)) throw new Error(tr("vol.err_number"));
          return clamp(value, -15, 15);
        })
      : null;
    const rawDelta = Number(options.delta ?? 0);
    if (!partDeltas && !Number.isFinite(rawDelta)) throw new Error(tr("vol.err_number"));
    const delta = partDeltas ? 0 : clamp(rawDelta, -15, 15);
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const targetPartIndexes = partDeltas ? null : normalizeTargetPartIndexes(options, partCount);
    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const hasAnyContent = parsedParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());

    let touchedNotes = 0;
    let changedNotes = 0;
    let clampedNotes = 0;
    const outputParts = [];

    for (let i = 0; i < partCount; i++) {
      const partDelta = partDeltas ? partDeltas[i] : delta;
      const shouldAdjust = partDeltas ? partDelta !== 0 : (targetPartIndexes == null || targetPartIndexes.has(i));
      if (!shouldAdjust) {
        outputParts.push(sourceParts[i] || "");
        continue;
      }

      let events = parsedParts[i].events.map(ev => {
        if (ev.type !== "note") return { ...ev };
        const beforeVolume = clamp(ev.volume, 0, 15);
        const unclamped = beforeVolume + partDelta;
        let afterVolume = clamp(unclamped, 0, 15);
        if (preserveZeroMinOne) {
          afterVolume = beforeVolume === 0 ? 0 : Math.max(1, afterVolume);
        } else if (raiseZeroMinOne && beforeVolume > 0) {
          afterVolume = Math.max(1, afterVolume);
        }
        touchedNotes++;
        if (afterVolume !== beforeVolume) changedNotes++;
        if (afterVolume !== unclamped) clampedNotes++;
        return { ...ev, volume: afterVolume };
      });

      events = mergeAdjacentRests(events);
      if (isScoreHead(i)) events = injectTempoEvents(events, tempoMap);

      outputParts.push(renderPart(events, {
        isMelody: isScoreHead(i),
        startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO,
        tempoMap,
        forceHeader: isScoreHead(i) && hasAnyContent,
        partIndex: i
      }));
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      delta,
      partDeltas,
      touchedNotes,
      changedNotes,
      clampedNotes,
      tempoMap
    };
  }


  function setVolumesMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const preserveZeroMinOne = Boolean(options.preserveZeroMinOne);
    const partVolumes = Array.from({ length: partCount }, (_, index) => {
      const raw = Array.isArray(options.partVolumes) ? options.partVolumes[index] : options.volume;
      if (raw === null || raw === undefined || raw === "" || String(raw).toLowerCase() === "keep") return null;
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error(tr("vol.err_number"));
      return clamp(Math.round(value), 0, 15);
    });
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const hasAnyContent = parsedParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());

    let touchedNotes = 0;
    let changedNotes = 0;
    const outputParts = [];

    for (let i = 0; i < partCount; i++) {
      const fixedVolume = partVolumes[i];
      if (fixedVolume == null) {
        outputParts.push(sourceParts[i] || "");
        continue;
      }

      let events = parsedParts[i].events.map(ev => {
        if (ev.type !== "note") return { ...ev };
        const beforeVolume = clamp(ev.volume, 0, 15);
        const afterVolume = preserveZeroMinOne
          ? (beforeVolume === 0 ? 0 : Math.max(1, fixedVolume))
          : fixedVolume;
        touchedNotes++;
        if (beforeVolume !== afterVolume) changedNotes++;
        return { ...ev, volume: afterVolume };
      });

      events = mergeAdjacentRests(events);
      if (isScoreHead(i)) events = injectTempoEvents(events, tempoMap);

      outputParts.push(renderPart(events, {
        isMelody: isScoreHead(i),
        startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO,
        tempoMap,
        forceHeader: isScoreHead(i) && hasAnyContent,
        partIndex: i
      }));
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      partVolumes,
      touchedNotes,
      changedNotes,
      tempoMap
    };
  }


  /**
   * 볼륨 간소화(템포 간소화와 같은 방식): 파트별로 음의 볼륨을 앞에서부터 보면서, 직전에 유지한 볼륨과의 차이가
   * maxDelta 이하이면 직전 볼륨을 그대로 씁니다. 파트의 최저/최고 볼륨인 음은 건드리지 않고,
   * 원래 V0인 음은 V0으로 두며 V0이 아닌 음이 V0이 되지는 않습니다(최소 V1).
   * options: { partCount, maxDelta = 1 }
   */
  function simplifyVolumesMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const maxDelta = clamp(Math.round(Number(options.maxDelta ?? 1) || 1), 1, 14);
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const hasAnyContent = parsedParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());

    let changedNotes = 0;
    let changesBefore = 0;
    let changesAfter = 0;
    const outputParts = [];
    // options.parts: 채널별 간소화 여부(없으면 모든 채널). removedByPart: 채널별 줄어든 볼륨 변화 수.
    const partMask = Array.isArray(options.parts) ? options.parts : null;
    const removedByPart = Array(partCount).fill(0);

    for (let i = 0; i < partCount; i++) {
      const notes = parsedParts[i].events.filter(ev => ev.type === "note");
      if (!notes.length || (partMask && !partMask[i])) {
        outputParts.push(sourceParts[i] || "");
        continue;
      }
      let partMin = 15;
      let partMax = 0;
      for (const ev of notes) {
        const v = clamp(ev.volume, 0, 15);
        if (v < partMin) partMin = v;
        if (v > partMax) partMax = v;
      }
      let prevBefore = null;
      let prevAfter = null;
      const partBefore = changesBefore;
      const partAfter = changesAfter;
      let events = parsedParts[i].events.map(ev => {
        if (ev.type !== "note") return { ...ev };
        const before = clamp(ev.volume, 0, 15);
        let after = before;
        const isExtreme = before === partMin || before === partMax;
        if (!isExtreme && prevAfter !== null && Math.abs(before - prevAfter) <= maxDelta) {
          after = before === 0 ? 0 : Math.max(1, prevAfter);
        }
        if (prevBefore !== null && before !== prevBefore) changesBefore++;
        if (prevAfter !== null && after !== prevAfter) changesAfter++;
        if (after !== before) changedNotes++;
        prevBefore = before;
        prevAfter = after;
        return { ...ev, volume: after };
      });

      removedByPart[i] = (changesBefore - partBefore) - (changesAfter - partAfter);
      events = mergeAdjacentRests(events);
      if (isScoreHead(i)) events = injectTempoEvents(events, tempoMap);

      outputParts.push(renderPart(events, {
        isMelody: isScoreHead(i),
        startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO,
        tempoMap,
        forceHeader: isScoreHead(i) && hasAnyContent,
        partIndex: i
      }));
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      maxDelta,
      changedNotes,
      changesBefore,
      changesAfter,
      removedChanges: changesBefore - changesAfter,
      removedByPart
    };
  }


  function buildTempoSecondIndex(tempoMap) {
    const beatUnits = durationUnits(4, 0);
    const normalized = normalizeTempoEvents(tempoMap || []);
    const segments = [];
    let seconds = 0;
    let previousPos = 0;
    let previousBpm = normalized[0]?.bpm || DEFAULT_TEMPO;
    segments.push({ pos: 0, bpm: previousBpm, seconds: 0 });
    for (let index = 1; index < normalized.length; index++) {
      const event = normalized[index];
      const pos = Math.max(previousPos, Number(event.pos) || 0);
      seconds += (pos - previousPos) * (60 / Math.max(1, previousBpm)) / beatUnits;
      previousPos = pos;
      previousBpm = Math.max(1, Number(event.bpm) || DEFAULT_TEMPO);
      segments.push({ pos: previousPos, bpm: previousBpm, seconds });
    }
    return { segments, beatUnits };
  }

  function secondsAtUnits(index, rawPos) {
    const pos = Math.max(0, Number(rawPos) || 0);
    const segments = index?.segments || [];
    if (!segments.length) return pos * (60 / DEFAULT_TEMPO) / durationUnits(4, 0);
    let low = 0;
    let high = segments.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (segments[middle].pos <= pos + EPS) low = middle;
      else high = middle - 1;
    }
    const segment = segments[low];
    return segment.seconds + (pos - segment.pos) * (60 / Math.max(1, segment.bpm)) / index.beatUnits;
  }

  function applyFadeMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const fadeInSeconds = Math.max(0, Number(options.fadeInSeconds ?? options.fadeIn ?? 0) || 0);
    const fadeOutSeconds = Math.max(0, Number(options.fadeOutSeconds ?? options.fadeOut ?? 0) || 0);
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    if (fadeInSeconds <= EPS && fadeOutSeconds <= EPS) {
      return { mml: String(text || ""), parts: sourceParts, fadeInSeconds: 0, fadeOutSeconds: 0, changedNotes: 0 };
    }

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(part => part.tempos));
    const hasAnyContent = parsedParts.some(part => part.events.length || part.tempos.length || String(part.raw || "").trim());

    let firstSoundUnit = Infinity;
    let lastSoundStartUnit = -Infinity;
    let soundingNotes = 0;
    for (const part of parsedParts) {
      for (const event of part.events) {
        if (event.type !== "note" || clamp(event.volume, 0, 15) <= 0) continue;
        firstSoundUnit = Math.min(firstSoundUnit, event.start);
        lastSoundStartUnit = Math.max(lastSoundStartUnit, event.start);
        soundingNotes += 1;
      }
    }
    if (!Number.isFinite(firstSoundUnit) || !Number.isFinite(lastSoundStartUnit) || soundingNotes <= 0) {
      return { mml: String(text || ""), parts: sourceParts, fadeInSeconds, fadeOutSeconds, changedNotes: 0, tempoMap };
    }

    const secondIndex = buildTempoSecondIndex(tempoMap);
    const firstSoundSeconds = secondsAtUnits(secondIndex, firstSoundUnit);
    const lastSoundStartSeconds = secondsAtUnits(secondIndex, lastSoundStartUnit);
    const noteStartSpanSeconds = Math.max(0, lastSoundStartSeconds - firstSoundSeconds);

    // MML volume commands are note-level.  The fade window therefore uses note
    // start times: fade-in begins at the first sounding note, and fade-out ends
    // with the final sounding note starting at V1.  When a score is shorter than
    // the requested envelope, fit the envelope into the available note-onset span.
    let effectiveFadeInSeconds = fadeInSeconds > EPS ? Math.min(fadeInSeconds, noteStartSpanSeconds) : 0;
    let effectiveFadeOutSeconds = fadeOutSeconds > EPS ? Math.min(fadeOutSeconds, noteStartSpanSeconds) : 0;
    if (noteStartSpanSeconds > EPS && effectiveFadeInSeconds > EPS && effectiveFadeOutSeconds > EPS) {
      const combined = effectiveFadeInSeconds + effectiveFadeOutSeconds;
      if (combined > noteStartSpanSeconds + EPS) {
        const fit = noteStartSpanSeconds / combined;
        effectiveFadeInSeconds *= fit;
        effectiveFadeOutSeconds *= fit;
      }
    }
    const fadeOutStartSeconds = lastSoundStartSeconds - effectiveFadeOutSeconds;

    let changedNotes = 0;
    let touchedNotes = 0;
    const outputParts = [];

    for (let partIndex = 0; partIndex < partCount; partIndex++) {
      let events = parsedParts[partIndex].events.map(event => {
        if (event.type !== "note") return { ...event };
        const originalVolume = clamp(event.volume, 0, 15);
        if (originalVolume <= 0) return { ...event, volume: originalVolume };

        touchedNotes += 1;
        const noteStartSeconds = secondsAtUnits(secondIndex, event.start);
        let factor = 1;

        if (fadeInSeconds > EPS) {
          let inFactor = 1;
          if (noteStartSpanSeconds <= EPS) inFactor = 0;
          else if (effectiveFadeInSeconds > EPS && noteStartSeconds <= firstSoundSeconds + effectiveFadeInSeconds + EPS) {
            inFactor = Math.max(0, Math.min(1, (noteStartSeconds - firstSoundSeconds) / effectiveFadeInSeconds));
          }
          factor = Math.min(factor, inFactor);
        }

        if (fadeOutSeconds > EPS) {
          let outFactor = 1;
          if (noteStartSpanSeconds <= EPS) outFactor = 0;
          else if (effectiveFadeOutSeconds > EPS && noteStartSeconds >= fadeOutStartSeconds - EPS) {
            outFactor = Math.max(0, Math.min(1, (lastSoundStartSeconds - noteStartSeconds) / effectiveFadeOutSeconds));
          }
          factor = Math.min(factor, outFactor);
        }

        // Interpolate between V1 and the note's own original volume.  V0 remains
        // silent and is handled above; V1 naturally stays V1 throughout the fade.
        const fadedVolume = factor >= 1 - EPS
          ? originalVolume
          : Math.max(1, Math.min(originalVolume, Math.round(1 + (originalVolume - 1) * factor)));
        if (fadedVolume !== originalVolume) changedNotes += 1;
        return { ...event, volume: fadedVolume };
      });

      events = mergeAdjacentRests(events);
      if (isScoreHead(partIndex)) events = injectTempoEvents(events, tempoMap);
      outputParts.push(renderPart(events, {
        isMelody: isScoreHead(partIndex),
        startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO,
        tempoMap,
        forceHeader: isScoreHead(partIndex) && hasAnyContent,
        partIndex
      }));
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    return {
      mml,
      parts: outputParts,
      fadeInSeconds,
      fadeOutSeconds,
      effectiveFadeInSeconds,
      effectiveFadeOutSeconds,
      firstSoundUnit,
      lastSoundStartUnit,
      firstSoundSeconds,
      lastSoundStartSeconds,
      noteStartSpanSeconds,
      touchedNotes,
      changedNotes,
      tempoMap
    };
  }

  function transposeOctavesMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const partOctaves = Array.isArray(options.partOctaves)
      ? Array.from({ length: partCount }, (_, index) => {
          const value = Number(options.partOctaves[index] ?? 0);
          if (!Number.isFinite(value)) throw new Error(tr("pitch.err_number"));
          return clamp(Math.round(value), -7, 7);
        })
      : null;
    const rawOctaves = Number(options.octaves ?? options.delta ?? 0);
    if (!partOctaves && !Number.isFinite(rawOctaves)) throw new Error(tr("pitch.err_number"));
    const octaves = partOctaves ? 0 : clamp(Math.round(rawOctaves), -7, 7);
    let source = String(text || "").replace(/^\uFEFF/, "").trim();
    const wrapped = source.match(/^\s*MML\s*@([\s\S]*?)\s*;?\s*$/i);
    if (wrapped) source = wrapped[1];
    if (/\[|\]/.test(source)) throw new Error(tr("mml.err_brackets"));
    const sourceParts = source === "" ? [] : source.split(",").slice(0, partCount).map(part => String(part || "").trim());
    while (sourceParts.length < partCount) sourceParts.push("");

    const targetPartIndexes = partOctaves ? null : normalizeTargetPartIndexes(options, partCount);
    let touchedCommands = 0;
    let changedCommands = 0;
    let clampedCommands = 0;

    const outputParts = sourceParts.map((part, index) => {
      const partShift = partOctaves ? partOctaves[index] : octaves;
      const shouldAdjust = partOctaves ? partShift !== 0 : (targetPartIndexes == null || targetPartIndexes.has(index));
      if (!shouldAdjust) return part || "";

      return String(part || "").replace(/O(\d+)/gi, (full, digits) => {
        const beforeOctave = Number(digits);
        if (!Number.isInteger(beforeOctave)) return full;
        const requestedOctave = beforeOctave + partShift;
        const afterOctave = partShift === 0 ? beforeOctave : clamp(requestedOctave, 0, 7);
        touchedCommands++;
        if (afterOctave !== requestedOctave) clampedCommands++;
        if (afterOctave !== beforeOctave) changedCommands++;
        return `${full.charAt(0)}${afterOctave}`;
      });
    });

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      octaves,
      partOctaves,
      touchedCommands,
      changedCommands,
      clampedCommands
    };
  }


  // 음높이만 바꾼다(음계 바꾸기). mapPitch: midi → midi, parts: 채널별 적용 여부(없으면 모두).
  // 원문에서 음 이름과 옥타브 글자만 고쳐 쓰므로 길이 · 쉼표 · 볼륨 · 템포 글자는 그대로 남는다.
  // &로 이어진 두 음이 같은 음이 되면 저절로 붙임줄(한 음)이 된다. collapsedMml은 그 자리만 앞 음과 같게 하고 나머지 음높이는 원래대로 둔 원본이다(자유 편집 역계산용).
  function mapPitchesMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");
    const source = String(text || "");
    let changedNotes = 0;
    let joined = false;
    const mapped = sourceParts.slice();
    const collapsed = sourceParts.slice();
    sourceParts.forEach((part, index) => {
      if (!part || (Array.isArray(options.parts) && !options.parts[index])) return;
      const plan = readPitchTokens(part, options.mapPitch);
      if (!plan.changed) return;
      changedNotes += plan.changed;
      joined = joined || plan.joined;
      mapped[index] = writePitchTokens(plan.tokens, note => note.to);
      if (options.collapsed && plan.joined) collapsed[index] = writePitchTokens(plan.tokens, note => note.collapsed);
    });
    if (!changedNotes) return { mml: source, collapsedMml: source, changedNotes: 0 };
    return {
      mml: composeMml(mapped, { preserveEmpty: true, partCount }),
      collapsedMml: options.collapsed && joined ? composeMml(collapsed, { preserveEmpty: true, partCount }) : source,
      changedNotes
    };
  }

  // 채널 글자를 음 · 옥타브 · 이음표 · 그 밖으로 나누고, 음마다 실제 음높이(from)와 바꿀 음높이(to)를 붙인다.
  function readPitchTokens(part, mapPitch) {
    const tokens = [];
    const pattern = /o\s*(\d+)|([<>])|n\s*(\d+)|([a-g])([+#-]?)|(&)|[^]/gi;
    let octave = DEFAULT_OCTAVE;
    let tie = null;
    let last = null;       // 바로 앞 음
    let chainFrom = null;  // 이어진 묶음의 첫 음(원래 · 바꾼 뒤)
    let chainTo = null;
    let changed = 0;
    let joined = false;
    for (const match of part.matchAll(pattern)) {
      if (match[1] != null) { octave = Number(match[1]); tokens.push({ type: "octave" }); continue; }
      if (match[2]) { octave += match[2] === ">" ? 1 : -1; tokens.push({ type: "shift" }); continue; }
      if (match[6]) { tie = { type: "tie", keep: true }; tokens.push(tie); continue; }
      const code = match[3] != null ? Number(match[3]) : null;
      if (code == null && !match[4] || code === 0) {
        if (/r/i.test(match[0]) || code === 0) { last = null; tie = null; }
        tokens.push({ type: "text", text: match[0] });
        continue;
      }
      const accidental = match[5] === "-" ? -1 : match[5] ? 1 : 0;
      let from = code != null ? Math.min(127, window.MabiUtils.nCodeToMidi(code)) : (octave + 1) * 12 + NOTE_BASE[match[4].toLowerCase()] + accidental;
      const note = { type: "note", linked: false };
      if (tie && last && window.MabiUtils.isTiePitch(last.from, from)) {
        // 원래부터 붙임줄: 앞 음을 그대로 잇는다.
        Object.assign(note, { linked: true, from: last.from, to: last.to, collapsed: last.collapsed });
      } else {
        if (tie && last) from = window.MabiUtils.slurFoldMidi(chainFrom, from);
        let to = clamp(Math.round(mapPitch(from)), 12, 127);
        if (to !== from) changed++;
        Object.assign(note, { from, to, collapsed: from });
        if (tie && last && to === last.to) { note.linked = true; note.collapsed = last.collapsed; joined = true; }
        else if (tie && last && window.MabiUtils.canSlurMidi(chainTo, to)) note.linked = true;
        else {
          // 옮긴 음이 슬러 범위를 벗어나면 이음표를 빼고 새로 울린다(옥타브가 튀지 않게).
          if (tie && last) tie.keep = false;
          chainFrom = from;
          chainTo = to;
        }
      }
      tokens.push(note);
      last = note;
      tie = null;
    }
    return { tokens, changed, joined };
  }

  function writePitchTokens(tokens, pitchOf) {
    const octaveOf = midi => Math.floor(midi / 12) - 1;
    const first = tokens.find(token => token.type === "note");
    const start = first ? octaveOf(pitchOf(first)) : DEFAULT_OCTAVE;
    const firstIndex = tokens.indexOf(first);
    const headIndex = tokens.findIndex(token => token.type === "octave");
    const inHeader = headIndex >= 0 && headIndex < firstIndex;
    const nameOnly = Boolean(window.MabiUtils?.isMabinogiMmlRule?.()); // 게임은 이어진 동안 옥타브를 무시하므로 음 이름만 쓴다
    let out = "";
    let current = null;
    let afterLink = false;
    let chain = null;
    tokens.forEach((token, index) => {
      if (token.type === "text") { out += token.text; return; }
      if (token.type === "tie") { if (token.keep) out += "&"; return; }
      if (token.type !== "note") {
        if (inHeader && index === headIndex) { out += `O${start}`; current = start; }
        return;
      }
      const midi = pitchOf(token);
      const octave = octaveOf(midi);
      if (token.linked && (nameOnly || midi === chain)) {
        if (midi !== chain) afterLink = true;
      } else if (current == null || afterLink) {
        out += `O${octave}`;
        current = octave;
        afterLink = false;
      } else if (octave !== current) {
        out += octave === current + 1 ? ">" : octave === current - 1 ? "<" : `O${octave}`;
        current = octave;
      }
      chain = midi;
      out += NOTE_NAMES[midi % 12];
    });
    return out;
  }

  function addLeadingSilenceMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const beats = Math.max(0, Number(options.beats ?? 8));
    const addUnits = Math.round(beats * durationUnits(4, 0));
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const leadingUnits = findFirstNoteStart(parsedParts);
    // keepLeading: 지금 있는 앞 무음을 걷어 내지 않고 그 앞에 더한다(여러 악보를 같은 시각에 맞춰야 할 때).
    let removeUnits = !options.keepLeading && leadingUnits > EPS ? Math.round(leadingUnits) : 0;
    // trimBeats: 걷을 수 있는 앞 무음의 한도(원곡 첫 음 위치). 배정되지 않은 악기가 먼저 시작해도 곡의 시작점은 원곡 기준.
    // 양자화(격자 위상 보정 포함)로 첫 음이 64분음표 하나 안쪽으로 밀린 정도는 그대로 걷는다.
    const trimBeats = options.trimBeats == null ? NaN : Number(options.trimBeats);
    if (removeUnits > 0 && Number.isFinite(trimBeats) && trimBeats >= 0) {
      const beatUnits = durationUnits(4, 0);
      const limit = Math.round(trimBeats * beatUnits);
      if (leadingUnits - limit > beatUnits / 16 + EPS) removeUnits = Math.max(0, limit);
    }

    // "맨앞 무음 설정"은 누적 추가가 아니라 현재 첫 음 앞의 공통 무음을 먼저 제거한 뒤
    // 사용자가 지정한 길이만큼 T120 기준 무음을 새로 넣는 기능이다.
    const baseParts = removeUnits > 0
      ? parsedParts.map(part => ({
          ...part,
          events: shiftEventsAfterTrim(part.events, removeUnits)
        }))
      : parsedParts;
    const baseTempoMap = removeUnits > 0
      ? shiftTempoMapAfterTrim(tempoMap, removeUnits)
      : tempoMap;

    const renderBaseWithoutLeadingSilence = () => {
      const hasAnyContent = baseParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim()) || baseTempoMap.length > 0;
      const outputParts = [];
      for (let i = 0; i < partCount; i++) {
        let events = baseParts[i].events;
        if (isScoreHead(i)) events = injectTempoEvents(events, baseTempoMap);
        outputParts.push(renderPart(events, {
          isMelody: isScoreHead(i),
          startTempo: baseTempoMap[0]?.bpm || DEFAULT_TEMPO,
          tempoMap: baseTempoMap,
          forceHeader: isScoreHead(i) && hasAnyContent,
          partIndex: i
        }));
      }
      return { outputParts, tempo: baseTempoMap };
    };

    if (addUnits <= 0) {
      const rendered = renderBaseWithoutLeadingSilence();
      const mml = composeMml(rendered.outputParts, { preserveEmpty: true, partCount });
      const before = countPartChars(sourceParts);
      const after = countPartChars(rendered.outputParts);
      return {
        mml,
        parts: rendered.outputParts,
        before,
        after,
        saved: before - after,
        tempoMap: rendered.tempo,
        addedUnits: 0,
        addedBeats: 0,
        removedLeadingUnits: removeUnits,
        removedLeadingBeats: removeUnits / durationUnits(4, 0)
      };
    }

    const shiftedTempoMap = buildTempoMapWithLeadingSilence(baseTempoMap, addUnits);
    const hasAnyContent = baseParts.some(p => p.events.length || p.tempos.length || String(p.raw || "").trim());
    const outputParts = [];

    for (let i = 0; i < partCount; i++) {
      const hasPartContent = baseParts[i].events.length || String(baseParts[i].raw || "").trim();
      let events = hasPartContent
        ? prependRestToEvents(baseParts[i].events, addUnits)
        : [];
      if (isScoreHead(i)) events = injectTempoEvents(events, shiftedTempoMap);
      outputParts.push(renderPart(events, {
        isMelody: isScoreHead(i),
        startTempo: DEFAULT_TEMPO,
        forceHeader: isScoreHead(i) && (hasAnyContent || shiftedTempoMap.length > 0),
        partIndex: i
      }));
    }

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      tempoMap: shiftedTempoMap,
      addedUnits: addUnits,
      addedBeats: addUnits / durationUnits(4, 0),
      removedLeadingUnits: removeUnits,
      removedLeadingBeats: removeUnits / durationUnits(4, 0)
    };
  }


  function findFirstNoteStart(parsedParts) {
    let first = Infinity;
    for (const part of parsedParts || []) {
      for (const ev of part.events || []) {
        if (ev.type === "note") first = Math.min(first, ev.start);
      }
    }
    return Number.isFinite(first) ? Math.max(0, Math.round(first)) : 0;
  }

  function shiftEventsAfterTrim(events, trimUnits) {
    const out = [];
    for (const ev of events || []) {
      const start = Number(ev.start) || 0;
      const end = start + (Number(ev.duration) || 0);
      if (end <= trimUnits + EPS) continue;
      if (ev.type === "rest") {
        const newStart = Math.max(0, Math.round(start - trimUnits));
        const newEnd = Math.max(0, Math.round(end - trimUnits));
        if (newEnd > newStart + EPS) out.push({ type: "rest", start: newStart, duration: newEnd - newStart });
        continue;
      }
      if (ev.type === "note") {
        const newStart = Math.max(0, Math.round(start - trimUnits));
        const newEnd = Math.max(newStart, Math.round(end - trimUnits));
        if (newEnd > newStart + EPS) out.push({ ...ev, start: newStart, duration: newEnd - newStart });
      }
    }
    return mergeAdjacentRests(normalizeEventStarts(out));
  }

  // 초 → 내부 길이 단위(secondsAtUnits의 역함수)
  function unitsAtSeconds(index, rawSeconds) {
    const seconds = Math.max(0, Number(rawSeconds) || 0);
    const segments = index?.segments || [];
    if (!segments.length) return seconds * DEFAULT_TEMPO / 60 * durationUnits(4, 0);
    let segment = segments[0];
    for (const candidate of segments) {
      if (candidate.seconds <= seconds + EPS) segment = candidate;
      else break;
    }
    return segment.pos + (seconds - segment.seconds) * Math.max(1, segment.bpm) / 60 * index.beatUnits;
  }

  function cutEventsAtUnits(events, endUnits) {
    const out = [];
    for (const ev of events || []) {
      if (ev.type !== "note" && ev.type !== "rest") continue;
      const start = Number(ev.start) || 0;
      const end = start + (Number(ev.duration) || 0);
      if (start >= endUnits - EPS) continue;
      const duration = end > endUnits + EPS ? Math.round(endUnits - start) : Number(ev.duration) || 0;
      if (duration > EPS) out.push({ ...ev, duration });
    }
    return out;
  }

  // 화면용 시간표: 소리 나는 음의 시작·끝(초)과 음높이, 곡 길이.
  function getMmlTimeline(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(part => part.tempos));
    const index = buildTempoSecondIndex(tempoMap);
    const notes = [];
    let durationSeconds = 0;
    parsedParts.forEach((part, partIndex) => {
      for (const ev of part.events) {
        const endSeconds = secondsAtUnits(index, (Number(ev.start) || 0) + (Number(ev.duration) || 0));
        durationSeconds = Math.max(durationSeconds, endSeconds);
        if (ev.type !== "note" || clamp(ev.volume, 0, 15) <= 0) continue;
        notes.push({ part: partIndex, start: secondsAtUnits(index, ev.start), end: endSeconds, midi: ev.midi });
      }
    });
    return { notes, durationSeconds };
  }

  // 주법: 악보 제작자들이 자주 쓰는 연주 방법을 채널에 넣는다. 전체 길이와 다른 채널의 박자는 바뀌지 않는다.
  //  strum    화음 굴려 치기   여러 채널에서 함께 시작하는 음을 낮은 음부터 조금씩 늦게 친다(악보 A · B는 따로).
  //  echo     빈 자리 메아리   음 뒤의 쉼표에 같은 음을 여리게 한두 번 되풀이한다.
  //  restrike 긴 음 다시 치기  길게 끄는 음을 정한 간격마다 다시 친다(게임은 한 번 친 음이 3초에서 끊긴다).
  // options.techniques = { strum: { mode, parts }, echo: { mode, parts }, restrike: { mode, parts } } (parts: 채널별 true/false)
  // 메아리는 볼륨을 원래 음에 맞춰 정하므로 볼륨 단계가 모두 끝난 뒤에 부른다.
  const STRUM_STEP_CELLS = Object.freeze({ fast: 3, slow: 6 });
  const STRUM_MAX_CELLS = 24;
  const STRUM_MIN_CELLS = 24;
  const ECHO_CELLS = Object.freeze({ short: 12, long: 24 });
  const ECHO_VOLUME_DROP = 4;
  const RESTRIKE_BEATS = Object.freeze({ half: 2, bar: 4 });
  const TECHNIQUE_BEAT_CELLS = MabiTime.CELLS_PER_WHOLE / 4;

  function applyTechniquesMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const source = String(text || "");
    const none = { mml: source, strummed: 0, echoes: 0, restruck: 0, addedChars: 0 };
    const pick = (name, modes) => {
      const item = options.techniques?.[name];
      return item && Object.hasOwn(modes, item.mode) && item.parts?.some(Boolean) ? item : null;
    };
    const strum = pick("strum", STRUM_STEP_CELLS);
    const echo = pick("echo", ECHO_CELLS);
    const restrike = pick("restrike", { over3: 0, ...RESTRIKE_BEATS });
    if (!strum && !echo && !restrike) return none;

    const sourceParts = splitMmlPartsStrict(source).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");
    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(part => part.tempos));
    const index = buildTempoSecondIndex(tempoMap);
    const seconds = (from, to) => secondsAtUnits(index, to) - secondsAtUnits(index, from);
    const originals = parsedParts.map(part => mergeAdjacentRests(part.events
      .filter(ev => ev.type === "note" || ev.type === "rest")
      .map(ev => { const copy = { ...ev }; delete copy.preTempos; delete copy.postTempos; return copy; })));
    let parts = originals;
    const counts = { strummed: 0, echoes: 0, restruck: 0 };
    const touched = new Set();
    const rewrite = (item, build) => {
      parts = parts.map((events, partIndex) => {
        if (!item.parts[partIndex] || !events.length) return events;
        const out = build(events, partIndex);
        if (!out) return events;
        touched.add(partIndex);
        return mergeAdjacentRests(out);
      });
    };
    if (strum) {
      const delays = strumDelays(parts, strum, counts);
      rewrite(strum, (events, partIndex) => (delays[partIndex].size ? delayNotes(events, delays[partIndex]) : null));
    }
    if (echo) rewrite(echo, events => echoIntoRests(events, ECHO_CELLS[echo.mode] * CELL_UNITS, counts));
    if (restrike) {
      const phase = beatPhaseOf(parts);
      rewrite(restrike, events => restrikeLongNotes(events, RESTRIKE_BEATS[restrike.mode] || 0, phase, seconds, counts));
    }
    if (!touched.size) return none;

    // 템포가 첫 채널 밖에도 적혀 있으면 모든 채널을 다시 써서 첫 채널로 모은다. 아니면 바뀐 채널만 다시 쓴다.
    const renderAll = parsedParts.some((part, partIndex) => !isScoreHead(partIndex) && part.tempos.length);
    const render = (events, partIndex) => renderPart(isScoreHead(partIndex) ? injectTempoEvents(events, tempoMap) : events, {
      isMelody: isScoreHead(partIndex),
      startTempo: tempoMap[0]?.bpm || DEFAULT_TEMPO,
      tempoMap,
      forceHeader: isScoreHead(partIndex) && Boolean(events.length || parsedParts[partIndex].tempos.length),
      partIndex
    });
    let addedChars = 0;
    const outputParts = parts.map((events, partIndex) => {
      if (!touched.has(partIndex)) return renderAll ? render(events, partIndex) : sourceParts[partIndex];
      const rendered = render(events, partIndex);
      addedChars += rendered.length - render(originals[partIndex], partIndex).length;
      return rendered;
    });
    return { mml: composeMml(outputParts, { preserveEmpty: true, partCount }), ...counts, addedChars };
  }

  // 앞뒤 어느 쪽과도 슬러로 이어지지 않은, 소리 나는 음
  function isFreeNote(events, at) {
    const ev = events[at];
    return ev.type === "note" && ev.volume > 0 && !ev.slurFromPrev && !events[at + 1]?.slurFromPrev;
  }

  function strumDelays(parts, strum, counts) {
    const delays = parts.map(() => new Map());
    const chords = new Map();
    parts.forEach((events, partIndex) => {
      if (!strum.parts[partIndex]) return;
      events.forEach((ev, at) => {
        if (!isFreeNote(events, at) || ev.duration < STRUM_MIN_CELLS * CELL_UNITS) return;
        const key = `${Math.floor(partIndex / 6)}:${ev.start}`;
        if (!chords.has(key)) chords.set(key, []);
        chords.get(key).push({ partIndex, at, midi: ev.midi });
      });
    });
    for (const chord of chords.values()) {
      const pitches = [...new Set(chord.map(note => note.midi))].sort((a, b) => a - b);
      if (pitches.length < 2) continue;
      const step = Math.min(STRUM_STEP_CELLS[strum.mode], Math.floor(STRUM_MAX_CELLS / (pitches.length - 1) / 3) * 3);
      let latest = 0;
      for (const note of chord) latest = Math.max(latest, pitches.indexOf(note.midi) * step);
      // 가장 늦는 음도 원래 길이의 절반은 울려야 한다.
      if (chord.some(note => parts[note.partIndex][note.at].duration < latest * 2 * CELL_UNITS)) continue;
      for (const note of chord) {
        const delay = pitches.indexOf(note.midi) * step;
        if (delay > 0) delays[note.partIndex].set(note.at, delay * CELL_UNITS);
      }
      counts.strummed++;
    }
    return delays;
  }

  function delayNotes(events, delays) {
    const out = [];
    events.forEach((ev, at) => {
      const delay = delays.get(at);
      if (!delay) { out.push({ ...ev }); return; }
      const prev = out[out.length - 1];
      // 앞 음이 붙어 있으면 그만큼 더 끌고, 슬러 묶음 뒤나 쉼표 뒤에서는 쉰다.
      if (prev?.type === "note" && !prev.slurFromPrev) prev.duration += delay;
      else out.push({ type: "rest", start: ev.start, duration: delay });
      out.push({ ...ev, duration: ev.duration - delay });
    });
    return out;
  }

  function echoIntoRests(events, echoUnits, counts) {
    const out = [];
    let placed = 0;
    let volume = 0; // 이어진 묶음은 첫 음 볼륨으로 들린다
    events.forEach((ev, at) => {
      if (ev.type === "note" && !ev.slurFromPrev) volume = ev.volume;
      const prev = events[at - 1];
      if (ev.type !== "rest" || prev?.type !== "note") { out.push({ ...ev }); return; }
      let left = ev.duration;
      const first = Math.round(volume) - ECHO_VOLUME_DROP;
      const times = left >= echoUnits * 4 ? 2 : left >= echoUnits * 2 ? 1 : 0;
      for (let n = 0; n < times; n++) {
        const echoVolume = first - n * ECHO_VOLUME_DROP;
        if (echoVolume < 2) break;
        out.push({ type: "note", midi: prev.midi, volume: echoVolume, start: 0, duration: echoUnits });
        left -= echoUnits;
        placed++;
      }
      if (left > 0) out.push({ ...ev, duration: left });
    });
    counts.echoes += placed;
    return placed ? out : null;
  }

  // 박이 시작되는 자리: 한 박 이상 울리는 음이 가장 많이 시작하는 위치(못갖춘마디로 시작한 곡은 0이 아닐 수 있다).
  function beatPhaseOf(parts) {
    const beat = TECHNIQUE_BEAT_CELLS * CELL_UNITS;
    const votes = new Map([[0, 0]]);
    for (const events of parts) for (const ev of events) {
      if (ev.type === "note" && ev.duration >= beat) votes.set(ev.start % beat, (votes.get(ev.start % beat) || 0) + 1);
    }
    let best = 0;
    for (const [phase, count] of votes) if (count > votes.get(best)) best = phase;
    return best;
  }

  function restrikeLongNotes(events, everyBeats, phase, seconds, counts) {
    const limit = Number(window.MabiUtils?.MABI_MAX_SUSTAIN_SECONDS) || 3;
    const beat = TECHNIQUE_BEAT_CELLS * CELL_UNITS;
    const out = [];
    let added = 0;
    events.forEach((ev, at) => {
      const total = isFreeNote(events, at) ? seconds(ev.start, ev.start + ev.duration) : 0;
      let step = everyBeats * beat;
      if (!step) {
        // 3초를 넘는 음만: 고르게 나누되 박 · 반 박 · 1/4박 순으로 맞는 단위를 쓴다.
        if (total <= limit + 0.05) { out.push({ ...ev }); return; }
        const pieces = Math.ceil(total / limit - EPS);
        for (const unit of [beat, beat / 2, beat / 4]) {
          step = Math.ceil(ev.duration / pieces / unit - EPS) * unit;
          if (seconds(ev.start, ev.start + step) <= limit + 0.05) break;
        }
      } else {
        // 느린 곡에서는 간격이 3초를 넘지 않게 줄인다.
        while (step > beat && seconds(ev.start, ev.start + step) > limit + 0.05) step /= 2;
      }
      const cuts = [];
      if (total > 0) {
        // 박에서 벗어나 시작한 음도 다시 치는 자리는 박 위에 둔다.
        const offBeat = (((phase - ev.start) % beat) + beat) % beat;
        const lead = everyBeats && step + offBeat < ev.duration && seconds(ev.start, ev.start + step + offBeat) <= limit + 0.05 ? offBeat : 0;
        const tail = everyBeats ? beat : beat / 4;
        for (let cut = step + lead; ev.duration - cut >= tail; cut += step) cuts.push(cut);
      }
      [0, ...cuts].forEach((from, n) => out.push({ ...ev, start: ev.start + from, duration: (cuts[n] ?? ev.duration) - from }));
      added += cuts.length;
    });
    counts.restruck += added;
    return added ? out : null;
  }

  // 시작·종료(초) 사이만 남긴다. 걸친 음은 경계에서 자르고, 시작 지점의 템포를 첫 템포로 쓴다.
  function trimTimeRangeMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const startSeconds = Math.max(0, Number(options.startSeconds) || 0);
    const endValue = options.endSeconds == null ? NaN : Number(options.endSeconds);
    const hasEnd = Number.isFinite(endValue) && endValue > startSeconds + EPS;
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");
    if (startSeconds <= EPS && !hasEnd) return { mml: String(text || ""), parts: sourceParts, changed: false };
    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(part => part.tempos));
    const hasAnyContent = parsedParts.some(part => part.events.length || part.tempos.length || String(part.raw || "").trim());
    const index = buildTempoSecondIndex(tempoMap);
    // 자르는 지점은 공용 칸(1/48박)에 맞춘다. 남은 길이가 쓸 수 없는 칸 수(1 · 2 · 5칸)이면 렌더러가 가장 가까운 길이로 고친다.
    const TRIM_GRID = CELL_UNITS;
    const snap = units => Math.max(0, Math.round(units / TRIM_GRID) * TRIM_GRID);
    const startUnits = snap(unitsAtSeconds(index, startSeconds));
    const endUnits = hasEnd ? Math.max(startUnits + TRIM_GRID, snap(unitsAtSeconds(index, endValue))) : Infinity;
    const keptTempo = tempoMap.filter(t => t.pos <= EPS || t.pos < endUnits - EPS);
    const shiftedTempo = startUnits > 0 ? shiftTempoMapAfterTrim(keptTempo, startUnits) : keptTempo;
    const outputParts = parsedParts.map((part, partIndex) => {
      let events = Number.isFinite(endUnits) ? cutEventsAtUnits(part.events, endUnits) : part.events.filter(ev => ev.type === "note" || ev.type === "rest").map(ev => ({ ...ev }));
      events = startUnits > 0 ? shiftEventsAfterTrim(events, startUnits) : mergeAdjacentRests(normalizeEventStarts(events));
      if (events[0]?.slurFromPrev) delete events[0].slurFromPrev;
      if (isScoreHead(partIndex)) events = injectTempoEvents(events, shiftedTempo);
      return renderPart(events, {
        isMelody: isScoreHead(partIndex),
        startTempo: shiftedTempo[0]?.bpm || DEFAULT_TEMPO,
        tempoMap: shiftedTempo,
        forceHeader: isScoreHead(partIndex) && hasAnyContent,
        partIndex
      });
    });
    return { mml: composeMml(outputParts, { preserveEmpty: true, partCount }), parts: outputParts, startUnits, endUnits, changed: true };
  }

  function shiftTempoMapAfterTrim(tempoMap, trimUnits) {
    const current = tempoAt(tempoMap, trimUnits);
    const shifted = [{ pos: 0, bpm: current, order: -1 }];
    let order = 0;
    for (const t of tempoMap || []) {
      if (t.pos > trimUnits + EPS) shifted.push({ pos: Math.round(t.pos - trimUnits), bpm: t.bpm, order: order++ });
    }
    return normalizeTempoEvents(shifted);
  }

  function prependRestToEvents(events, addUnits) {
    const out = [{ type: "rest", start: 0, duration: addUnits }];
    for (const ev of events || []) {
      if (ev.type !== "note" && ev.type !== "rest") continue;
      out.push({ ...ev, start: Math.round((Number(ev.start) || 0) + addUnits) });
    }
    return mergeAdjacentRests(normalizeEventStarts(out));
  }

  function buildTempoMapWithLeadingSilence(tempoMap, addUnits) {
    const originalStartTempo = tempoAt(tempoMap, 0);
    const out = [{ pos: 0, bpm: DEFAULT_TEMPO, order: -2 }];
    let order = 0;
    if (originalStartTempo !== DEFAULT_TEMPO) out.push({ pos: addUnits, bpm: originalStartTempo, order: order++ });
    for (const t of tempoMap || []) {
      if (t.pos <= EPS) continue;
      out.push({ pos: Math.round(t.pos + addUnits), bpm: t.bpm, order: order++ });
    }
    return normalizeTempoEvents(out);
  }


  function splitMmlPages(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, options.partCount || 6));
    const maxChars = Math.max(200, Math.round(Number(options.maxChars || options.maxPartChars || 2400)));
    // 분할 탐색은 마지막 허용 위치에서 뒤→앞으로 진행한다.
    // searchEndPercent는 "앞에서부터 몇 % 지점까지 탐색할지"를 뜻한다.
    // 예: 80이면 maxChars 2,400 기준 약 1,920자 지점까지 역방향 탐색한다.
    // 기존 searchSlackChars 옵션은 외부/이전 호출부 호환을 위해 계속 지원한다.
    const requestedSearchEndPercent = Number(options.searchEndPercent);
    const hasSearchEndPercent = options.searchEndPercent !== undefined
      && options.searchEndPercent !== null
      && Number.isFinite(requestedSearchEndPercent);
    const searchEndPercent = hasSearchEndPercent
      ? Math.max(0, Math.min(100, requestedSearchEndPercent))
      : null;
    const searchSlackChars = hasSearchEndPercent
      ? Math.max(0, maxChars - Math.round(maxChars * searchEndPercent / 100))
      : Math.max(0, Math.round(Number(options.searchSlackChars ?? (maxChars / 2))));
    const searchMinChars = hasSearchEndPercent
      ? Math.round(maxChars * searchEndPercent / 100)
      : Math.max(0, maxChars - searchSlackChars);
    // 공통 공백 길이 평가는 2박을 상한으로 둔다. 기존 minCommonSilenceBeats 옵션명도 하위 호환한다.
    const maxCommonSilenceUnits = Math.max(0, Math.round(Number(options.maxCommonSilenceBeats ?? options.minCommonSilenceBeats ?? 2) * durationUnits(4, 0)));
    const maxPages = Math.max(1, Math.min(200, Math.round(Number(options.maxPages || 120))));

    let sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    // dropSilent: 나눠 복사하는 결과에서 V0 음을 지운다(나누는 자리 표시는 V0이 있는 원문의 위치를 그대로 가리킨다).
    if (options.dropSilent) {
      const cleaned = removeSilentNotesMml(text, { partCount });
      if (cleaned.removed) {
        sourceParts = cleaned.parts.slice();
        for (const part of parsedParts) part.events = silentEventsToRests(part.events).events;
      }
    }
    const sourceLengths = sourceParts.map(part => String(part || "").length);
    const tempoMap = normalizeTempoEvents(parsedParts.flatMap(p => p.tempos));
    const splitTempoSecondIndex = buildTempoSecondIndex(tempoMap);
    const totalUnits = Math.max(
      0,
      ...parsedParts.map(p => partMusicalEnd(p.events)),
      ...tempoMap.map(t => t.pos || 0)
    );

    // Reuse a previously discovered timing plan when option changes preserve the
    // score timeline. Re-render each page once and fall back to a full search only
    // when a cached boundary now exceeds the character limit or no longer covers
    // the complete score.
    const preferredPages = Array.isArray(options.preferredPages) ? options.preferredPages : null;
    if (preferredPages?.length && totalUnits > EPS) {
      const reusedPages = [];
      let expectedStart = 0;
      let validPlan = true;
      for (let index = 0; index < preferredPages.length; index++) {
        const preferred = preferredPages[index] || {};
        const start = Math.max(0, Math.min(totalUnits, Math.round(Number(preferred.start) || 0)));
        const end = Math.max(start, Math.min(totalUnits, Math.round(Number(preferred.end) || 0)));
        const nextStart = Math.max(end, Math.min(totalUnits, Math.round(Number(preferred.nextStart ?? end) || 0)));
        if (Math.abs(start - expectedStart) > EPS || end <= start + EPS) {
          validPlan = false;
          break;
        }
        const rendered = renderPageSegment(parsedParts, tempoMap, start, end, partCount);
        const maxPartLength = Math.max(0, ...rendered.lengths);
        if (maxPartLength > maxChars) {
          validPlan = false;
          break;
        }
        reusedPages.push({
          index: index + 1,
          mml: rendered.mml,
          parts: rendered.parts,
          lengths: rendered.lengths,
          maxPartLength,
          start,
          end,
          nextStart,
          startSeconds: secondsAtUnits(splitTempoSecondIndex, start),
          endSeconds: secondsAtUnits(splitTempoSecondIndex, end),
          nextStartSeconds: secondsAtUnits(splitTempoSecondIndex, nextStart),
          sourcePositions: locateSplitSourcePositions(parsedParts, end),
          skippedUnits: Math.max(0, nextStart - end),
          reason: "cached-boundary",
          warning: ""
        });
        expectedStart = nextStart;
        if (expectedStart >= totalUnits - EPS) break;
      }
      if (validPlan && reusedPages.length && expectedStart >= totalUnits - EPS) {
        return {
          pages: reusedPages,
          maxChars,
          searchSlackChars,
          maxCommonSilenceUnits,
          minCommonSilenceUnits: maxCommonSilenceUnits,
          totalUnits,
          warnings: [],
          reusedPreferredPages: true
        };
      }
    }

    // 원본의 모든 채널이 제한 글자 수 이하면 분할 지점을 찾지 않는다.
    // 렌더링 과정에서 헤더나 쉼표가 추가되어 길이가 늘더라도 사용자가 입력한
    // 각 채널 자체가 제한 안에 있다면 원문을 한 페이지로 그대로 제공한다.
    if (sourceLengths.every(length => length <= maxChars)) {
      const mml = composeMml(sourceParts, { preserveEmpty: true, partCount });
      return {
        pages: [{
          index: 1,
          mml,
          parts: sourceParts.slice(),
          lengths: sourceLengths,
          maxPartLength: Math.max(0, ...sourceLengths),
          start: 0,
          end: totalUnits,
          nextStart: totalUnits,
          startSeconds: 0,
          endSeconds: secondsAtUnits(splitTempoSecondIndex, totalUnits),
          nextStartSeconds: secondsAtUnits(splitTempoSecondIndex, totalUnits),
          sourcePositions: locateSplitSourcePositions(parsedParts, totalUnits),
          skippedUnits: 0,
          reason: "within-limit",
          warning: ""
        }],
        maxChars,
        searchSlackChars,
        maxCommonSilenceUnits,
        minCommonSilenceUnits: maxCommonSilenceUnits,
        totalUnits,
        warnings: []
      };
    }

    if (totalUnits <= EPS) {
      const optimized = optimizeMml(text, { partCount });
      return {
        pages: [{
          index: 1,
          mml: optimized.mml,
          parts: optimized.parts,
          lengths: optimized.parts.map(p => p.length),
          maxPartLength: Math.max(0, ...optimized.parts.map(p => p.length)),
          start: 0,
          end: 0,
          nextStart: 0,
          startSeconds: 0,
          endSeconds: 0,
          nextStartSeconds: 0,
          sourcePositions: locateSplitSourcePositions(parsedParts, 0),
          skippedUnits: 0,
          reason: "empty",
          warning: ""
        }],
        maxChars,
        searchSlackChars,
        maxCommonSilenceUnits,
        minCommonSilenceUnits: maxCommonSilenceUnits,
        totalUnits,
        warnings: []
      };
    }

    const pages = [];
    const warnings = [];
    let pageStart = 0;
    let guard = 0;

    while (pageStart < totalUnits - EPS && guard++ < maxPages) {
      const cut = choosePageCut(parsedParts, tempoMap, pageStart, totalUnits, {
        partCount,
        maxChars,
        searchMinChars,
        strictSearchEnd: hasSearchEndPercent,
        maxCommonSilenceUnits
      });

      let pageEnd = Math.max(pageStart, Math.min(totalUnits, cut.end));
      let nextStart = Math.max(pageEnd, Math.min(totalUnits, cut.nextStart));
      if (pageEnd <= pageStart + EPS && totalUnits > pageStart + EPS) {
        pageEnd = Math.min(totalUnits, pageStart + durationUnits(4, 0));
        nextStart = pageEnd;
        cut.reason = "forced";
        cut.warning = tr("split.warn_forced_beat");
      }

      const rendered = renderPageSegment(parsedParts, tempoMap, pageStart, pageEnd, partCount);
      const page = {
        index: pages.length + 1,
        mml: rendered.mml,
        parts: rendered.parts,
        lengths: rendered.lengths,
        maxPartLength: Math.max(0, ...rendered.lengths),
        start: pageStart,
        end: pageEnd,
        nextStart,
        startSeconds: secondsAtUnits(splitTempoSecondIndex, pageStart),
        endSeconds: secondsAtUnits(splitTempoSecondIndex, pageEnd),
        nextStartSeconds: secondsAtUnits(splitTempoSecondIndex, nextStart),
        sourcePositions: locateSplitSourcePositions(parsedParts, pageEnd),
        skippedUnits: Math.max(0, nextStart - pageEnd),
        reason: cut.reason,
        warning: cut.warning || ""
      };
      pages.push(page);
      if (page.maxPartLength > maxChars) {
        warnings.push(tr("split.warn_page_over", [page.index, page.maxPartLength, maxChars]));
      }
      if (page.warning) warnings.push(tr("split.warn_page", [page.index, page.warning]));

      if (nextStart <= pageStart + EPS) break;
      pageStart = nextStart;
    }

    if (guard >= maxPages && pageStart < totalUnits - EPS) {
      warnings.push(tr("split.warn_too_many_pages"));
    }

    return {
      pages,
      maxChars,
      searchSlackChars,
      maxCommonSilenceUnits,
      minCommonSilenceUnits: maxCommonSilenceUnits,
      totalUnits,
      warnings
    };
  }

  function locateSplitSourcePositions(parsedParts, boundaryUnits) {
    const target = Math.max(0, Math.round(Number(boundaryUnits) || 0));
    return Array.from(parsedParts || []).map(part => {
      const rawLength = String(part?.raw || "").length;
      const anchors = [];
      for (const event of part?.events || []) {
        const start = Math.max(0, Number(event?.start) || 0);
        const duration = Math.max(0, Number(event?.duration) || 0);
        const sourceStart = Number(event?.sourceStart);
        if (!Number.isFinite(sourceStart) || sourceStart < 0) continue;
        anchors.push({
          pos: start,
          end: start + duration,
          sourceStart: Math.min(rawLength, Math.round(sourceStart)),
          sourceEnd: Math.min(rawLength, Math.max(0, Math.round(Number(event?.sourceEnd) || sourceStart)))
        });
      }
      for (const tempo of part?.tempos || []) {
        const sourceStart = Number(tempo?.sourceStart);
        if (!Number.isFinite(sourceStart) || sourceStart < 0) continue;
        const pos = Math.max(0, Number(tempo?.pos) || 0);
        anchors.push({
          pos,
          end: pos,
          sourceStart: Math.min(rawLength, Math.round(sourceStart)),
          sourceEnd: Math.min(rawLength, Math.max(0, Math.round(Number(tempo?.sourceEnd) || sourceStart)))
        });
      }
      anchors.sort((a, b) => a.pos - b.pos || a.sourceStart - b.sourceStart || a.sourceEnd - b.sourceEnd);
      const crossing = anchors.find(anchor => anchor.pos < target - EPS && anchor.end > target + EPS);
      if (crossing) return crossing.sourceStart;
      const next = anchors.find(anchor => anchor.pos >= target - EPS);
      if (next) return next.sourceStart;
      return rawLength;
    });
  }

  function choosePageCut(parsedParts, tempoMap, pageStart, totalUnits, options) {
    const { partCount, maxChars, searchMinChars, strictSearchEnd, maxCommonSilenceUnits } = options;
    const measureCache = new Map();
    const measure = (end) => {
      const key = String(Math.round(end));
      if (!measureCache.has(key)) {
        const safeEnd = Math.max(pageStart, Math.min(totalUnits, Math.round(end)));
        try {
          const rendered = renderPageSegment(parsedParts, tempoMap, pageStart, safeEnd, partCount);
          measureCache.set(key, {
            end: safeEnd,
            maxLen: Math.max(0, ...rendered.lengths),
            lengths: rendered.lengths
          });
        } catch (_) {
          measureCache.set(key, {
            end: safeEnd,
            maxLen: Infinity,
            lengths: []
          });
        }
      }
      return measureCache.get(key);
    };

    const wholeEstimate = estimatePageMaxLength(parsedParts, pageStart, totalUnits);
    if (wholeEstimate <= maxChars) {
      const whole = measure(totalUnits);
      if (whole.maxLen <= maxChars) {
        return { end: totalUnits, nextStart: totalUnits, reason: "last", warning: "" };
      }
    }

    const candidateEnds = collectBoundaryPoints(parsedParts, pageStart, totalUnits)
      .filter(pos => pos > pageStart + EPS && pos <= totalUnits + EPS)
      .sort((a, b) => a - b);
    if (!candidateEnds.length || candidateEnds[candidateEnds.length - 1] !== Math.round(totalUnits)) {
      candidateEnds.push(Math.round(totalUnits));
    }

    // The search itself is shared with the editor (split-search.js); this only describes the score to it.
    const found = window.MabiSplitSearch.searchBoundary({
      start: pageStart,
      candidates: candidateEnds,
      hintIndex: findEstimatedBestIndex(parsedParts, pageStart, candidateEnds, maxChars),
      measure,
      maxChars,
      searchMinChars,
      strict: strictSearchEnd,
      busy: getSplitBusyIntervals(parsedParts),
      maxSilence: maxCommonSilenceUnits,
      countClean: pos => countSafeChannelsAt(parsedParts, pos),
      channelCount: partCount,
      minAdvance: 1,
      norm: Math.round,
      eps: EPS
    });
    const warning = found.reason === "partial-boundary"
      ? tr("split.warn_partial_safe", [found.cleanChannels, partCount])
      : (found.reason === "char-limit" ? tr("split.warn_char_limit") : "");
    return { end: found.end, nextStart: found.nextStart, reason: found.reason, warning };
  }


  function findEstimatedBestIndex(parsedParts, pageStart, candidates, maxChars) {
    let lo = 0;
    let hi = candidates.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const est = estimatePageMaxLength(parsedParts, pageStart, candidates[mid]);
      if (est <= maxChars) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  function lowerBoundNoteStart(notes, value) {
    let lo = 0;
    let hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (notes[mid].start < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function getSplitPartNotes(part) {
    if (!part) return [];
    if (Array.isArray(part.__splitNotes)) return part.__splitNotes;
    const notes = (part.events || [])
      .filter(ev => ev.type === "note")
      .map(ev => ({ ...ev, end: ev.start + ev.duration }))
      .sort((a, b) => a.start - b.start || a.midi - b.midi);
    try { Object.defineProperty(part, "__splitNotes", { value: notes, configurable: true }); }
    catch (_) { part.__splitNotes = notes; }
    return notes;
  }

  function estimatePageMaxLength(parsedParts, start, end) {
    let max = 0;
    for (const part of parsedParts || []) {
      const notes = getSplitPartNotes(part);
      let count = 0;
      let gaps = 0;
      let lastEnd = 0;
      let index = lowerBoundNoteStart(notes, start - EPS);
      for (; index < notes.length; index++) {
        const ev = notes[index];
        if (ev.start >= end - EPS) break;
        if (ev.end <= start + EPS) continue;
        const localStart = Math.max(0, ev.start - start);
        if (localStart > lastEnd + EPS) gaps++;
        count++;
        lastEnd = Math.max(lastEnd, Math.min(ev.end, end) - start);
      }
      if (count || gaps) {
        // 실제 최적화는 반복 길이/옥타브/볼륨을 꽤 줄이므로 보수적인 근사만 사용한다.
        max = Math.max(max, 10 + count * 1.35 + gaps * 2.4);
      }
    }
    return max;
  }

  function renderPageSegment(parsedParts, tempoMap, start, end, partCount) {
    start = Math.max(0, Math.round(start));
    end = Math.max(start, Math.round(end));
    const currentTempo = tempoAt(tempoMap, start);
    const relTempoMap = [{ pos: 0, bpm: currentTempo }];
    for (const t of tempoMap || []) {
      if (t.pos > start + EPS && t.pos < end - EPS) relTempoMap.push({ pos: Math.round(t.pos - start), bpm: t.bpm });
    }
    const hasAnyNotes = parsedParts.some(part => {
      const notes = getSplitPartNotes(part);
      const index = lowerBoundNoteStart(notes, start - EPS);
      return Boolean(notes[index] && notes[index].start < end - EPS);
    });
    const hasTempoInside = relTempoMap.length > 1;
    const outputParts = [];
    for (let i = 0; i < partCount; i++) {
      let events = buildPartSegmentEvents(parsedParts[i], start, end);
      if (isScoreHead(i)) events = injectTempoEvents(events, relTempoMap);
      outputParts.push(renderPartFast(events, {
        isMelody: isScoreHead(i),
        startTempo: currentTempo,
        forceHeader: isScoreHead(i) && (hasAnyNotes || hasTempoInside),
        partIndex: i
      }));
    }
    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    return { mml, parts: outputParts, lengths: outputParts.map(part => String(part || "").length) };
  }

  function buildPartSegmentEvents(part, start, end) {
    const notes = getSplitPartNotes(part);
    const out = [];
    let cursor = 0;
    let index = lowerBoundNoteStart(notes, start - EPS);
    for (; index < notes.length; index++) {
      const note = notes[index];
      if (note.start >= end - EPS) break;
      if (note.end <= start + EPS) continue;
      const localStart = Math.max(0, Math.round(note.start - start));
      if (localStart > cursor) {
        out.push({ type: "rest", start: cursor, duration: localStart - cursor });
        cursor = localStart;
      }
      const clippedEnd = Math.min(note.end, end);
      const dur = Math.max(0, Math.round(clippedEnd - note.start));
      if (dur <= 0) continue;
      const segmentEvent = { type: "note", start: cursor, duration: dur, midi: note.midi, volume: note.volume };
      // 슬러는 앞 음이 같은 쪽에 붙어 있을 때만 유지한다.
      const lastOut = out[out.length - 1];
      if (note.slurFromPrev && lastOut?.type === "note" && Math.abs(lastOut.start + lastOut.duration - cursor) < EPS && Math.abs(note.start - start - cursor) < EPS) segmentEvent.slurFromPrev = true;
      out.push(segmentEvent);
      cursor += dur;
    }
    return mergeAdjacentRests(normalizeEventStarts(out));
  }

  function tempoAt(tempoMap, pos) {
    let bpm = DEFAULT_TEMPO;
    for (const t of tempoMap || []) {
      if (t.pos <= pos + EPS) bpm = t.bpm;
      else break;
    }
    return bpm;
  }

  function partMusicalEnd(events) {
    let end = 0;
    for (const ev of events || []) {
      if (ev.type === "note" || ev.type === "rest") end = Math.max(end, ev.start + ev.duration);
    }
    return end;
  }

  function collectAllNotes(parsedParts) {
    if (Array.isArray(parsedParts?.__splitAllNotes)) return parsedParts.__splitAllNotes;
    const notes = [];
    for (let p = 0; p < (parsedParts || []).length; p++) {
      for (const ev of getSplitPartNotes(parsedParts[p])) {
        notes.push({ part: p, start: ev.start, end: ev.end, midi: ev.midi });
      }
    }
    notes.sort((a, b) => a.start - b.start || a.end - b.end || a.part - b.part || a.midi - b.midi);
    try { Object.defineProperty(parsedParts, "__splitAllNotes", { value: notes, configurable: true }); }
    catch (_) { parsedParts.__splitAllNotes = notes; }
    return notes;
  }

  function getSplitBusyIntervals(parsedParts) {
    if (Array.isArray(parsedParts?.__splitBusyIntervals)) return parsedParts.__splitBusyIntervals;
    const busy = [];
    for (const note of collectAllNotes(parsedParts)) {
      if (!note || note.end <= note.start + EPS) continue;
      const last = busy[busy.length - 1];
      if (!last || note.start > last.end + EPS) {
        busy.push({ start: note.start, end: note.end });
      } else if (note.end > last.end) {
        last.end = note.end;
      }
    }
    try { Object.defineProperty(parsedParts, "__splitBusyIntervals", { value: busy, configurable: true }); }
    catch (_) { parsedParts.__splitBusyIntervals = busy; }
    return busy;
  }

  function collectBoundaryPoints(parsedParts, from, to) {
    const set = new Set([Math.round(to)]);
    for (const n of collectAllNotes(parsedParts)) {
      if (n.start > from + EPS && n.start < to + EPS) set.add(Math.round(n.start));
      if (n.end > from + EPS && n.end < to + EPS) set.add(Math.round(n.end));
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  function countSafeChannelsAt(parsedParts, pos) {
    let safe = 0;
    for (const part of parsedParts) {
      const notes = getSplitPartNotes(part);
      const nextIndex = lowerBoundNoteStart(notes, pos - EPS);
      const previous = nextIndex > 0 ? notes[nextIndex - 1] : null;
      const active = Boolean(previous && previous.start < pos - EPS && previous.end > pos + EPS);
      if (!active) safe++;
    }
    return safe;
  }

  function splitMmlPartsStrict(text) {
    let s = String(text || "").replace(/^\uFEFF/, "").trim();
    const m = s.match(/^\s*MML\s*@([\s\S]*?)\s*;?\s*$/i);
    if (m) s = m[1];
    if (/\[|\]/.test(s)) throw new Error(tr("mml.err_brackets"));
    if (s === "") return [];
    return s.split(",").map(part => normalizeCommandCase(part.trim()));
  }



  function normalizeCommandCase(text) {
    return String(text || "").replace(/[A-Za-z]/g, ch => {
      const lower = ch.toLowerCase();
      if ("tolv".includes(lower)) return lower.toUpperCase();
      if ("rnabcdefg".includes(lower)) return lower;
      return ch;
    });
  }

  function parsePart(input, partIndex, options = {}) {
    const s = normalizeCommandCase(String(input || "").replace(/^\s*MML\s*@/i, "").replace(/;\s*$/g, "").trim());
    let i = 0;
    let pos = 0;
    let octave = DEFAULT_OCTAVE;
    let defaultUnits = durationUnits(DEFAULT_LENGTH, 0);
    let volume = DEFAULT_VOLUME;
    let order = 0;
    let pendingTie = false;
    let lastTieTarget = null;
    let chainStartMidi = null;
    const events = [];
    const tempos = [];

    const fail = message => { throw new Error(tr("mml.err_part_detail", [partIndex + 1, message])); };
    const skipSpace = () => { while (i < s.length && /\s/.test(s[i])) i++; };
    const readNumber = () => {
      const start = i;
      while (i < s.length && /\d/.test(s[i])) i++;
      return i > start ? { value: Number(s.slice(start, i)), text: s.slice(start, i) } : null;
    };
    const readDotsCount = () => {
      let dots = 0;
      while (s[i] === ".") { dots++; i++; }
      return dots;
    };
    const readLengthUnits = () => {
      const n = readNumber();
      const dots = readDotsCount();
      if (!n) return durationUnitsFromBase(defaultUnits, dots);
      if (!isUsableInputLength(n.value)) fail(tr("mml.err_length_full", [n.value]));
      return durationUnits(n.value, dots);
    };
    const readNoteToken = () => {
      skipSpace();
      const sourceStart = i;
      const ch = s[i]?.toLowerCase();
      if (!(ch in NOTE_BASE) && ch !== "r" && ch !== "n") return null;
      if (ch === "r") {
        i++;
        const duration = readLengthUnits();
        return { kind: "rest", duration, sourceStart, sourceEnd: i };
      }
      if (ch === "n") {
        i++;
        const num = readNumber();
        if (!num) fail(tr("mml.err_n_required"));
        if (num.value < 0 || num.value > 127) fail(tr("mml.err_n_range", [num.value]));
        const duration = durationUnitsFromBase(defaultUnits, readDotsCount());
        if (num.value === 0) return { kind: "rest", duration, sourceStart, sourceEnd: i };
        // N 코드 기준(o4 c = 48)은 MabiUtils가 정한다.
        return { kind: "note", midi: Math.min(127, window.MabiUtils.nCodeToMidi(num.value)), duration, volume, sourceStart, sourceEnd: i };
      }
      i++;
      let semitone = NOTE_BASE[ch];
      if (s[i] === "+" || s[i] === "#") { semitone++; i++; }
      else if (s[i] === "-") { semitone--; i++; }
      const midi = (octave + 1) * 12 + semitone;
      const duration = readLengthUnits();
      return { kind: "note", midi, duration, volume, sourceStart, sourceEnd: i };
    };
    const appendToken = token => {
      if (!Number.isFinite(token.duration) || token.duration <= 0) {
        fail(tr("mml.err_tiny_fraction"));
      }
      token.duration = quantizeInputDurationUnits(token.duration);

      let slurred = false;
      if (pendingTie) {
        if (!lastTieTarget) fail(tr("mml.err_tie_before"));
        if (lastTieTarget.kind !== token.kind) fail(tr("mml.err_tie_same"));
        if (token.kind === "note" ? window.MabiUtils.isTiePitch(lastTieTarget.midi, token.midi) : lastTieTarget.midi === token.midi) {
          lastTieTarget.event.duration += token.duration;
          if (Number.isFinite(token.sourceEnd)) lastTieTarget.event.sourceEnd = Math.max(Number(lastTieTarget.event.sourceEnd) || 0, token.sourceEnd);
          pos += token.duration;
          pendingTie = false;
          return;
        }
        // 음높이가 다른 두 음을 &로 잇는 것은 슬러다. 뒤의 음은 새로 울리지 않고 음높이만 바뀐다.
        if (token.kind !== "note") fail(tr("mml.err_tie_same"));
        slurred = true;
        pendingTie = false;
        // SLUR_WINDOW_RULE(임시, utils.js 참고): 첫 음 기준 E~D#(12반음) 창 안에서 음 이름만으로 음높이가 정해지고 볼륨은 첫 음의 것을 쓴다.
        if (chainStartMidi != null) token.midi = window.MabiUtils.slurFoldMidi(chainStartMidi, token.midi);
        if (lastTieTarget.event?.volume != null && window.MabiUtils.isMabinogiMmlRule()) token.volume = lastTieTarget.event.volume;
      }

      const sourceStart = Number.isFinite(token.sourceStart) ? token.sourceStart : -1;
      const sourceEnd = Number.isFinite(token.sourceEnd) ? token.sourceEnd : sourceStart;
      const ev = token.kind === "note"
        ? { type: "note", start: pos, duration: token.duration, midi: token.midi, volume: token.volume, sourceStart, sourceEnd }
        : { type: "rest", start: pos, duration: token.duration, sourceStart, sourceEnd };
      if (slurred) ev.slurFromPrev = true;
      else if (token.kind === "note") chainStartMidi = token.midi;
      events.push(ev);
      pos += token.duration;
      lastTieTarget = { kind: token.kind, midi: token.midi, event: ev };
    };

    while (i < s.length) {
      skipSpace();
      if (i >= s.length) break;
      const commandStart = i;
      const raw = s[i];
      const ch = raw.toLowerCase();

      if (ch in NOTE_BASE || ch === "r" || ch === "n") {
        appendToken(readNoteToken());
      } else if (ch === "&") {
        i++;
        if (!lastTieTarget) fail(tr("mml.err_tie_before"));
        if (pendingTie) fail(tr("mml.err_tie_repeat"));
        pendingTie = true;
      } else if (ch === "t") {
        i++;
        const n = readNumber();
        if (!n) fail(tr("mml.err_t_required"));
        if (n.value < 32 || n.value > 255) fail(tr("mml.err_t_range", [n.value]));
        tempos.push({
          pos,
          bpm: n.value,
          part: partIndex,
          order: partIndex * 100000000 + order++,
          sourceStart: commandStart,
          sourceEnd: i
        });
      } else if (ch === "o") {
        i++;
        const n = readNumber();
        if (!n) fail(tr("mml.err_o_required"));
        if (n.value < 0 || n.value > 9) fail(tr("mml.err_o_range", [n.value]));
        octave = n.value;
      } else if (ch === "l") {
        i++;
        const n = readNumber();
        const dots = readDotsCount();
        if (!n || !isUsableInputLength(n.value)) fail(tr("mml.err_l_range"));
        defaultUnits = quantizeInputDurationUnits(durationUnits(n.value, dots));
      } else if (ch === "v") {
        i++;
        const n = readNumber();
        if (!n) fail(tr("mml.err_v_required"));
        if (n.value < 0 || n.value > 15) fail(tr("mml.err_v_range", [n.value]));
        volume = n.value;
      } else if (raw === ">") {
        i++;
        octave++;
        if (octave > 9) fail(tr("mml.err_octave_high"));
      } else if (raw === "<") {
        i++;
        octave--;
        if (octave < 0) fail(tr("mml.err_octave_low"));
      } else if (raw === ";") {
        i++;
        break;
      } else {
        fail(tr("mml.err_unknown_char", [raw]));
      }
    }
    if (pendingTie) fail(tr("mml.err_tie_after"));

    return { raw: s, events: options.mergeRests === false ? normalizeEventStarts(events) : mergeAdjacentRests(events), tempos, length: pos };
  }

  function mergeAdjacentRests(events) {
    const out = [];
    for (const ev of events) {
      const last = out[out.length - 1];
      if (ev.type === "rest" && last?.type === "rest" && !ev.preTempos?.length && !last.preTempos?.length) {
        last.duration += ev.duration;
      } else {
        out.push({ ...ev });
      }
    }
    let pos = 0;
    for (const ev of out) { ev.start = pos; pos += ev.duration; }
    return out;
  }

  function normalizeTargetPartIndexes(options = {}, partCount = 6) {
    if (Array.isArray(options.targetPartIndexes)) {
      const set = new Set();
      for (const raw of options.targetPartIndexes) {
        const index = Number(raw);
        if (Number.isInteger(index) && index >= 0 && index < partCount) set.add(index);
      }
      return set;
    }
    if (Number.isInteger(options.targetPartIndex)) {
      return new Set([Math.max(0, Math.min(partCount - 1, options.targetPartIndex))]);
    }
    return null;
  }


  function normalizeRestTrimThreshold(options = {}) {
    if (options.all || String(options.denom || options.threshold || "").toLowerCase() === "all") {
      return { all: true, units: Infinity, denom: null };
    }
    const rawDenom = options.denom ?? options.thresholdDenom ?? options.threshold ?? 32;
    const dotted = /^d(\d+)$/i.exec(String(rawDenom));
    const denom = dotted ? Number(dotted[1]) : Number(rawDenom);
    const dots = dotted ? 1 : 0;
    if (!VALID_LENGTHS.includes(denom) || denom < 4) {
      throw new Error(tr("rest.err_limit"));
    }
    return { all: false, units: durationUnits(denom, dots), denom, dots };
  }

  function countAbsorbableShortRests(events, threshold) {
    let hasAbsorbableNote = false;
    let count = 0;

    for (const ev of events || []) {
      if (ev.type === "note") {
        hasAbsorbableNote = true;
        continue;
      }

      if (ev.type === "rest") {
        const canDelete = threshold.all || (Number.isFinite(ev.duration) && ev.duration <= threshold.units + EPS);
        if (canDelete && hasAbsorbableNote) {
          count++;
          continue;
        }
        hasAbsorbableNote = false;
        continue;
      }

      hasAbsorbableNote = false;
    }

    return count;
  }

  function absorbShortRests(events, threshold, tempoMap = []) {
    const out = [];
    let lastAbsorbableNote = null;
    let removed = 0;
    let removedUnits = 0;

    for (const source of events || []) {
      const ev = { ...source };
      if (ev.type === "note") {
        delete ev.extendedByRest;
        out.push(ev);
        lastAbsorbableNote = ev;
        continue;
      }

      if (ev.type === "rest") {
        const canDelete = threshold.all || (Number.isFinite(ev.duration) && ev.duration <= threshold.units + EPS);
        if (canDelete && lastAbsorbableNote) {
          lastAbsorbableNote.duration += ev.duration;
          lastAbsorbableNote.extendedByRest = true;
          lastAbsorbableNote.crossesTempoAfterRestTrim = noteCrossesTempo(lastAbsorbableNote, tempoMap);
          removed++;
          removedUnits += ev.duration;
          continue;
        }
        out.push(ev);
        lastAbsorbableNote = null;
        continue;
      }

      out.push(ev);
      lastAbsorbableNote = null;
    }

    return {
      events: mergeAdjacentRests(normalizeEventStarts(out)),
      removed,
      removedUnits
    };
  }

  function noteCrossesTempo(ev, tempoMap = []) {
    if (!ev || ev.type !== "note") return false;
    const start = Number(ev.start) || 0;
    const end = start + (Number(ev.duration) || 0);
    return (tempoMap || []).some(t => t.pos > start + EPS && t.pos < end - EPS);
  }

  function splitMarkedNotesAtTempoPositions(events, tempoMap = []) {
    const tempos = (tempoMap || []).filter(t => t.pos > 0).sort((a, b) => a.pos - b.pos);
    if (!tempos.length) return normalizeEventStarts((events || []).map(stripEditFlags));

    const out = [];
    for (const source of events || []) {
      const ev = { ...source };
      if (ev.type !== "note" || !ev.extendedByRest) {
        out.push(stripEditFlags(ev));
        continue;
      }

      const start = ev.start;
      const end = ev.start + ev.duration;
      const cuts = tempos.map(t => t.pos).filter(pos => pos > start + EPS && pos < end - EPS);
      if (!cuts.length) {
        out.push(stripEditFlags(ev));
        continue;
      }

      let cursor = start;
      let first = true;
      for (const cut of cuts.concat(end)) {
        const duration = cut - cursor;
        if (duration > EPS) {
          const segment = stripEditFlags({ ...ev, start: cursor, duration });
          if (!first) { segment.tieFromPrev = true; delete segment.slurFromPrev; }
          out.push(segment);
          first = false;
        }
        cursor = cut;
      }
    }
    return normalizeEventStarts(out);
  }

  function stripEditFlags(ev) {
    const copy = { ...ev };
    delete copy.extendedByRest;
    delete copy.crossesTempoAfterRestTrim;
    return copy;
  }

  function simplifyTemposMml(text, options = {}) {
    const partCount = Math.max(1, Math.min(MAX_PART_COUNT, Number(options.partCount) || 6));
    const sourceParts = splitMmlPartsStrict(text).slice(0, partCount);
    while (sourceParts.length < partCount) sourceParts.push("");

    const parsedParts = sourceParts.map((part, index) => parsePart(part, index, { mergeRests: false }));
    const explicitEvents = parsedParts
      .flatMap(part => part.tempos)
      .map(event => ({ ...event }))
      .sort((left, right) => left.pos - right.pos || left.order - right.order || left.part - right.part);

    const thresholdSource = options.maxBpmDeltaExclusive ?? options.bpmThreshold;
    const maxBpmDeltaExclusive = Number.isFinite(Number(thresholdSource))
      ? Math.max(1, Number(thresholdSource))
      : 5;
    const preserveExtrema = options.preserveExtrema !== false;

    // A position can contain tempo commands in several parts. The command with the
    // highest common parser order is the effective one, while all source commands at
    // that position must be removed together if that effective change is simplified.
    const groupedByPosition = [];
    for (const event of explicitEvents) {
      let group = groupedByPosition[groupedByPosition.length - 1];
      if (!group || group.pos !== event.pos) {
        group = { pos: event.pos, events: [] };
        groupedByPosition.push(group);
      }
      group.events.push(event);
    }

    const effectiveEvents = groupedByPosition.map(group => {
      const winner = group.events[group.events.length - 1];
      return {
        pos: winner.pos,
        bpm: winner.bpm,
        order: winner.order,
        part: winner.part,
        events: group.events.map(event => ({ ...event })),
        implicit: false
      };
    });

    const timeline = effectiveEvents.slice();
    if (!timeline.length || timeline[0].pos !== 0) {
      timeline.unshift({
        pos: 0,
        bpm: DEFAULT_TEMPO,
        order: -1,
        part: -1,
        events: [],
        implicit: true
      });
    }

    // addLeadingSilenceMml() uses T120 only while the generated leading rest is
    // playing, then restores the song's original starting tempo at the first note.
    // Treat that leading default tempo as transport padding for cleanup comparisons.
    // Otherwise Player (cleanup after adding the leading gap) and Simple (cleanup
    // before adding it) can disagree about the song-wide min/max and previous tempo.
    const firstNoteStart = findFirstNoteStart(parsedParts);
    const firstTimelineEvent = timeline[0] || null;
    const nextTimelineEvent = timeline[1] || null;
    const hasLeadingDefaultTempoPadding = Boolean(
      firstTimelineEvent &&
      firstTimelineEvent.pos === 0 &&
      firstTimelineEvent.bpm === DEFAULT_TEMPO &&
      firstNoteStart > EPS &&
      nextTimelineEvent &&
      nextTimelineEvent.pos === firstNoteStart
    );
    const comparisonTimeline = hasLeadingDefaultTempoPadding ? timeline.slice(1) : timeline;
    const tempoValues = comparisonTimeline.length
      ? comparisonTimeline.map(event => event.bpm)
      : timeline.map(event => event.bpm);
    const minBpm = Math.min(...tempoValues);
    const maxBpm = Math.max(...tempoValues);
    const keptEvents = [];
    const removedEvents = [];
    let previousRetainedChange = null;

    for (let timelineIndex = 0; timelineIndex < timeline.length; timelineIndex++) {
      const event = timeline[timelineIndex];
      if (hasLeadingDefaultTempoPadding && timelineIndex === 0) {
        // Keep the padding tempo token in the output, but do not let it participate
        // in the musical tempo cleanup baseline or min/max protection.
        keptEvents.push(event);
        continue;
      }
      if (!previousRetainedChange) {
        keptEvents.push(event);
        previousRetainedChange = event;
        continue;
      }

      const isExtrema = preserveExtrema && (event.bpm === minBpm || event.bpm === maxBpm);
      const isSmallChange = Math.abs(event.bpm - previousRetainedChange.bpm) < maxBpmDeltaExclusive;

      // Tempo cleanup is distance-independent. Compare every tempo command against
      // the last retained tempo and remove changes inside the exclusive BPM range.
      // Global minimum/maximum tempo values remain protected when requested.
      if (!event.implicit && !isExtrema && isSmallChange) {
        removedEvents.push({
          ...event,
          previousPos: previousRetainedChange.pos,
          previousBpm: previousRetainedChange.bpm
        });
        continue;
      }

      keptEvents.push(event);
      previousRetainedChange = event;
    }

    const rangesByPart = Array.from({ length: partCount }, () => []);
    for (const event of removedEvents) {
      for (const sourceEvent of event.events || []) {
        const part = Number(sourceEvent.part);
        const start = Number(sourceEvent.sourceStart);
        const end = Number(sourceEvent.sourceEnd);
        if (!Number.isInteger(part) || part < 0 || part >= partCount) continue;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) continue;
        rangesByPart[part].push({ start, end });
      }
    }

    let removedTokenCount = 0;
    const outputParts = sourceParts.map((part, partIndex) => {
      const uniqueRanges = [];
      const seen = new Set();
      for (const range of rangesByPart[partIndex]) {
        const key = `${range.start}:${range.end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        uniqueRanges.push(range);
      }
      uniqueRanges.sort((left, right) => right.start - left.start || right.end - left.end);
      removedTokenCount += uniqueRanges.length;
      let output = part;
      for (const range of uniqueRanges) {
        output = output.slice(0, range.start) + output.slice(range.end);
      }
      return output;
    });

    const mml = composeMml(outputParts, { preserveEmpty: true, partCount });
    const before = countPartChars(sourceParts);
    const after = countPartChars(outputParts);
    const tempoMap = timeline.map(event => ({ pos: event.pos, bpm: event.bpm }));
    const simplifiedTempoMap = keptEvents.map(event => ({ pos: event.pos, bpm: event.bpm }));

    return {
      mml,
      parts: outputParts,
      before,
      after,
      saved: before - after,
      tempoMap,
      simplifiedTempoMap,
      removed: removedEvents.map(event => ({
        pos: event.pos,
        bpm: event.bpm,
        previousPos: event.previousPos,
        previousBpm: event.previousBpm,
        sourceCommandCount: event.events?.length || 0
      })),
      removedCount: removedEvents.length,
      removedTokenCount,
      beforeTempoCount: explicitEvents.length,
      afterTempoCount: Math.max(0, explicitEvents.length - removedTokenCount),
      minBpm,
      maxBpm,
      maxBpmDeltaExclusive,
      preserveExtrema,
      ignoredLeadingDefaultTempoForComparison: hasLeadingDefaultTempoPadding
    };
  }

  function normalizeTempoEvents(events) {
    const sorted = [...events].sort((a, b) => a.pos - b.pos || a.order - b.order || a.part - b.part);
    const byPos = [];
    for (const ev of sorted) {
      const last = byPos[byPos.length - 1];
      if (last && last.pos === ev.pos) {
        last.bpm = ev.bpm;
        last.order = ev.order;
      } else {
        byPos.push({ pos: ev.pos, bpm: ev.bpm, order: ev.order });
      }
    }
    if (!byPos.length || byPos[0].pos !== 0) byPos.unshift({ pos: 0, bpm: DEFAULT_TEMPO, order: -1 });
    const out = [];
    for (const ev of byPos) {
      const last = out[out.length - 1];
      if (last && last.bpm === ev.bpm) continue;
      out.push({ pos: ev.pos, bpm: ev.bpm });
    }
    return out;
  }


  function injectTempoEvents(events, tempoMap) {
    const tempos = (tempoMap || []).filter(t => t.pos > 0).sort((a, b) => a.pos - b.pos);
    if (!tempos.length) return mergeAdjacentRests(events.map(e => ({ ...e })));

    const result = [];
    let ti = 0;
    const pushTempoOnly = bpm => result.push({ type: "tempo", preTempos: [bpm], start: currentLength(result), duration: 0 });

    for (const source of events) {
      let ev = { ...source };
      let localStart = ev.start;
      let left = ev.duration;

      while (ti < tempos.length && tempos[ti].pos <= localStart) {
        const bpm = tempos[ti++].bpm;
        const last = result[result.length - 1];
        if (last) last.postTempos = [...(last.postTempos || []), bpm];
        else pushTempoOnly(bpm);
      }

      while (ti < tempos.length && tempos[ti].pos > localStart && tempos[ti].pos < localStart + left) {
        const tempo = tempos[ti++];
        const firstDur = tempo.pos - localStart;
        // Keep the tie of a note that was already split at an earlier tempo change, and do not
        // carry the tempo commands written before the first piece over to the next pieces.
        if (firstDur > 0) result.push(copyEventSegment(ev, localStart, firstDur, Boolean(ev.tieFromPrev)));
        const secondDur = localStart + left - tempo.pos;
        const next = copyEventSegment(ev, tempo.pos, secondDur, ev.type === "note");
        next.preTempos = firstDur > 0 ? [tempo.bpm] : [...(ev.preTempos || []), tempo.bpm];
        ev = next;
        localStart = tempo.pos;
        left = secondDur;
      }

      if (left > 0) result.push(copyEventSegment(ev, localStart, left, Boolean(ev.tieFromPrev)));
    }

    let end = events.reduce((m, e) => Math.max(m, e.start + e.duration), 0);
    while (ti < tempos.length) {
      const tempo = tempos[ti++];
      if (tempo.pos > end) {
        result.push({ type: "rest", start: end, duration: tempo.pos - end });
        end = tempo.pos;
      }
      const last = result[result.length - 1];
      if (last) last.postTempos = [...(last.postTempos || []), tempo.bpm];
      else pushTempoOnly(tempo.bpm);
    }

    return normalizeEventStarts(result);
  }

  function copyEventSegment(ev, start, duration, tieFromPrev) {
    const copy = { ...ev, start, duration };
    delete copy.postTempos;
    if (tieFromPrev) copy.tieFromPrev = true;
    else delete copy.tieFromPrev;
    // 슬러는 음이 쪼개져도 맨 앞 조각에만 남는다(뒤 조각은 같은 음의 타이로 이어진다).
    if (tieFromPrev && !ev.tieFromPrev) delete copy.slurFromPrev;
    return copy;
  }

  // 슬러(음높이가 다른 음을 &로 이음). SLUR_WINDOW_RULE(임시, utils.js 참고)에 맞춰 이어진 음마다 다음을 계산한다.
  //  - 바로 앞이 붙어 있는 음이고, 첫 음 기준 E~D#(12반음) 창 안에 있을 때만 &로 잇는다. 창을 벗어나면 슬러를 끊고 새로 울린다.
  //  - 이어진 음(타이·슬러)에는 V와 옥타브 명령을 쓰지 않는다. 게임이 이어진 동안은 무시하기 때문이다.
  //    값은 이어진 뒤의 첫 음에서 정해지므로 상태(볼륨·옥타브)는 이어지기 전 값 그대로 둔다.
  // 반환: events와 같은 길이의 배열. 'tie' | 'slur' | '' (이어진 음이 아님)
  //  - MABI_MAX_SUSTAIN(utils.js 참고, 마비노기 규칙일 때만): 묶음 첫 음부터 3초(T120 L1+L2)에 닿았거나, 이 음을 이으면 3초를 넘는데
  //    3초 안에서 울리는 부분이 이 음 길이의 50% 미만이면 잇지 않고 새로 울린다. 원본에 &가 있어도 최종 결과에서는 끊는다.
  //    tempoMap: [{ pos(단위), bpm }] (모든 채널 공통). 없으면 이 채널의 템포 표시와 startTempo로 계산한다.
  //    maxSeconds: 슬러 탐색 시간(초). 없으면 3초. 묶음 길이 한도와 50% 판단의 기준이 모두 이 값이다.
  function computeChainKinds(events, tempoMap = null, startTempo = DEFAULT_TEMPO, maxSeconds = null) {
    const kinds = new Array(events.length).fill("");
    const sustainRule = Boolean(window.MabiUtils?.isMabinogiMmlRule?.());
    const maxSustain = normalizeSlurWindowSeconds(maxSeconds);
    // 위치(단위) → 초. tempoMap이 없으면 이 채널 안의 템포 표시를 모아 쓴다.
    let tempos = Array.isArray(tempoMap) && tempoMap.length ? tempoMap.map(t => ({ pos: t.pos, bpm: t.bpm })) : null;
    if (sustainRule && !tempos) {
      tempos = [{ pos: 0, bpm: startTempo || DEFAULT_TEMPO }];
      let p = 0;
      for (const ev of events) {
        for (const bpm of ev.preTempos || []) tempos.push({ pos: p, bpm });
        if (ev.type !== "tempo") p += ev.duration || 0;
        for (const bpm of ev.postTempos || []) tempos.push({ pos: p, bpm });
      }
    }
    if (tempos) tempos.sort((a, b) => a.pos - b.pos);
    const unitSeconds = bpm => 60 / (bpm || DEFAULT_TEMPO) / (WHOLE_UNITS / 4);
    const toSeconds = pos => {
      let sec = 0, last = 0, bpm = tempos[0]?.pos <= 0 ? tempos[0].bpm : (startTempo || DEFAULT_TEMPO);
      for (const t of tempos) {
        if (t.pos > pos) break;
        sec += (t.pos - last) * unitSeconds(bpm);
        last = t.pos; bpm = t.bpm;
      }
      return sec + (pos - last) * unitSeconds(bpm);
    };
    const starts = [];
    { let p = 0; for (const ev of events) { starts.push(p); if (ev.type !== "tempo") p += ev.duration || 0; } }
    let chainStart = null;
    let chainStartSec = 0;
    let prevIsNote = false;
    for (let index = 0; index < events.length; index++) {
      const ev = events[index];
      if (ev.type === "tempo") continue;
      if (ev.type !== "note") { chainStart = null; prevIsNote = false; continue; }
      if (ev.tieFromPrev && prevIsNote) {
        kinds[index] = "tie";
      } else if (ev.slurFromPrev && prevIsNote && chainStart != null && window.MabiUtils.canSlurMidi(chainStart, ev.midi)
        && !(sustainRule && slurSustainBlockedAt(index))) {
        kinds[index] = "slur";
      } else {
        chainStart = ev.midi;
        if (sustainRule) chainStartSec = toSeconds(starts[index]);
      }
      prevIsNote = true;
    }
    return kinds;

    // 이 음(뒤따르는 타이 조각 포함)을 슬러로 이으면 3초 규칙에 걸리는가
    function slurSustainBlockedAt(index) {
      const startSec = toSeconds(starts[index]);
      const limit = chainStartSec + maxSustain;
      if (startSec >= limit - 1e-6) return true;
      let endPos = starts[index] + (events[index].duration || 0);
      for (let k = index + 1; k < events.length; k++) {
        const next = events[k];
        if (next.type === "tempo") continue;
        if (next.type !== "note" || !next.tieFromPrev) break;
        endPos = starts[k] + (next.duration || 0);
      }
      const endSec = toSeconds(endPos);
      if (endSec <= limit + 1e-6 || endSec <= startSec) return false;
      return (limit - startSec) / (endSec - startSec) < 0.5 - 1e-9;
    }
  }

  function normalizeEventStarts(events) {
    const out = [];
    let pos = 0;
    for (const ev of events) {
      if (ev.type === "tempo") {
        out.push({ ...ev, start: pos });
        continue;
      }
      const copy = { ...ev, start: pos };
      out.push(copy);
      pos += copy.duration;
      if (ev.postTempos?.length) {
        out.push({ type: "tempo", start: pos, duration: 0, preTempos: ev.postTempos.slice() });
      }
    }
    return out;
  }

  function currentLength(events) {
    return events.reduce((pos, ev) => pos + (ev.duration || 0), 0);
  }


  function renderPartFast(events, options) {
    events = ensureWritableDurations(events);
    const musicalEvents = events.filter(ev => ev.type === "note" || ev.type === "rest");
    const firstNote = musicalEvents.find(ev => ev.type === "note");
    const initVolume = firstNote ? clamp(firstNote.volume, 0, 15) : DEFAULT_VOLUME;
    const initOctave = firstNote ? midiToOctave(firstNote.midi) : DEFAULT_OCTAVE;
    const hasAnything = options.forceHeader || musicalEvents.length || events.some(ev => ev.type === "tempo" || ev.preTempos?.length || ev.postTempos?.length);
    if (!hasAnything) return "";

    const initialL = chooseFastInitialL(musicalEvents);
    const chainKinds = computeChainKinds(events, options.tempoMap, options.startTempo);
    const mabinogiRule = window.MabiUtils.isMabinogiMmlRule();
    let afterSlurChain = false;
    let currentVolume = initVolume;
    let currentOctave = initOctave;
    const chunks = [`${options.isMelody ? `T${options.startTempo || DEFAULT_TEMPO}` : ""}V${initVolume}O${initOctave}L${initialL.label}`];

    for (let eventIndex = 0; eventIndex < events.length; eventIndex++) {
      const ev = events[eventIndex];
      if (ev.type === "tempo") {
        const tempo = renderTempoList(ev.preTempos);
        if (tempo) chunks.push(tempo);
        continue;
      }
      const chainKind = chainKinds[eventIndex];
      if (chainKind) chunks.push("&");
      const preTempo = renderTempoList(ev.preTempos);
      if (preTempo) chunks.push(preTempo);
      if (ev.type === "rest") {
        chunks.push(renderRestDuration(ev.duration, initialL.units));
        continue;
      }
      if (ev.type === "note" && chainKind === "slur" && !mabinogiRule) {
        // 스탠다드 규칙: 이어진 음도 & 뒤에 제 V·옥타브를 그대로 쓴다.
        const vol = clamp(ev.volume, 0, 15);
        let command = "";
        if (vol !== currentVolume) { command += `V${vol}`; currentVolume = vol; }
        const pitch = renderPitch(ev.midi, currentOctave);
        command += pitch.prefix;
        currentOctave = pitch.octave;
        chunks.push(renderNoteDuration(command + pitch.symbol, pitch.symbol, ev.duration, initialL.units));
        continue;
      }
      if (ev.type === "note" && chainKind) {
        let command = "";
        let symbol = NOTE_NAMES[((ev.midi % 12) + 12) % 12];
        // 이어진 음(마비노기 규칙)은 음 이름만 쓴다(게임이 이어진 동안 V·옥타브를 무시하므로 상태도 바꾸지 않는다).
        if (chainKind === "slur") afterSlurChain = true;
        chunks.push(renderNoteDuration(command + symbol, symbol, ev.duration, initialL.units));
        continue;
      }
      if (ev.type === "note") {
        const vol = clamp(ev.volume, 0, 15);
        let command = "";
        if (vol !== currentVolume) {
          command += `V${vol}`;
          currentVolume = vol;
        }
        // 슬러가 끝난 뒤 새로 시작하는 음은 옥타브를 O로 직접 쓴다.
        const pitch = afterSlurChain ? renderAbsolutePitch(ev.midi) : renderPitchWithBoundaryOptimization(events, eventIndex, currentOctave);
        afterSlurChain = false;
        command += pitch.prefix;
        currentOctave = pitch.octave;
        chunks.push(renderNoteDuration(command + pitch.symbol, pitch.symbol, ev.duration, initialL.units));
      }
    }
    return chunks.join("");
  }

  function chooseFastInitialL(events) {
    const musical = events || [];
    if (!musical.length) return L_STATES.find(x => x.label === String(DEFAULT_LENGTH)) || L_STATES[0];

    // Split-page measurement calls this function many times on overlapping note ranges.
    // Score repeated durations as a histogram so the cost is proportional to the number
    // of distinct durations rather than note count × seven L states.
    const durationCounts = new Map();
    for (const ev of musical) {
      if (ev.type !== "note" && ev.type !== "rest") continue;
      const key = `${ev.type === "rest" ? "r" : "n"}:${ev.duration}`;
      const item = durationCounts.get(key);
      if (item) item.count += 1;
      else durationCounts.set(key, { type: ev.type, duration: ev.duration, count: 1 });
    }
    if (!durationCounts.size) return L_STATES.find(x => x.label === String(DEFAULT_LENGTH)) || L_STATES[0];

    let best = null;
    for (const l of L_STATES) {
      let score = 0;
      for (const item of durationCounts.values()) {
        try {
          const length = item.type === "rest"
            ? renderRestDuration(item.duration, l.units).length
            : renderNoteDuration("c", "c", item.duration, l.units).length;
          score += length * item.count;
        } catch (_) {
          score += 9999 * item.count;
        }
      }
      // 짧은 악보에서는 기본 선언 길이 차이가 그대로 체감되므로 라벨 길이도 더한다.
      score += String(l.label).length;
      if (!best || score < best.score || (score === best.score && Number(l.label) < Number(best.label))) {
        best = { ...l, score };
      }
    }
    return best || L_STATES[0];
  }

  function renderPart(events, options) {
    events = ensureWritableDurations(events);
    const musicalEvents = events.filter(ev => ev.type === "note" || ev.type === "rest");
    const firstNote = musicalEvents.find(ev => ev.type === "note");
    const initVolume = firstNote ? clamp(firstNote.volume, 0, 15) : DEFAULT_VOLUME;
    const initOctave = firstNote ? midiToOctave(firstNote.midi) : DEFAULT_OCTAVE;
    const hasAnything = options.forceHeader || musicalEvents.length || events.some(ev => ev.type === "tempo" || ev.preTempos?.length || ev.postTempos?.length);
    if (!hasAnything) return "";

    let best = null;
    for (const initialL of initialLStatesFor(events)) {
      const rendered = renderPartWithInitialState(events, {
        ...options,
        initVolume,
        initOctave,
        initialL
      });
      if (best == null || rendered.length < best.length || (rendered.length === best.length && rendered < best)) best = rendered;
    }
    return best || "";
  }

  function appendRenderPath(path, chunk) {
    const text = String(chunk || "");
    if (!text) return path;
    return {
      prev: path,
      chunk: text,
      length: (path?.length || 0) + text.length,
      lexRank: path?.lexRank || 0
    };
  }

  function flattenRenderPath(path) {
    if (!path) return "";
    const chunks = [];
    for (let cursor = path; cursor; cursor = cursor.prev) {
      if (cursor.chunk) chunks.push(cursor.chunk);
    }
    chunks.reverse();
    return chunks.join("");
  }

  function assignRenderLexRanks(items) {
    const ordered = items.slice().sort((a, b) => {
      if (a.prevLexRank !== b.prevLexRank) return a.prevLexRank - b.prevLexRank;
      if (a.chunk === b.chunk) return 0;
      return a.chunk < b.chunk ? -1 : 1;
    });
    let rank = -1;
    let previous = null;
    for (const item of ordered) {
      if (!previous || item.prevLexRank !== previous.prevLexRank || item.chunk !== previous.chunk) rank += 1;
      item.path.lexRank = rank;
      previous = item;
    }
  }

  function renderPartWithInitialState(events, state) {
    let currentVolume = state.initVolume;
    let currentOctave = state.initOctave;
    const chainKinds = computeChainKinds(events, state.tempoMap, state.startTempo);
    const mabinogiRule = window.MabiUtils.isMabinogiMmlRule();
    let afterSlurChain = false;
    const decorated = [];

    for (let eventIndex = 0; eventIndex < events.length; eventIndex++) {
      const ev = events[eventIndex];
      if (ev.type === "tempo") {
        decorated.push({ type: "tempo", pre: renderTempoList(ev.preTempos) });
        continue;
      }
      const preTempo = renderTempoList(ev.preTempos);
      if (ev.type === "rest") {
        decorated.push({ type: "rest", duration: ev.duration, pre: preTempo, tiePrefix: false });
        continue;
      }
      if (chainKinds[eventIndex] && (mabinogiRule || chainKinds[eventIndex] === "tie")) {
        let command = "";
        let symbol = NOTE_NAMES[((ev.midi % 12) + 12) % 12];
        // 이어진 음(마비노기 규칙)은 음 이름만 쓴다(게임이 이어진 동안 V·옥타브를 무시하므로 상태도 바꾸지 않는다).
        if (chainKinds[eventIndex] === "slur") afterSlurChain = true;
        decorated.push({
          type: "note",
          duration: ev.duration,
          pre: preTempo,
          tiePrefix: true,
          command,
          symbol
        });
        continue;
      }
      const vol = clamp(ev.volume, 0, 15);
      let command = "";
      if (vol !== currentVolume) {
        command += `V${vol}`;
        currentVolume = vol;
      }
      // 슬러가 끝난 뒤 새로 시작하는 음은 옥타브를 O로 직접 쓴다.
      const pitch = afterSlurChain ? renderAbsolutePitch(ev.midi) : renderPitchWithBoundaryOptimization(events, eventIndex, currentOctave);
      afterSlurChain = false;
      command += pitch.prefix;
      currentOctave = pitch.octave;
      decorated.push({
        type: "note",
        duration: ev.duration,
        pre: preTempo,
        tiePrefix: chainKinds[eventIndex] === "slur",
        command,
        symbol: pitch.symbol
      });
    }

    const startTempo = state.isMelody && state.emitStartTempo !== false ? `T${state.startTempo || DEFAULT_TEMPO}` : "";
    const header = `${startTempo}V${state.initVolume}O${state.initOctave}L${state.initialL.label}`;
    const initialPath = { prev: null, chunk: header, length: header.length, lexRank: 0 };
    let dp = new Map([[state.initialL.label, { path: initialPath, lState: state.initialL }]]);

    for (const ev of decorated) {
      if (ev.type === "tempo") {
        if (ev.pre) {
          for (const item of dp.values()) item.path = appendRenderPath(item.path, ev.pre);
        }
        continue;
      }

      // The event body depends only on the destination L state. The DP stores a
      // persistent path rather than copying the full MML string for every transition.
      // Distinct L-state paths have already diverged before their common end point, so
      // appending a new chunk preserves their previous lexicographic order. This lets
      // equal-length candidates use the previous rank without rebuilding long strings.
      const bodies = new Map();
      for (const targetL of L_STATES) bodies.set(targetL.label, renderDecoratedEvent(ev, targetL.units));

      const next = new Map();
      const rankItems = [];
      for (const targetL of L_STATES) {
        const body = bodies.get(targetL.label) || "";
        let bestItem = null;
        let bestChunk = "";
        let bestLength = Infinity;
        for (const item of dp.values()) {
          const change = targetL.label === item.lState.label ? "" : `L${targetL.label}`;
          const chunk = (ev.tiePrefix ? "&" : "") + (ev.pre || "") + change + body;
          const candidateLength = item.path.length + chunk.length;
          if (candidateLength < bestLength || (
            candidateLength === bestLength && bestItem && item.path.lexRank < bestItem.path.lexRank
          )) {
            bestItem = item;
            bestChunk = chunk;
            bestLength = candidateLength;
          }
        }
        if (!bestItem) continue;
        const path = appendRenderPath(bestItem.path, bestChunk);
        const nextItem = { path, lState: targetL };
        next.set(targetL.label, nextItem);
        rankItems.push({ path, prevLexRank: bestItem.path.lexRank, chunk: bestChunk });
      }
      assignRenderLexRanks(rankItems);
      dp = next;
    }

    let best = null;
    for (const item of dp.values()) {
      if (!best || item.path.length < best.path.length || (
        item.path.length === best.path.length && item.path.lexRank < best.path.lexRank
      )) best = item;
    }
    return best ? flattenRenderPath(best.path) : header;
  }

  function renderDecoratedEvent(ev, defaultUnits) {
    if (ev.type === "rest") return renderRestDuration(ev.duration, defaultUnits);
    return renderNoteDuration(ev.command + ev.symbol, ev.symbol, ev.duration, defaultUnits);
  }

  function renderTempoList(list) {
    return Array.from(list || []).map(bpm => `T${bpm}`).join("");
  }

  function renderPitch(midi, currentOctave) {
    if (midi < 0 || midi > 127) throw new Error(tr("mml.err_midi_range", [midi]));
    const targetOctave = midiToOctave(midi);
    if (targetOctave < 0 || targetOctave > 9) throw new Error(tr("mml.err_target_octave", [targetOctave]));
    const symbol = NOTE_NAMES[((midi % 12) + 12) % 12];
    const candidates = [];
    if (targetOctave === currentOctave) candidates.push({ prefix: "", symbol, octave: targetOctave });
    const delta = targetOctave - currentOctave;
    if (delta !== 0 && Math.abs(delta) <= 9) candidates.push({ prefix: delta > 0 ? ">".repeat(delta) : "<".repeat(-delta), symbol, octave: targetOctave });
    candidates.push({ prefix: `O${targetOctave}`, symbol, octave: targetOctave });
    candidates.sort((a, b) => (a.prefix.length + a.symbol.length) - (b.prefix.length + b.symbol.length) || a.prefix.localeCompare(b.prefix));
    return candidates[0];
  }

  // 옥타브를 O로 직접 쓴다.
  function renderAbsolutePitch(midi) {
    if (midi < 0 || midi > 127) throw new Error(tr("mml.err_midi_range", [midi]));
    const targetOctave = midiToOctave(midi);
    if (targetOctave < 0 || targetOctave > 9) throw new Error(tr("mml.err_target_octave", [targetOctave]));
    return { prefix: `O${targetOctave}`, symbol: NOTE_NAMES[((midi % 12) + 12) % 12], octave: targetOctave };
  }

  function renderBoundaryAliasPitch(midi, currentOctave) {
    const targetOctave = midiToOctave(midi);
    const pitchClass = ((midi % 12) + 12) % 12;

    // Crossing B -> C upward can be written as b+ without changing the current octave.
    if (pitchClass === 0 && targetOctave === currentOctave + 1) {
      return { prefix: "", symbol: "b+", octave: currentOctave };
    }
    // Crossing C -> B downward can be written as c- without changing the current octave.
    if (pitchClass === 11 && targetOctave === currentOctave - 1) {
      return { prefix: "", symbol: "c-", octave: currentOctave };
    }
    return null;
  }

  function findNextNoteEvent(events, startIndex) {
    for (let index = startIndex + 1; index < events.length; index++) {
      if (events[index]?.type === "note") return events[index];
    }
    return null;
  }

  function pitchRenderLength(pitch) {
    return String(pitch?.prefix || "").length + String(pitch?.symbol || "").length;
  }

  function renderPitchWithBoundaryOptimization(events, eventIndex, currentOctave) {
    const ev = events[eventIndex];
    const natural = renderPitch(ev.midi, currentOctave);
    const alias = renderBoundaryAliasPitch(ev.midi, currentOctave);
    if (!alias) return natural;

    // b+ / c- costs the same as >c / <b for this note. Use it only when keeping
    // the current octave makes the next sounding note strictly shorter. Rests and
    // tempo commands do not affect octave state, so they are intentionally skipped.
    const nextNote = findNextNoteEvent(events, eventIndex);
    if (!nextNote) return natural;

    const naturalNext = renderPitch(nextNote.midi, natural.octave);
    const aliasNext = renderPitch(nextNote.midi, alias.octave);
    const naturalCost = pitchRenderLength(natural) + pitchRenderLength(naturalNext);
    const aliasCost = pitchRenderLength(alias) + pitchRenderLength(aliasNext);
    return aliasCost < naturalCost ? alias : natural;
  }

  function midiToOctave(midi) {
    return Math.floor(midi / 12) - 1;
  }

  function renderNoteDuration(firstSymbol, repeatSymbol, units, defaultUnits) {
    units = normalizeUnits(units);
    const key = `${firstSymbol}|${repeatSymbol}|${units}|${defaultUnits}`;
    if (noteDurationCache.has(key)) return noteDurationCache.get(key);
    const candidates = getDurationCandidates(defaultUnits);
    let best = null;
    for (const cand of candidates) {
      if (cand.units > units) continue;
      const first = `${firstSymbol}${cand.suffix}`;
      let text;
      if (cand.units === units) {
        text = first;
      } else {
        let tail;
        try { tail = bestNoteTail(units - cand.units, repeatSymbol, defaultUnits); }
        catch (_) { continue; }
        text = `${first}&${tail}`;
      }
      if (best == null || text.length < best.length || (text.length === best.length && text < best)) best = text;
    }
    if (best == null) throw new Error(tr("mml.err_duration_render", [units]));
    noteDurationCache.set(key, best);
    return best;
  }

  function bestNoteTail(units, symbol, defaultUnits) {
    units = normalizeUnits(units);
    const key = `tail|${symbol}|${units}|${defaultUnits}`;
    if (noteDurationCache.has(key)) return noteDurationCache.get(key);
    if (units === 0) return "";
    const plan = getDurationRenderPlan(units, defaultUnits, String(symbol).length, 1, "note");
    const out = plan.map(suffix => `${symbol}${suffix}`).join("&");
    noteDurationCache.set(key, out);
    return out;
  }

  function renderRestDuration(units, defaultUnits) {
    units = normalizeUnits(units);
    const key = `${units}|${defaultUnits}`;
    if (restDurationCache.has(key)) return restDurationCache.get(key);
    const plan = getDurationRenderPlan(units, defaultUnits, 1, 0, "rest");
    const out = plan.map(suffix => `r${suffix}`).join("");
    restDurationCache.set(key, out);
    return out;
  }

  // Duration candidates are all multiples of a small common quantum (currently 8 units).
  // Solve only reachable states and retain a compact predecessor plan instead of repeatedly
  // concatenating complete MML strings for every intermediate duration.
  function getDurationRenderPlan(units, defaultUnits, symbolLength, separatorLength, kind) {
    const candidates = getDurationCandidates(defaultUnits);
    const quantum = durationCandidateQuantum(candidates);
    if (units % quantum !== 0) {
      const errorKey = kind === "rest" ? "mml.err_rest_render" : "mml.err_duration_render";
      throw new Error(tr(errorKey, [units]));
    }

    const cacheKey = `${kind}|${units}|${defaultUnits}|${symbolLength}|${separatorLength}`;
    const cached = durationPlanCache.get(cacheKey);
    if (cached) return cached;

    const scaledUnits = units / quantum;
    const lengths = new Float64Array(scaledUnits + 1);
    lengths.fill(Number.POSITIVE_INFINITY);
    lengths[0] = 0;
    const previous = new Int32Array(scaledUnits + 1);
    previous.fill(-1);
    const selected = new Int16Array(scaledUnits + 1);
    selected.fill(-1);

    for (let current = 1; current <= scaledUnits; current++) {
      for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
        const candidate = candidates[candidateIndex];
        const candidateUnits = candidate.units / quantum;
        const previousUnits = current - candidateUnits;
        if (previousUnits < 0 || !Number.isFinite(lengths[previousUnits])) continue;
        const candidateLength = lengths[previousUnits]
          + symbolLength
          + candidate.suffix.length
          + (previousUnits > 0 ? separatorLength : 0);
        if (candidateLength < lengths[current]) {
          lengths[current] = candidateLength;
          previous[current] = previousUnits;
          selected[current] = candidateIndex;
        }
      }
    }

    if (!Number.isFinite(lengths[scaledUnits])) {
      const errorKey = kind === "rest" ? "mml.err_rest_render" : "mml.err_duration_render";
      throw new Error(tr(errorKey, [units]));
    }

    const reversed = [];
    for (let cursor = scaledUnits; cursor > 0;) {
      const candidateIndex = selected[cursor];
      const previousUnits = previous[cursor];
      if (candidateIndex < 0 || previousUnits < 0 || previousUnits >= cursor) {
        const errorKey = kind === "rest" ? "mml.err_rest_render" : "mml.err_duration_render";
        throw new Error(tr(errorKey, [units]));
      }
      reversed.push(candidates[candidateIndex].suffix);
      cursor = previousUnits;
    }

    const plan = Object.freeze(reversed.reverse());
    durationPlanCache.set(cacheKey, plan);
    return plan;
  }

  function durationCandidateQuantum(candidates) {
    let quantum = 0;
    for (const candidate of candidates || []) quantum = greatestCommonDivisor(quantum, candidate.units);
    return Math.max(1, quantum);
  }

  function greatestCommonDivisor(left, right) {
    let a = Math.abs(Math.round(Number(left) || 0));
    let b = Math.abs(Math.round(Number(right) || 0));
    while (b) {
      const next = a % b;
      a = b;
      b = next;
    }
    return a || 1;
  }


  function getDurationCandidates(defaultUnits) {
    const key = String(defaultUnits);
    if (durationCandidateCache.has(key)) return durationCandidateCache.get(key);
    const map = new Map();
    const add = (units, suffix) => {
      if (!isIntegerLike(units) || units <= 0) return;
      units = Math.round(units);
      const old = map.get(units);
      if (old == null || suffix.length < old.length || (suffix.length === old.length && suffix < old)) map.set(units, suffix);
    };
    add(defaultUnits, "");
    // 점은 일반 길이(64분음표 제외)에만: 64. 은 칸에 맞지 않고, 셋잇단의 점은 일반 길이와 같아 쓰지 않는다.
    const dottedOk = units => Number.isFinite(units) && units > 0 && units % (3 * CELL_UNITS) === 0 && units >= 6 * CELL_UNITS;
    if (dottedOk(defaultUnits)) add(durationUnitsFromBase(defaultUnits, 1), ".");
    for (const denom of VALID_LENGTHS) {
      add(durationUnits(denom, 0), String(denom));
      if (STRAIGHT_LENGTHS.includes(denom) && denom < 64) add(durationUnits(denom, 1), `${denom}.`);
    }
    const candidates = Array.from(map, ([units, suffix]) => ({ units, suffix }))
      .sort((a, b) => b.units - a.units || a.suffix.length - b.suffix.length || a.suffix.localeCompare(b.suffix));
    durationCandidateCache.set(key, candidates);
    return candidates;
  }

  function durationUnits(denom, dots = 0) {
    let total = WHOLE_UNITS / denom;
    let add = total / 2;
    for (let i = 0; i < dots; i++) {
      total += add;
      add /= 2;
    }
    return total;
  }

  function durationUnitsFromBase(baseUnits, dots = 0) {
    let total = baseUnits;
    let add = baseUnits / 2;
    for (let i = 0; i < dots; i++) {
      total += add;
      add /= 2;
    }
    return total;
  }

  function normalizeUnits(value) {
    if (!isIntegerLike(value)) throw new Error(tr("mml.err_fraction_unsupported"));
    return Math.round(value);
  }

  function isIntegerLike(value) {
    return Number.isFinite(value) && Math.abs(value - Math.round(value)) < EPS;
  }

  function countPartChars(parts) {
    return Array.from(parts || []).reduce((sum, part) => sum + String(part || "").trim().length, 0);
  }

  window.MabiOptimizer = Object.freeze({ version: "5.1.1", optimizeMml, removeSilentNotesMml, applySlurRulesMml, generateDynamicsMml, simplifyTemposMml, countShortRestsMml, trimShortRestsMml, addLeadingSilenceMml, adjustVolumesMml, setVolumesMml, simplifyVolumesMml, applyFadeMml, transposeOctavesMml, mapPitchesMml, applyTechniquesMml, splitMmlPages, getMmlTimeline, trimTimeRangeMml });
})();
