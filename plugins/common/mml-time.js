(() => {
  "use strict";

  // 모비바드 공용 시간 단위(단일 출처).
  //   내부 처리 길이: 온음표 = 192칸, 4분음표(1박) = 48칸. 64분음표 = 3칸, 셋잇단(L3·6·12·24·48)도 정수 칸이다.
  //   192보다 잘게 나누지 않는 이유: 48. · 64. 처럼 64분음표보다 짧은 길이는 스펙상 쓸 수 없고 편집 수단도 없다.
  //
  // 쓸 수 있는 길이(칸): 일반 1·2·4·8·16·32·64(+점, 64.은 제외), 셋잇단 3·6·12·24·48(점 없음).
  //   한 토큰은 3칸(64분음표)이 가장 짧고, &·연속 쉼표로 이으면 3·4칸과 6칸 이상의 모든 길이를 쓸 수 있다.
  //   1 · 2 · 5칸은 어떤 조합으로도 쓸 수 없다 → isWritableCells / nearestWritableCells / 길이 쓰기의 이월 보정이 막는다.
  const CELLS_PER_WHOLE = 192;
  const CELLS_PER_BEAT = 48;
  const CELL_BEAT = 1 / CELLS_PER_BEAT;
  const STRAIGHT_LENGTHS = Object.freeze([1, 2, 4, 8, 16, 32, 64]);
  const TRIPLET_LENGTHS = Object.freeze([3, 6, 12, 24, 48]);
  const VALID_LENGTHS = Object.freeze([...STRAIGHT_LENGTHS, ...TRIPLET_LENGTHS].sort((a, b) => a - b));
  const VALID_LENGTH_SET = new Set(VALID_LENGTHS);
  const TRIPLET_SET = new Set(TRIPLET_LENGTHS);
  const MIN_NOTE_CELLS = 3;
  const EPS = 1e-7;

  const isValidLength = n => VALID_LENGTH_SET.has(Number(n));
  const isTripletLength = n => TRIPLET_SET.has(Number(n));

  // 길이 기호(분모 + 점 수)의 칸 수. 쓸 수 없는 조합(64. · 셋잇단의 점 · 목록 밖 분모)은 NaN.
  function lengthCells(denominator, dots = 0) {
    const n = Number(denominator);
    const d = Math.max(0, Math.floor(Number(dots) || 0));
    if (!isValidLength(n)) return NaN;
    if (d > 0 && (isTripletLength(n) || d > 1)) return NaN;
    let cells = CELLS_PER_WHOLE / n;
    if (d === 1) cells *= 1.5;
    return Number.isInteger(cells) ? cells : NaN;
  }

  // 한 토큰으로 쓸 수 있는 길이(긴 것부터).
  const ATOMS = (() => {
    const list = [];
    for (const n of STRAIGHT_LENGTHS) {
      list.push({ cells: CELLS_PER_WHOLE / n, text: String(n), triplet: false });
      const dotted = lengthCells(n, 1);
      if (Number.isFinite(dotted)) list.push({ cells: dotted, text: `${n}.`, triplet: false });
    }
    for (const n of TRIPLET_LENGTHS) list.push({ cells: CELLS_PER_WHOLE / n, text: String(n), triplet: true });
    return Object.freeze(list.sort((a, b) => b.cells - a.cells || a.text.length - b.text.length));
  })();
  const ATOM_BY_CELLS = new Map(ATOMS.map(atom => [atom.cells, atom]));

  function toCells(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n) : 0;
  }

  function isWritableCells(cells) {
    const n = Number(cells);
    if (!Number.isFinite(n) || Math.abs(n - Math.round(n)) > EPS) return false;
    const c = Math.round(n);
    return c === 0 || c === 3 || c === 4 || c >= 6;
  }
  // 음 하나(&로 이은 묶음 포함)의 길이로 쓸 수 있는가: 0은 안 된다.
  const isWritableNoteCells = cells => isWritableCells(cells) && Math.round(Number(cells)) >= MIN_NOTE_CELLS;

  // 가장 가까운 쓸 수 있는 길이. prefer: "near"(같으면 긴 쪽), "down", "up". minimum: 음이면 3, 쉼표면 0.
  function nearestWritableCells(cells, { minimum = 0, prefer = "near" } = {}) {
    const target = Math.max(minimum, Number(cells) || 0);
    const floor = Math.floor(target + EPS);
    const ceil = Math.ceil(target - EPS);
    const down = (() => { for (let c = floor; c >= minimum; c--) if (isWritableCells(c) && (c > 0 || minimum <= 0)) return c; return null; })();
    const up = (() => { for (let c = Math.max(ceil, minimum); c < ceil + 8; c++) if (isWritableCells(c) && (c > 0 || minimum <= 0)) return c; return null; })();
    if (prefer === "down") return down ?? up;
    if (prefer === "up") return up ?? down;
    if (down == null) return up;
    if (up == null) return down;
    return target - down < up - target ? down : up;
  }

  // 칸 수 → 길이 기호 목록(긴 것부터). 토큰 수가 가장 적고, 같으면 글자 수 → 셋잇단 토큰 수가 적은 조합.
  // 쓸 수 없는 길이(1·2·5칸)는 null.
  const planCache = new Map();
  const DP_LIMIT = 960;
  function planCells(cells) {
    const c = toCells(cells);
    if (c <= 0) return c === 0 ? [] : null;
    if (!isWritableCells(c)) return null;
    if (planCache.has(c)) return planCache.get(c);
    let result;
    if (c > DP_LIMIT) {
      // 긴 길이: 앞을 온음표로 채우고 남은 부분만 계산한다.
      const wholes = Math.floor((c - 480) / CELLS_PER_WHOLE);
      const rest = planCells(c - wholes * CELLS_PER_WHOLE);
      result = rest ? Array(wholes).fill(ATOM_BY_CELLS.get(CELLS_PER_WHOLE)).concat(rest) : null;
    } else {
      const best = new Array(c + 1).fill(null);
      best[0] = { count: 0, chars: 0, triplets: 0, atom: null, prev: -1 };
      for (let i = 1; i <= c; i++) {
        let pick = null;
        for (const atom of ATOMS) {
          if (atom.cells > i) continue;
          const prev = best[i - atom.cells];
          if (!prev) continue;
          const cand = { count: prev.count + 1, chars: prev.chars + atom.text.length, triplets: prev.triplets + (atom.triplet ? 1 : 0), atom, prev: i - atom.cells };
          if (!pick || cand.count < pick.count
            || (cand.count === pick.count && cand.chars < pick.chars)
            || (cand.count === pick.count && cand.chars === pick.chars && cand.triplets < pick.triplets)) pick = cand;
        }
        best[i] = pick;
      }
      if (!best[c]) result = null;
      else {
        const atoms = [];
        for (let i = c; i > 0; i = best[i].prev) atoms.push(best[i].atom);
        result = atoms.sort((a, b) => b.cells - a.cells);
      }
    }
    if (result) result = Object.freeze(result.slice());
    planCache.set(c, result);
    return result;
  }

  function lengthTokens(cells) {
    const plan = planCells(cells);
    return plan ? plan.map(atom => atom.text) : null;
  }

  // 길이를 순서대로 쓰는 도구: 쓸 수 없는 길이(1·2·5칸)가 오면 가장 가까운 길이로 쓰고, 남은 차이를 다음 길이에 넘긴다.
  // take(cells, { note }) → { tokens, cells(실제로 쓴 칸) }. 음은 3칸 이상, 쉼표는 0칸(아무것도 안 씀)도 된다.
  function createLengthWriter() {
    let carry = 0;
    return {
      get carry() { return carry; },
      reset() { carry = 0; },
      take(cells, { note = false } = {}) {
        const target = toCells(cells) + carry;
        const minimum = note ? MIN_NOTE_CELLS : 0;
        const written = target >= minimum && isWritableCells(target) ? target : nearestWritableCells(target, { minimum });
        carry = target - written;
        return { tokens: lengthTokens(written) || [], cells: written };
      }
    };
  }

  const beatsToCells = beats => Math.round((Number(beats) || 0) * CELLS_PER_BEAT);
  const cellsToBeats = cells => (Number(cells) || 0) / CELLS_PER_BEAT;
  const isWritableBeats = beats => isWritableCells((Number(beats) || 0) * CELLS_PER_BEAT);

  // 양자화 단위(16 · 32 · 64분음표)별 칸: 일반 격자와 같은 결의 셋잇단 격자.
  //   64 → 64분음표(3칸) / 셋잇단 32분(L48, 4칸), 32 → 32분음표(6칸) / 셋잇단 16분(L24, 8칸), 16 → 16분음표(12칸) / 셋잇단 8분(L12, 16칸)
  function quantizeSteps(division) {
    const d = Number(division);
    if (d === 16) return { straight: 12, triplet: 16 };
    if (d === 32) return { straight: 6, triplet: 8 };
    return { straight: 3, triplet: 4 };
  }

  const distTo = (value, step) => {
    const r = ((value % step) + step) % step;
    return Math.min(r, step - r);
  };
  const snapTo = (value, step) => Math.round(value / step + 1e-9) * step;

  // 셋잇단을 알아보는 양자화(규칙 단일 출처).
  //   items: 노트 목록. getStart/getEnd: 칸 단위(소수 가능)의 원래 시작·끝. groupOf: 같은 연주(트랙·채널)끼리 묶는 열쇠.
  //   1) 판단은 1박 창마다, 연주 묶음마다 한다(서로 다른 악기가 일반 박 · 셋잇단을 동시에 칠 수 있다).
  //   2) 창 안 음 시작이 셋잇단 격자에 맞고 일반 격자에서는 벗어나면 셋잇단, 아니면 일반 격자.
  //      정확한 파일(악보 · 시퀀서)은 하나만 맞아도 셋잇단, 연주 기록(사람 손 · 전사)은 2개 이상 · 오차가 확실할 때만 셋잇단.
  //   3) 한 창에 일반 박과 셋잇단이 섞이면: 정확한 파일은 두 격자 중 가까운 쪽으로 각각, 연주 기록은 일반 격자로.
  //   결과: 노트마다 { start, end } (정수 칸, end > start).
  function quantizeWithTriplets(items, options = {}) {
    const list = Array.from(items || []);
    const getStart = options.getStart || (item => item.start);
    const getEnd = options.getEnd || (item => item.end);
    const groupOf = options.groupOf || (() => 0);
    const steps = options.steps || quantizeSteps(options.division);
    const S = steps.straight;
    const T = options.triplets === false ? 0 : steps.triplet;
    const beat = CELLS_PER_BEAT;
    const exactTol = Math.max(0.03, Number(options.exactTolerance) || 0);

    const raw = list.map(item => ({ s: Number(getStart(item)) || 0, e: Number(getEnd(item)) || 0, g: groupOf(item) }));
    // 파일이 정확한가: 음 시작의 대부분이 가장 고운 일반(3칸) · 셋잇단(4칸) 격자에 거의 정확히 놓였다.
    let exact = options.exact;
    if (exact == null) {
      let hit = 0;
      for (const r of raw) if (Math.min(distTo(r.s, 3), distTo(r.s, 4)) <= exactTol) hit++;
      exact = raw.length > 0 && hit / raw.length >= 0.85;
    }

    // 창(연주 묶음 · 박)마다 격자를 고른다.
    const windows = new Map();
    const keyOf = (g, k) => `${g}|${k}`;
    for (const r of raw) {
      const k = Math.floor((r.s + 1e-6) / beat);
      const key = keyOf(r.g, k);
      if (!windows.has(key)) windows.set(key, []);
      windows.get(key).push(r.s - k * beat);
    }
    // 한 창에서 일반 격자(gs)와 셋잇단 격자(gt)를 견준다. margin: 한쪽에만 맞는다고 볼 차이(칸).
    const compare = (offsets, gs, gt, margin, bothTol) => {
      let tripletOnly = 0, straightOnly = 0, errS = 0, errT = 0, informative = 0;
      for (const o of offsets) {
        const ds = distTo(o, gs), dt = distTo(o, gt);
        // 두 격자에 모두 맞는 자리(박 머리 등)는 판단에 쓰지 않는다.
        if (ds <= bothTol && dt <= bothTol) continue;
        informative++;
        errS += ds; errT += dt;
        if (dt + margin < ds) tripletOnly++;
        else if (ds + margin < dt) straightOnly++;
      }
      return { tripletOnly, straightOnly, errS, errT, informative };
    };
    const modeOf = new Map();
    let tripletWindows = 0;
    if (T > 0) {
      for (const [key, offsets] of windows) {
        let mode = null;
        if (exact) {
          // 정확한 파일: 고른 양자화의 일반 격자와 같은 결의 셋잇단 격자를 바로 견준다.
          const c = compare(offsets, S, T, 0.5, 0.75);
          if (c.tripletOnly && !c.straightOnly) mode = { kind: "triplet", step: T };
          else if (c.tripletOnly && c.straightOnly) mode = { kind: "mixed", step: T };
        } else {
          // 연주 기록: 64분음표 격자는 셋잇단도 1칸 안으로 흉내 내므로 판단에는 쓰지 않는다.
          // 32분음표 격자(6칸)를 셋잇단 8분(16칸) → 셋잇단 16분(8칸) 격자와 견주어, 확실할 때만 셋잇단으로 본다.
          for (const gt of [16, 8]) {
            const c = compare(offsets, 6, gt, 1, 1);
            if (c.tripletOnly >= 2 && !c.straightOnly && c.errT / c.informative <= 1.25 && c.errT * 2 <= c.errS) {
              mode = { kind: "triplet", step: Math.max(T, gt) };
              break;
            }
          }
        }
        if (mode) { modeOf.set(key, mode); tripletWindows++; }
      }
    }
    const snapAt = (value, group, isEnd) => {
      // 끝은 바로 앞 칸이 속한 창의 격자를 따른다(창 경계에 닿는 끝은 어느 격자로도 같다).
      const k = Math.floor((value - (isEnd ? 1e-6 : -1e-6)) / beat);
      const found = modeOf.get(keyOf(group, k));
      const mode = found ? found.kind : "straight";
      const T = found ? found.step : 0;
      if (mode === "triplet") return { value: snapTo(value, T), step: T };
      if (mode === "mixed") {
        const a = snapTo(value, S), b = snapTo(value, T);
        return Math.abs(a - value) <= Math.abs(b - value) ? { value: a, step: S } : { value: b, step: T };
      }
      return { value: snapTo(value, S), step: S };
    };
    const out = raw.map(r => {
      const s0 = snapAt(Math.max(0, r.s), r.g, false);
      const start = Math.max(0, s0.value);
      let end = snapAt(Math.max(r.e, r.s), r.g, true).value;
      if (end < start + s0.step) end = start + s0.step;
      return { start, end };
    });
    out.exact = exact;
    out.tripletWindows = tripletWindows;
    return out;
  }

  // 노트 분배기의 분포를 들여다볼 창(4분음표당 칸 수: 4 = 16분, 8 = 32분, 16 = 64분)을 곡에서 고른다.
  //   창이 의미 있는 가장 짧은 음 간격보다 넓으면 차례로 친 음이 한 덩어리(화음)로 뭉친다 → 그보다 넓지 않게.
  //   창이 시작 시각의 흔들림보다 좁으면 같은 순간에 친 음이 따로 논다 → 흔들림의 두 배보다 넓게.
  //   onsets: 양자화한 음 시작(칸), offsets(선택): 원래 시작 - 양자화한 시작(칸).
  function chooseAnalysisWindow(onsets, offsets = []) {
    const starts = Array.from(new Set(Array.from(onsets || []).map(v => Math.round(Number(v) || 0)))).sort((a, b) => a - b);
    const iois = [];
    for (let i = 1; i < starts.length; i++) if (starts[i] > starts[i - 1]) iois.push(starts[i] - starts[i - 1]);
    if (!iois.length) return { windowPerBeat: 4, minInterval: null, jitter: 0 };
    iois.sort((a, b) => a - b);
    // 아주 드문 꾸밈음은 빼고(가장 짧은 5%), 자주 쓰는 가장 짧은 간격을 본다.
    const minInterval = iois[Math.min(iois.length - 1, Math.floor(iois.length * 0.05))];
    const jit = Array.from(offsets || []).map(v => Math.abs(Number(v) || 0)).sort((a, b) => a - b);
    const jitter = jit.length ? jit[Math.floor(jit.length / 2)] : 0;
    const windows = [12, 6, 3];   // 16분 · 32분 · 64분(칸)
    let pick = windows.find(w => w <= minInterval && w >= 2 * jitter);
    if (pick == null) pick = windows.find(w => w <= minInterval) ?? 3;
    return { windowPerBeat: CELLS_PER_BEAT / pick, minInterval, jitter };
  }

  // 가변 간격: 곡을 구간으로 나눠 구간마다 분포를 들여다볼 창을 따로 고른다.
  //   마디마다 그 마디의 짧은 음 간격 · 흔들림으로 창(16 · 32 · 64분)을 고르고,
  //   촘촘한 창은 한 마디라도 받아들이고(차례로 친 음이 뭉쳐 사라지지 않게), 성긴 창은 4마디 이상 이어질 때만 받아들인다(판단이 흔들리지 않게).
  //   items: [{ start(양자화한 시작 칸), offset(원래 - 양자화, 칸) }], barCells: 한 마디 칸 수(4/4 = 192).
  //   결과: { sections: [[시작 칸, 4분음표당 창 수]], finest, coarsest }. 4분음표당 창 수: 4 = 16분, 8 = 32분, 16 = 64분.
  const MIN_COARSE_BARS = 4;
  function chooseAnalysisWindowMap(items, { barCells = CELLS_PER_WHOLE } = {}) {
    const bar = Math.max(CELLS_PER_BEAT, Math.round(Number(barCells) || CELLS_PER_WHOLE));
    const list = Array.from(items || []).map(item => ({ start: Math.round(Number(item.start) || 0), offset: Math.abs(Number(item.offset) || 0) }))
      .sort((a, b) => a.start - b.start);
    const whole = chooseAnalysisWindow(list.map(item => item.start), list.map(item => item.offset));
    const fallback = CELLS_PER_BEAT / whole.windowPerBeat;
    if (!list.length) return { sections: [[0, whole.windowPerBeat]], finest: whole.windowPerBeat, coarsest: whole.windowPerBeat };
    const barCount = Math.floor(list[list.length - 1].start / bar) + 1;
    const perBar = Array.from({ length: barCount }, () => ({ iois: [], offsets: [] }));
    let previous = null;
    for (const item of list) {
      const b = Math.floor(item.start / bar);
      perBar[b].offsets.push(item.offset);
      if (previous != null && item.start > previous) perBar[b].iois.push(item.start - previous);
      if (previous == null || item.start > previous) previous = item.start;
    }
    const windows = [12, 6, 3];
    let choice = perBar.map(({ iois, offsets }) => {
      if (iois.length < 2) return null;
      iois.sort((a, b) => a - b);
      const minInterval = iois[Math.floor(iois.length * 0.1)];
      offsets.sort((a, b) => a - b);
      const jitter = offsets[Math.floor(offsets.length / 2)] || 0;
      return windows.find(w => w <= minInterval && w >= 2 * jitter) ?? windows.find(w => w <= minInterval) ?? 3;
    });
    // 음이 거의 없는 마디는 앞 마디(없으면 뒤 마디, 그것도 없으면 곡 전체 값)를 따른다.
    for (let i = 0; i < choice.length; i++) if (choice[i] == null && i > 0) choice[i] = choice[i - 1];
    for (let i = choice.length - 1; i >= 0; i--) if (choice[i] == null) choice[i] = i + 1 < choice.length ? choice[i + 1] : fallback;
    // 성긴 창이 짧게(4마디 미만) 끼어 있으면 이웃 가운데 촘촘한 쪽으로 맞춘다. 바뀌지 않을 때까지 되풀이.
    for (let guard = 0; guard < 8; guard++) {
      const runs = [];
      for (let i = 0; i < choice.length; i++) {
        if (runs.length && runs[runs.length - 1].w === choice[i]) runs[runs.length - 1].len++;
        else runs.push({ w: choice[i], at: i, len: 1 });
      }
      let changed = false;
      runs.forEach((run, r) => {
        if (run.len >= MIN_COARSE_BARS) return;
        const neighbors = [runs[r - 1]?.w, runs[r + 1]?.w].filter(w => w != null);
        if (!neighbors.length) return;
        const finer = Math.min(...neighbors);
        if (run.w > finer) { for (let i = run.at; i < run.at + run.len; i++) choice[i] = finer; changed = true; }
      });
      if (!changed) break;
    }
    const sections = [];
    choice.forEach((w, i) => {
      const perBeat = CELLS_PER_BEAT / w;
      if (!sections.length || sections[sections.length - 1][1] !== perBeat) sections.push([i * bar, perBeat]);
    });
    sections[0][0] = 0;
    const values = sections.map(section => section[1]);
    return { sections, finest: Math.max(...values), coarsest: Math.min(...values) };
  }

  window.MabiTime = Object.freeze({
    CELLS_PER_WHOLE, CELLS_PER_BEAT, CELL_BEAT, MIN_NOTE_CELLS,
    STRAIGHT_LENGTHS, TRIPLET_LENGTHS, VALID_LENGTHS,
    isValidLength, isTripletLength, lengthCells,
    isWritableCells, isWritableNoteCells, isWritableBeats, nearestWritableCells,
    lengthTokens, createLengthWriter,
    beatsToCells, cellsToBeats,
    quantizeSteps, quantizeWithTriplets, chooseAnalysisWindow, chooseAnalysisWindowMap,
  });
})();
