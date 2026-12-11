// MobiBard 전사 정리(시험) — window.MabiTranscriptionCleanup
//
// 오디오 전사(Wave2MIDI 등)로 만든 MIDI는 "그 소리가 났을 가능성"만 담고 있어서, 음악다운지의 기준이 없다.
// 이 모듈은 채널 배정(분류기)에 넘기기 전에 노트를 음악 · 지각 규칙으로 다듬는다. 원본 MIDI는 바꾸지 않고 복사본을 돌려준다.
//
// 근거로 삼은 것(값은 보수적으로 잡았다)
//  - 동시성 지각: 두 음의 시작 차이가 약 20~30ms 안이면 한 화음으로 들린다(피아노 음 기준 약 30ms).
//    연주에서도 멜로디가 반주보다 20~40ms 먼저 나오는 경우가 흔하다(멜로디 리드).
//  - 배음 오류: 다성 전사에서 가장 흔한 오류는 옥타브 · 12도 · 2옥타브처럼 배음 위치에 생기는 가짜 음이다.
//  - 비브라토: 노래는 초당 5~8회, 폭 약 ±0.5~1반음(현악기는 더 좁다). 반 주기(약 60~100ms) 길이의 반음 옆 조각으로 쪼개진다.
//  - 스쿱 · 포르타멘토: 노래 · 현악기는 본음 아래에서 50~150ms 동안 끌어올리며 들어간다. 지각되는 음 시작은 끌어올림이 시작된 곳이다.
//  - 조성: Krumhansl-Kessler 조 성향 프로필로 구간별 조를 추정해, 조에서 벗어난 짧고 약한 음일수록 흔들림 · 잡음으로 본다.
//  - 레가토 · 스타카토: 같은 리듬이 이어지는 구간에서는 연주자가 비슷한 길이 비율을 유지한다(전사의 끝점 흔들림은 그 비율을 흩뜨린다).
//
// 처리 순서(각 단계는 앞 단계 결과를 받는다)
//  1 완전 중복 제거  2 화음 시작 맞추기  3 쪼개진 같은 음 합치기  4 배음 유령 제거
//  6 스쿱(끌어올림) 정리  7 글리산도 경과음 정리  8 비브라토 쪼개짐 합치기  5 잡음 노트 제거(앞 단계로 설명되지 않은 것만)  9 옥타브 튐 되돌리기
//  10 끝점 정리(짧은 틈 메우기 · 같은 음 겹침 자르기)  11 길이 비율 통일(같은 리듬 구간)
//  12 세기 흔들림 정리  13 리듬 정리(16분 격자)  14 템포 흔들림 정리(T 명령 줄이기)
//
// 수준(level): 0 끔, 1 약, 2 중, 3 강. 수준이 높을수록 문턱이 넓어진다.
// 수준은 window.MobibardTranscriptionCleanupLevel(0~3)에서 읽는다. 처음 값은 localStorage "mobibard.transcriptionCleanupLevel".
(function (root) {
  "use strict";

  const DRUM_CHANNEL = 9;
  // Krumhansl-Kessler 조 성향 프로필(C 기준)
  const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  // 배음 위치(반음): 옥타브, 12도, 2옥타브, 17도, 19도
  const HARMONIC_INTERVALS = [12, 19, 24, 28, 31];

  // 수준별 문턱(초 · 비율)
  const LEVELS = {
    1: { simul: 0.020, mergeGap: 0.025, ghostAbs: 0.020, ghostWeak: 0.035, weakRatio: 0.5, harmonicVel: 0.6, wobble: 0.08, scoop: 0.09, gliss: 0.07, gapFill: 0.040, gapFillRatio: 0.15, octave: false, articulation: false, artTol: 1, velTol: 6, gridTol: 0.2, tempoTol: 0.03, tempoMinBeats: 16, tempoDrift: 0.12 },
    2: { simul: 0.030, mergeGap: 0.035, ghostAbs: 0.025, ghostWeak: 0.045, weakRatio: 0.6, harmonicVel: 0.75, wobble: 0.11, scoop: 0.12, gliss: 0.09, gapFill: 0.060, gapFillRatio: 0.20, octave: true, articulation: true, artTol: 0.1, velTol: 10, gridTol: 0.35, tempoTol: 0.06, tempoMinBeats: 8, tempoDrift: 0.25 },
    3: { simul: 0.040, mergeGap: 0.050, ghostAbs: 0.030, ghostWeak: 0.060, weakRatio: 0.7, harmonicVel: 0.85, wobble: 0.14, scoop: 0.15, gliss: 0.11, gapFill: 0.090, gapFillRatio: 0.30, octave: true, articulation: true, artTol: 0.05, velTol: 16, gridTol: 0.5, tempoTol: 0.10, tempoMinBeats: 8, tempoDrift: 0.5 },
  };

  // 처음 읽을 때 기기에 기억된 수준을 불러온다(Simple · Player가 같은 값을 쓴다).
  if (root.MobibardTranscriptionCleanupLevel == null) {
    try { root.MobibardTranscriptionCleanupLevel = Number(root.localStorage?.getItem("mobibard.transcriptionCleanupLevel")) || 0; } catch (_) { root.MobibardTranscriptionCleanupLevel = 0; }
  }

  function getLevel() {
    const value = Math.round(Number(root.MobibardTranscriptionCleanupLevel) || 0);
    return value >= 1 && value <= 3 ? value : 0;
  }

  // ---- 틱 ↔ 초 ----
  function buildClock(tempoEvents, ppq) {
    const list = (tempoEvents || [])
      .map(t => ({ tick: Math.max(0, Number(t.tick) || 0), mpqn: Number(t.mpqn) > 0 ? Number(t.mpqn) : (Number(t.bpm) > 0 ? 60000000 / Number(t.bpm) : 500000) }))
      .sort((a, b) => a.tick - b.tick);
    if (!list.length || list[0].tick > 0) list.unshift({ tick: 0, mpqn: 500000 });
    const segs = [];
    let sec = 0;
    for (let i = 0; i < list.length; i++) {
      const spt = list[i].mpqn / 1e6 / ppq;
      segs.push({ tick: list[i].tick, sec, spt });
      if (i + 1 < list.length) sec += (list[i + 1].tick - list[i].tick) * spt;
    }
    const find = (key, value) => {
      let lo = 0, hi = segs.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (segs[mid][key] <= value) lo = mid; else hi = mid - 1; }
      return segs[lo];
    };
    return {
      toSec: tick => { const s = find("tick", tick); return s.sec + (tick - s.tick) * s.spt; },
      toTick: sec => { const s = find("sec", sec); return Math.round(s.tick + (sec - s.sec) / s.spt); },
    };
  }

  function median(values) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  // ---- 조 추정: 8초 창마다 길이 가중 음 분포와 24개 조 프로필의 상관이 가장 큰 조 ----
  function estimateKeys(notes) {
    const WINDOW = 8;
    const end = notes.reduce((m, n) => Math.max(m, n.e), 0);
    const windows = [];
    for (let t = 0; t < end + 1e-9; t += WINDOW / 2) {
      const hist = new Array(12).fill(0);
      for (const n of notes) {
        const a = Math.max(n.s, t), b = Math.min(n.e, t + WINDOW);
        if (b > a) hist[((n.p % 12) + 12) % 12] += (b - a) * (0.5 + n.v / 254);
      }
      windows.push({ t, scale: bestKeyScale(hist) });
    }
    return sec => {
      if (!windows.length) return null;
      const idx = Math.min(windows.length - 1, Math.max(0, Math.round((sec - WINDOW / 2) / (WINDOW / 2))));
      return windows[idx].scale;
    };
  }
  function bestKeyScale(hist) {
    const total = hist.reduce((a, b) => a + b, 0);
    if (total <= 0) return null;
    let best = null;
    for (const [profile, minor] of [[KK_MAJOR, false], [KK_MINOR, true]]) {
      for (let tonic = 0; tonic < 12; tonic++) {
        const r = correlation(hist, i => profile[(i - tonic + 12) % 12]);
        if (!best || r > best.r) best = { r, tonic, minor };
      }
    }
    if (!best || best.r < 0.5) return null;   // 조가 분명하지 않으면 조 판단을 쓰지 않는다
    const steps = best.minor ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11];   // 단조는 화성단음계 7음 포함
    return new Set(steps.map(s => (best.tonic + s) % 12));
  }
  function correlation(hist, profileAt) {
    const xs = hist, ys = hist.map((_, i) => profileAt(i));
    const mx = xs.reduce((a, b) => a + b, 0) / 12, my = ys.reduce((a, b) => a + b, 0) / 12;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < 12; i++) { num += (xs[i] - mx) * (ys[i] - my); dx += (xs[i] - mx) ** 2; dy += (ys[i] - my) ** 2; }
    return dx && dy ? num / Math.sqrt(dx * dy) : 0;
  }

  // ---- 본 처리 ----
  // notes: 공용 MIDI 파서의 노트({ startTick, endTick, midi, velocity, channel, trackIndex, ... }).
  // 돌려주는 값: { notes(같은 모양의 새 배열), report }
  function cleanupMidiNotes(sourceNotes, { ppq = 480, tempoEvents = [], level = getLevel() } = {}) {
    const cfg = LEVELS[level];
    const report = { level, before: (sourceNotes || []).length, after: 0, duplicate: 0, chordAligned: 0, merged: 0, harmonic: 0, noise: 0, scoop: 0, gliss: 0, wobble: 0, octave: 0, gapFilled: 0, overlapTrimmed: 0, articulation: 0, velocity: 0, grid: 0, gridEnd: 0, tempoBefore: 0, tempoAfter: 0 };
    if (!cfg || !Array.isArray(sourceNotes) || !sourceNotes.length) return { notes: sourceNotes || [], report: { ...report, after: report.before }, tempoEvents };
    const clock = buildClock(tempoEvents, ppq);

    // 작업용 노트(초 단위). src는 원래 노트(나머지 필드를 그대로 돌려주기 위해).
    let work = sourceNotes.map((n, i) => ({
      id: i, src: n,
      s: clock.toSec(Number(n.startTick) || 0), e: clock.toSec(Math.max(Number(n.endTick) || 0, (Number(n.startTick) || 0) + 1)),
      p: Math.round(Number(n.midi ?? n.pitch) || 0), v: Math.max(1, Number(n.velocity) || 64),
      drum: Number(n.channel) === DRUM_CHANNEL,
      line: `${n.trackIndex ?? 0}:${n.channel ?? 0}`,
      dead: false,
    }));
    const melodic = () => work.filter(n => !n.dead && !n.drum);
    const byStart = list => list.slice().sort((a, b) => a.s - b.s || a.p - b.p);
    const velMedian = median(work.filter(n => !n.drum).map(n => n.v)) || 64;
    const keyAt = estimateKeys(melodic());
    const inKey = n => { const scale = keyAt(n.s); return !scale || scale.has(((n.p % 12) + 12) % 12); };
    // 조에서 벗어난 음은 흔들림 · 잡음 문턱을 1.5배로 넓혀 본다(의도된 반음계 음은 대개 길거나 강하다).
    const loose = n => (inKey(n) ? 1 : 1.5);

    // 1. 완전 중복(같은 선 · 같은 음 · 거의 같은 시작): 하나만 남긴다(드럼 포함).
    {
      const seen = new Map();
      for (const n of byStart(work)) {
        const key = `${n.line}|${n.p}`;
        const prev = seen.get(key);
        if (prev && !prev.dead && Math.abs(prev.s - n.s) < 0.005) {
          prev.e = Math.max(prev.e, n.e); prev.v = Math.max(prev.v, n.v); n.dead = true; report.duplicate++;
        } else seen.set(key, n);
      }
    }

    // 2. 화음 시작 맞추기: 시작 차이가 동시성 문턱 안인 음들(같은 선)은 가장 센 음의 시작에 맞춘다.
    //    양자화 때 한 화음이 두 칸으로 갈라지는 것을 막는다. 끝은 그대로 둔다.
    {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list);
        let i = 0;
        while (i < sorted.length) {
          let j = i;
          while (j + 1 < sorted.length && sorted[j + 1].s - sorted[i].s <= cfg.simul) j++;
          if (j > i) {
            const group = sorted.slice(i, j + 1);
            const anchor = group.reduce((a, b) => (b.v > a.v ? b : a)).s;
            for (const n of group) if (Math.abs(n.s - anchor) > 1e-6) { n.s = anchor; if (n.e - n.s < 0.02) n.e = n.s + 0.02; report.chordAligned++; }
          }
          i = j + 1;
        }
      }
    }

    // 3. 쪼개진 같은 음 합치기: 같은 선 · 같은 음이 아주 짧은 틈으로 다시 시작하고, 뒤 음이 더 세게 치지 않았으면 한 음이다.
    {
      const groups = groupBy(melodic(), n => `${n.line}|${n.p}`);
      for (const list of groups.values()) {
        const sorted = byStart(list);
        let cur = sorted[0];
        for (let k = 1; k < sorted.length; k++) {
          const n = sorted[k];
          const gap = n.s - cur.e;
          if (gap <= cfg.mergeGap && n.v <= cur.v + 12 && n.s > cur.s) {
            cur.e = Math.max(cur.e, n.e); n.dead = true; report.merged++;
          } else cur = n;
        }
      }
    }

    // 4. 배음 유령: 더 센 음과 거의 같이 시작해 그 음 안에 들어 있는, 배음 위치(옥타브 · 12도 등)의 약한 음.
    {
      const list = byStart(melodic());
      for (let a = 0; a < list.length; a++) {
        const ghost = list[a];
        if (ghost.dead) continue;
        for (let b = 0; b < list.length; b++) {
          const fund = list[b];
          if (b === a || fund.dead) continue;
          if (fund.s - ghost.s > cfg.simul * 1.5) break;
          if (Math.abs(fund.s - ghost.s) > cfg.simul * 1.5) continue;
          if (!HARMONIC_INTERVALS.includes(ghost.p - fund.p)) continue;
          if (ghost.v > fund.v * cfg.harmonicVel) continue;
          if (ghost.e - ghost.s > (fund.e - fund.s) * 1.25) continue;
          ghost.dead = true; report.harmonic++;
          break;
        }
      }
    }

    // 6~8은 "이어지는 음" 관계를 본다: 같은 선에서 앞 음이 끝나는 곳(±30ms)에서 시작하는 음.
    const CONTIG = 0.03;
    // 시작 시각 순으로 정렬된 목록에서 [from, to] 구간에 시작하는 음만 훑는다(앞 단계에서 시작이 조금 움직여도 되게 여유를 둔다).
    const lowerBound = (list, t) => { let lo = 0, hi = list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].s < t) lo = mid + 1; else hi = mid; } return lo; };
    const SLACK = 0.25;
    const windowOf = (list, from, to) => {
      const out = [];
      for (let k = lowerBound(list, from - SLACK); k < list.length && list[k].s <= to + SLACK; k++) out.push(list[k]);
      return out;
    };
    const MAX_HOLD = 8;   // 앞 음을 찾을 때 거슬러 볼 최대 길이(초)
    const contiguousNext = (list, n) => {
      let best = null;
      for (const m of windowOf(list, n.e - CONTIG, n.e + CONTIG)) {
        if (m === n || m.dead) continue;
        if (m.s < n.e - CONTIG || m.s > n.e + CONTIG || m.s <= n.s) continue;
        if (!best || Math.abs(m.p - n.p) < Math.abs(best.p - n.p)) best = m;
      }
      return best;
    };

    // 6. 스쿱(끌어올림): 짧은 음 바로 뒤에 1~3반음 위(또는 아래)의 더 긴 음이 이어지면, 짧은 음은 들어가는 동작이다.
    //    짧은 음을 지우고 본음의 시작을 짧은 음의 시작으로 당긴다(지각되는 시작).
    {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list);
        for (const x of sorted) {
          if (x.dead) continue;
          const dur = x.e - x.s;
          if (dur > cfg.scoop * loose(x)) continue;
          const y = contiguousNext(sorted, x);
          if (!y) continue;
          const step = Math.abs(y.p - x.p);
          if (step < 1 || step > 3) continue;
          if (dur > (y.e - y.s) * 0.35 || x.v > y.v + 8) continue;
          // 앞 음에서 이어 들어온 경우, 같은 방향으로 계단을 밟는 경과음(예: 도-레-미)이나
          // 앞 음과 본음이 같은 이웃음은 실제 선율이므로 그대로 둔다.
          const prev = windowOf(sorted, x.s - MAX_HOLD, x.s).find(m => !m.dead && m !== x && m.s < x.s && Math.abs(m.e - x.s) <= CONTIG);
          if (prev && (prev.p === y.p || Math.sign(x.p - prev.p) === Math.sign(y.p - x.p))) continue;
          y.s = x.s; x.dead = true; report.scoop++;
        }
      }
    }

    // 글리산도로 볼 수 있는 구간: 모두 반음 계단(반음계로 미끄러짐)이거나, 조에서 벗어난 음이 섞여 있을 때.
    //    온음이 섞인 조 안의 빠른 음계는 실제 연주(스케일 런)로 보고 남긴다.
    const isSmear = (head, run, tail) => {
      const seq = [head, ...run, tail];
      const chromatic = seq.every((n, k) => k === 0 || Math.abs(n.p - seq[k - 1].p) === 1);
      return chromatic || run.some(n => !inKey(n));
    };

    // 7. 글리산도 경과음: 긴 음 → (짧은 음 3개 이상이 1~2반음씩 한 방향으로) → 긴 음이면 사이 음을 지우고 앞 음을 다음 음 시작까지 잇는다.
    {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list);
        for (const head of sorted) {
          if (head.dead || head.e - head.s <= cfg.gliss * 2) continue;
          const run = [];
          let cur = head, dir = 0;
          for (;;) {
            const next = contiguousNext(sorted, cur);
            if (!next) break;
            const step = next.p - cur.p;
            if (Math.abs(step) < 1 || Math.abs(step) > 2 || (dir && Math.sign(step) !== dir)) break;
            dir = Math.sign(step);
            if (next.e - next.s > cfg.gliss) { if (run.length >= 3 && isSmear(head, run, next)) { for (const r of run) { r.dead = true; report.gliss++; } head.e = next.s; } break; }
            run.push(next);
            cur = next;
          }
        }
      }
    }

    // 8. 비브라토 쪼개짐: A → (짧은 반음 · 온음 옆 조각들) → A 처럼 같은 음 사이에 끼인 짧은 조각은 A에 흡수해 한 음으로 합친다.
    //    음 끝에 붙은 짧은 반음 옆 꼬리(뒤에 이어지는 음이 없을 때)도 앞 음에 흡수한다.
    {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list);
        for (const a of sorted) {
          if (a.dead) continue;
          const pieces = [];
          let cur = a;
          let lastHold = a.e - a.s;   // 바로 앞에 머문 본음 조각의 길이
          for (;;) {
            const next = contiguousNext(sorted, cur);
            if (!next) {
              // 끝 꼬리: 조각이 하나뿐이고 그 뒤로 이어지는 음이 없으면 흡수
              if (pieces.length === 1 && pieces[0].e - pieces[0].s <= 0.6 * lastHold) { a.e = Math.max(a.e, pieces[0].e); pieces[0].dead = true; report.wobble++; }
              break;
            }
            if (next.p === a.p) {
              // 트릴 보호: 비브라토로 갈라진 조각은 본음보다 확실히 짧다. 본음 조각과 길이가 비슷하면(트릴 · 꾸밈) 그대로 둔다.
              const pieceDur = pieces.reduce((sum, piece) => sum + piece.e - piece.s, 0);
              if (pieces.length && pieceDur > 0.6 * Math.min(lastHold, next.e - next.s)) break;
              if (pieces.length) {
                for (const piece of pieces) { piece.dead = true; report.wobble++; }
                a.e = Math.max(a.e, next.e); next.dead = true; report.wobble++;
                lastHold = next.e - next.s;
                pieces.length = 0;
                cur = a;
                continue;
              }
              break;   // 같은 음 재시작은 3단계에서 이미 판단했다
            }
            const near = Math.abs(next.p - a.p) <= 2;
            // 조 안의 이웃음(예: 16분음표 도-레-도)은 실제 꾸밈일 수 있어 문턱을 좁히고, 조 밖 반음 조각은 넓힌다.
            const wobbleLimit = cfg.wobble * (inKey(next) ? 0.8 : 1.3);
            if (!near || next.e - next.s > wobbleLimit || next.v > a.v + 10) break;
            pieces.push(next);
            cur = next;
            if (pieces.length > 6) break;
          }
        }
      }
    }

    // 5. 잡음 노트: 아주 짧거나, 짧으면서 약한 음(드럼 제외). 조에서 벗어난 음은 문턱을 넓힌다.
    //    스쿱 · 글리산도 · 비브라토로 설명되는 짧은 음을 먼저 처리한 뒤에 남은 것만 본다.
    //    앞 · 뒤 음 사이에 끼어 있던 잡음을 지우면, 앞 음이 그 자리까지 이어서 울린 것으로 본다(구멍을 만들지 않는다).
    {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list);
        for (const n of sorted) {
          if (n.dead) continue;
          const dur = n.e - n.s;
          const f = loose(n);
          const isNoise = (dur < cfg.ghostAbs * f && n.v < velMedian) || (dur < cfg.ghostWeak * f && n.v < velMedian * cfg.weakRatio);
          if (!isNoise) continue;
          n.dead = true; report.noise++;
          const prev = windowOf(sorted, n.s - MAX_HOLD, n.s).find(m => !m.dead && m.s < n.s && Math.abs(m.e - n.s) <= CONTIG);
          const next = windowOf(sorted, n.e - CONTIG, n.e + CONTIG).find(m => !m.dead && m !== n && Math.abs(m.s - n.e) <= CONTIG);
          if (prev && next) prev.e = Math.max(prev.e, next.s);
        }
      }
    }

    // 9. 옥타브 튐: 같은 선의 앞 · 뒤 음이 모두 10반음 이상 떨어져 있는데, 옥타브만 옮기면 둘 다 7반음 안으로 들어오는 짧은 음.
    if (cfg.octave) {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list).filter(n => !n.dead);
        for (let k = 1; k + 1 < sorted.length; k++) {
          const prev = sorted[k - 1], n = sorted[k], next = sorted[k + 1];
          if (n.e - n.s > 0.3) continue;
          if (n.s - prev.e > 0.15 || next.s - n.e > 0.15) continue;
          if (Math.abs(n.s - prev.s) < cfg.simul || Math.abs(next.s - n.s) < cfg.simul) continue;   // 화음 안의 음은 건드리지 않는다
          if (Math.abs(n.p - prev.p) < 10 || Math.abs(n.p - next.p) < 10) continue;
          for (const shift of [12, -12]) {
            const p = n.p + shift;
            if (Math.abs(p - prev.p) <= 7 && Math.abs(p - next.p) <= 7) { n.p = p; report.octave++; break; }
          }
        }
      }
    }

    // 10. 끝점 정리: 같은 선에서 다음 시작까지의 짧은 틈은 메우고(끝점 흔들림), 같은 음의 겹침은 다음 시작에서 자른다.
    {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const onsets = [...new Set(list.map(n => n.s))].sort((a, b) => a - b);
        const nextOnset = t => { let lo = 0, hi = onsets.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (onsets[mid] <= t + 1e-6) lo = mid + 1; else hi = mid; } return lo < onsets.length ? onsets[lo] : null; };
        const samePitchNext = groupBy(list, n => n.p);
        for (const n of list) {
          const next = nextOnset(n.s);
          if (next != null) {
            const gap = next - n.e, ioi = next - n.s;
            if (gap > 0 && gap <= cfg.gapFill && gap <= ioi * cfg.gapFillRatio) { n.e = next; report.gapFilled++; }
          }
          const same = samePitchNext.get(n.p).filter(m => m.s > n.s + 1e-6).sort((a, b) => a.s - b.s)[0];
          if (same && n.e > same.s) { n.e = Math.max(n.s + 0.02, same.s); report.overlapTrimmed++; }
        }
      }
    }

    // 11. 길이 비율 통일: 혼자 울리는 음이 같은 간격(±20%)으로 3개 이상 이어지는 구간에서, 길이/간격 비율을 구간의 대표값으로 맞춘다.
    //     대부분 이어지면(비율 0.8 이상) 레가토로 모두 잇고, 대부분 짧으면 흩어진 길이를 대표 비율로 모은다.
    if (cfg.articulation) {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list);
        const solo = sorted.filter(n => !sorted.some(m => m !== n && Math.abs(m.s - n.s) < cfg.simul));
        let i = 0;
        while (i + 2 < solo.length) {
          const ioi0 = solo[i + 1].s - solo[i].s;
          let j = i + 1;
          while (j + 1 < solo.length) {
            const ioi = solo[j + 1].s - solo[j].s;
            if (ioi0 <= 0 || Math.abs(ioi - ioi0) > ioi0 * 0.2) break;
            j++;
          }
          if (j - i >= 2) {
            const run = solo.slice(i, j);   // 마지막 음은 다음 간격을 모르므로 제외
            const ratios = run.map((n, k) => (n.e - n.s) / (solo[i + k + 1].s - n.s));
            const r = median(ratios);
            run.forEach((n, k) => {
              const ioi = solo[i + k + 1].s - n.s;
              const ratio = ratios[k];
              let target = null;
              if (r >= 0.8 && ratio >= 0.5 && ratio < 0.98) target = 1;
              else if (r < 0.8 && Math.abs(ratio - r) > cfg.artTol) target = r;
              if (target != null) { n.e = n.s + Math.max(0.02, ioi * target); report.articulation++; }
            });
          }
          i = Math.max(i + 1, j);
        }
      }
    }

    // 12. 세기 흔들림 정리: 전사의 세기 추정은 음마다 ±10 정도 흔들린다. 같은 선에서 앞뒤 1초 안 음들의 중앙값과
    //     문턱 이내로만 다르면 중앙값으로 맞춘다. 문턱을 넘는 음(악센트 · 셈여림 변화)은 그대로 둔다.
    //     MML에서는 이 흔들림이 V 명령으로 쏟아져 나오므로 글자 수와 듣기 모두에 영향이 크다.
    {
      const lines = groupBy(melodic(), n => n.line);
      for (const list of lines.values()) {
        const sorted = byStart(list);
        const original = sorted.map(n => n.v);
        sorted.forEach((n, k) => {
          const near = [];
          for (let j = k; j >= 0 && sorted[j].s >= n.s - 1; j--) near.push(original[j]);
          for (let j = k + 1; j < sorted.length && sorted[j].s <= n.s + 1; j++) near.push(original[j]);
          if (near.length < 3) return;
          const med = median(near);
          if (Math.abs(n.v - med) <= cfg.velTol && Math.round(med) !== n.v) { n.v = Math.round(med); report.velocity++; }
        });
      }
    }

    // 틱으로 되돌린다(원래 템포 기준: 박 위치가 그대로 유지된다).
    const items = [];
    for (const n of work) {
      if (n.dead) continue;
      const startTick = Math.max(0, clock.toTick(n.s));
      items.push({ n, startTick, endTick: Math.max(startTick + 1, clock.toTick(n.e)), origStart: startTick });
    }

    // 13. 리듬 정리: 16분음표 격자에 가까운 시작 · 끝은 격자로 붙인다(수준별 허용 폭). 사람이 악보로 옮길 때처럼 박에 맞춘다.
    //     다른 음 높이의 음과 원래는 따로였는데 같은 칸으로 겹치게 되면(빠른 32분 · 64분 진행) 그 음은 붙이지 않는다.
    {
      const cell = Math.max(1, Math.round(ppq / 4));
      const tol = cfg.gridTol * cell;
      const simulTicks = Math.max(1, Math.round(cfg.simul / 0.5 * ppq / 2));   // 대략값: 120BPM 기준
      const lines = groupBy(items.filter(it => !it.n.drum), it => it.n.line);
      for (const list of lines.values()) {
        list.sort((a, b) => a.startTick - b.startTick || a.n.p - b.n.p);
        // 16분음표보다 촘촘한 빠른 진행(트릴 · 32분 런 등)에 든 음은 격자에 붙이면 순서가 꼬이거나 짓눌리므로 그대로 둔다.
        const onsets = [...new Set(list.map(it => it.startTick))].sort((a, b) => a - b);
        for (const it of list) {
          let lo = 0, hi = onsets.length;
          while (lo < hi) { const mid = (lo + hi) >> 1; if (onsets[mid] < it.startTick) lo = mid + 1; else hi = mid; }
          let prev = null, next = null;
          for (let k = lo - 1; k >= 0; k--) if (it.startTick - onsets[k] > simulTicks) { prev = onsets[k]; break; }
          for (let k = lo; k < onsets.length; k++) if (onsets[k] - it.startTick > simulTicks) { next = onsets[k]; break; }
          const gapPrev = prev == null ? Infinity : it.startTick - prev;
          const gapNext = next == null ? Infinity : next - it.startTick;
          it.fast = Math.min(gapPrev, gapNext) < cell * 0.85;
        }
        const occupied = new Map();   // 격자 칸 → 그 칸에 붙은 음들의 원래 시작
        for (const it of list) {
          const g = Math.round(it.startTick / cell) * cell;
          if (g === it.startTick || it.fast) { record(occupied, it.startTick, it); continue; }
          if (Math.abs(g - it.startTick) > tol) continue;
          const clash = (occupied.get(g) || []).some(o => o.n.p !== it.n.p && Math.abs(o.origStart - it.origStart) > simulTicks);
          if (clash) continue;
          const len = it.endTick - it.startTick;
          it.startTick = g;
          if (it.endTick <= g) it.endTick = g + Math.max(1, len);
          record(occupied, g, it);
          report.grid++;
        }
        for (const it of list) {
          const len = it.endTick - it.startTick;
          if (len < cell * 0.5 || it.fast) continue;   // 아주 짧은 음 · 빠른 진행의 음은 길이를 건드리지 않는다
          const g = Math.round(it.endTick / cell) * cell;
          if (g !== it.endTick && Math.abs(g - it.endTick) <= tol && g > it.startTick) { it.endTick = g; report.gridEnd++; }
        }
        // 격자에 붙이며 생긴 같은 음 겹침은 다음 시작에서 자른다.
        const byPitch = groupBy(list, it => it.n.p);
        for (const same of byPitch.values()) {
          same.sort((a, b) => a.startTick - b.startTick);
          for (let k = 0; k + 1 < same.length; k++) {
            if (same[k + 1].startTick <= same[k].startTick) { same[k + 1].dup = true; continue; }
            if (same[k].endTick > same[k + 1].startTick) same[k].endTick = same[k + 1].startTick;
          }
        }
      }
    }

    const out = [];
    for (const it of items) {
      if (it.dup) { report.duplicate++; continue; }
      const { n } = it;
      const startTick = it.startTick, endTick = Math.max(startTick + 1, it.endTick);
      const velocity = Math.max(1, Math.min(127, Math.round(n.v)));
      const srcVelocity = Math.max(1, Number(n.src.velocity) || velocity);
      const note = { ...n.src, startTick, endTick, durationTick: endTick - startTick, midi: n.p, pitch: n.p, velocity };
      if (Number.isFinite(Number(n.src.effectiveVelocity)) && velocity !== srcVelocity) {
        note.effectiveVelocity = Math.max(1, Math.min(127, Math.round(Number(n.src.effectiveVelocity) * velocity / srcVelocity)));
      }
      out.push(note);
    }
    out.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);

    // 14. 템포 흔들림 정리: 전사의 템포 추정은 몇 박마다 ±5% 안팎으로 흔들려 MML에 T 명령이 계속 생긴다.
    //     박(틱) 위치는 그대로 두고, 국소 템포가 구간 평균에서 문턱 이상 벗어나기 전까지를 한 템포로 묶는다.
    //     구간 평균은 그 구간의 실제 길이(초)로 정하므로 구간 경계에서는 원래 시각과 맞는다. 구간은 4박 단위로 자른다.
    const smoothedTempos = smoothTempoEvents(tempoEvents, ppq, clock, out, cfg, report);

    report.after = out.length;
    lastReport = report;
    return { notes: out, report, tempoEvents: smoothedTempos };
  }

  function record(map, key, item) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }

  function smoothTempoEvents(source, ppq, clock, notes, cfg, report) {
    const list = (source || []).filter(t => Number(t.mpqn) > 0 || Number(t.bpm) > 0);
    if (!cfg.tempoTol || list.length < 2) return source;
    const lastTick = notes.reduce((m, n) => Math.max(m, n.endTick), 0);
    const beats = Math.ceil(lastTick / ppq) + 1;
    if (beats < 8) return source;
    const timeAt = k => clock.toSec(k * ppq);
    const blocks = [];
    let start = 0;
    for (let k = start + 4; k <= beats; k++) {
      const blockBpm = 60 * (k - start) / Math.max(1e-6, timeAt(k) - timeAt(start));
      const localBpm = 60 * 4 / Math.max(1e-6, timeAt(k) - timeAt(k - 4));
      // 한 템포로 묶었을 때 구간 안의 박이 원래 시각에서 밀리는 최대 거리(누적 오차)도 문턱 안이어야 한다.
      let drift = 0;
      const spb = 60 / blockBpm, t0 = timeAt(start);
      for (let j = start + 1; j < k; j++) drift = Math.max(drift, Math.abs(timeAt(j) - t0 - (j - start) * spb));
      const broken = Math.abs(localBpm / blockBpm - 1) > cfg.tempoTol || drift > cfg.tempoDrift;
      if (broken && k - 4 - start >= cfg.tempoMinBeats) {
        const cut = start + Math.floor((k - 4 - start) / 4) * 4;
        blocks.push([start, cut]);
        start = cut;
        k = start + 3;
      }
    }
    blocks.push([start, beats]);
    const firstTempo = list.slice().sort((a, b) => a.tick - b.tick)[0];
    const events = [];
    for (const [a, b] of blocks) {
      const bpm = Math.max(20, Math.min(400, Math.round(60 * (b - a) / Math.max(1e-6, timeAt(b) - timeAt(a)))));
      if (events.length && events[events.length - 1].bpm === bpm) continue;
      events.push({ ...firstTempo, tick: a * ppq, bpm, mpqn: Math.round(60000000 / bpm) });
    }
    report.tempoBefore = list.length;
    report.tempoAfter = events.length;
    return events;
  }

  function groupBy(list, keyOf) {
    const map = new Map();
    for (const item of list) {
      const key = keyOf(item);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    return map;
  }

  let lastReport = null;

  // 파싱한 MIDI 문서에 적용(수준이 0이면 그대로). midi = 공용 MIDI 파서 결과({ ppq, notes, tempoEvents, ... }).
  function applyToMidi(midi, level = getLevel()) {
    if (!midi || !level || !Array.isArray(midi.notes) || midi.smpteDivision) return midi;
    const { notes, tempoEvents } = cleanupMidiNotes(midi.notes, { ppq: midi.ppq || 480, tempoEvents: midi.tempoEvents || [], level });
    return { ...midi, notes, tempoEvents: tempoEvents || midi.tempoEvents };
  }

  root.MabiTranscriptionCleanup = Object.freeze({
    version: "0.1.0",
    getLevel,
    cleanupMidiNotes,
    applyToMidi,
    getLastReport: () => lastReport,
  });
})(typeof window !== "undefined" ? window : globalThis);
