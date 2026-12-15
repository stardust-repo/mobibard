/* MobiTheater 페달 계획
 * 건반이 눌린 시간(keyEnd)과 소리가 나는 시간(end)을 나누고, 그 사이를 채우는 페달 조작을 정한다.
 *   빛 효과 = 소리가 나는 동안(start ~ end), 건반 눌림 = 손가락이 누르고 있는 동안(start ~ keyEnd).
 *   건반을 뗀 뒤에도 소리가 나는 것은 페달(또는 연주의 표현적 허용) 때문이다.
 *
 * 1) 파일에 페달이 있으면(MIDI CC64 · 66 · 67) 그대로 쓴다: keyEnd = 건반을 뗀 시각, end = 페달까지 울린 끝.
 * 2) 페달 지시가 없는 악보(MML 등)는 전통적인 페달 규칙으로 정한다.
 *    - 화음이 바뀔 때 페달을 바꾼다(레가토 · 싱코페이션 페달): 새 화음을 치는 순간 떼고, 친 직후(약 0.08초) 다시 밟는다.
 *    - 베이스(가장 낮은 음)가 바뀌면 화음이 바뀐 것으로 본다. 세 음 이상 새로 친 화음이 앞 화음과 거의 겹치지 않아도 바뀐 것으로 본다.
 *    - 쉼표(모든 소리가 멈춘 곳)에서는 뗀다.
 *    - 스타카토처럼 끊어 치는 부분(소리가 다음 음 전에 끝나는 음이 대부분)에서는 밟지 않는다.
 *    - 소리가 겹쳐 이어지는(레가토) 부분에서만 밟는다. 손가락만으로 잇는 부분까지 억지로 밟지 않는다.
 *    - 페달이 밟힌 동안 손은 다음 음으로 옮겨 가고(같은 손 범위의 다음 음에서 건반을 뗀다) 소리는 페달이 잇는다.
 *      다음 화음까지 울려야 하는 음(페달을 바꾸는 순간을 넘는 음)은 손가락이 끝까지 누른다.
 */
(() => {
  "use strict";

  const CLUSTER = 0.03;     // 이 안에 시작하는 음은 한 번에 친 것으로 본다
  const CATCH = 0.08;       // 새 화음을 친 뒤 페달을 다시 밟기까지(싱코페이션 페달)
  const HAND = 12;          // 같은 손으로 보는 음 거리(반음)
  const MIN_HOLD = 0.06;    // 건반을 최소한 누르고 있는 시간
  const MAX_RING = 4.0;     // 페달로 늘어난 피아노 소리가 울리는 최대 길이(초, 자연 감쇠)

  // 겹치는 구간을 합친다.
  function mergeIntervals(list, gap = 0.001) {
    const sorted = list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
    const out = [];
    for (const [a, b] of sorted) {
      const last = out[out.length - 1];
      if (last && a <= last[1] + gap) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
    return out;
  }

  // notes: [{ midi, start, end, keyEnd?, drum? }] (end = 소리 끝). 페달 지시가 없을 때의 페달과 건반 떼는 시각을 정한다.
  // opts.extend: 악보처럼 음 길이가 딱 끊긴 곡에도 분산화음 · 화음 반주에서 페달을 밟고, 밟은 동안 친 음의 소리를
  //   페달을 뗄 때까지 늘린다(end를 바꾸고, 원래 끝은 keyEnd = 건반을 뗀 시각으로 남긴다).
  function inferPedal(notes, opts = {}) {
    const extend = opts.extend === true;
    const list = notes.filter(n => !n.drum && n.end > n.start).sort((a, b) => a.start - b.start || a.midi - b.midi);
    if (!list.length) return [];
    // 한 번에 친 음 묶음
    const clusters = [];
    for (const n of list) {
      const last = clusters[clusters.length - 1];
      if (last && n.start - last.t <= CLUSTER) last.notes.push(n);
      else clusters.push({ t: n.start, notes: [n] });
    }
    // 소리가 모두 멈춘 곳(쉼표)
    const sound = mergeIntervals(list.map(n => [n.start, n.end]));
    const silenceAfter = t => {
      let lo = 0, hi = sound.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (sound[mid][1] <= t) lo = mid + 1; else hi = mid; }
      const iv = sound[lo];
      return iv && t >= iv[0] - 1e-6 ? iv[1] : t;
    };
    const firstStartAfter = t => {
      let lo = 0, hi = list.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].start <= t) lo = mid + 1; else hi = mid; }
      return lo;
    };
    // 화음 구간 나누기
    const segments = [];
    let seg = null;
    // 지금 울리는 음(앞에서 친 음) 중 가장 낮은 음: 시간순으로 훑으며 울리는 음 목록을 이어 간다.
    let active = [], cursor = 0;
    const lowestSoundingBefore = t => {
      while (cursor < list.length && list[cursor].start < t - 1e-6) active.push(list[cursor++]);
      active = active.filter(n => n.end > t + 0.02);
      let low = Infinity;
      for (const n of active) low = Math.min(low, n.midi);
      return low;
    };
    const lowestStartingAround = (t, back = 0.6, ahead = 0.75) => {
      let low = Infinity;
      for (let k = firstStartAfter(t - back - 1e-6); k < list.length && list[k].start < t + ahead; k++) low = Math.min(low, list[k].midi);
      return low;
    };
    for (const c of clusters) {
      const pcs = new Set(c.notes.map(n => n.midi % 12));
      const low = Math.min(...c.notes.map(n => n.midi));
      const restBefore = !seg || silenceAfter(seg.lastT) <= c.t - 1e-6;
      const below = lowestSoundingBefore(c.t);
      // 베이스가 바뀌었다 = 지금 울리는 음보다 낮고, 앞뒤(0.6초 전 ~ 0.75초 뒤)에 친 음 중에서도 가장 낮거나
      // 지금 화음에 없는 음이다(베이스가 위로 올라가는 경우). 알베르티 · 분산화음의 '도-솔-미-솔'에서 솔 · 미를 새 베이스로 보지 않게.
      const inChord = seg ? seg.bassPcs.has(low % 12) : false;   // 왼손(가운데 도 아래) 음만 본다(선율 음이 섞이지 않게)
      const risingBass = !inChord && low <= lowestStartingAround(c.t, 0, 0.75);   // 위로 올라간 베이스: 이후로는 가장 낮고 앞 화음에 없는 음
      const newBass = low <= below && (low <= lowestStartingAround(c.t) || risingBass) && (low < 60 || c.notes.length >= 2);
      let overlap = 0;
      if (seg) for (const pc of pcs) if (seg.pcs.has(pc)) overlap++;
      const changed = restBefore || (newBass && low % 12 !== seg.bassPc) || (c.notes.length >= 3 && overlap < 2);
      if (changed) {
        seg = { start: c.t, lastT: c.t, bassPc: low % 12, pcs, bassPcs: new Set(c.notes.filter(n => n.midi < 60).map(n => n.midi % 12)), clusters: [c] };
        segments.push(seg);
      } else {
        seg.lastT = c.t;
        for (const pc of pcs) seg.pcs.add(pc);
        for (const n of c.notes) if (n.midi < 60) seg.bassPcs.add(n.midi % 12);
        if (newBass) seg.bassPc = low % 12;
        seg.clusters.push(c);
      }
    }
    const pedals = [];
    segments.forEach((s, i) => {
      const next = segments[i + 1];
      const segNotes = s.clusters.flatMap(c => c.notes);
      const lastEnd = Math.max(...segNotes.map(n => n.end));
      // 다음 화음에서 바꾸거나, 그 전에 소리가 모두 멈추면 거기서 뗀다.
      const up = next ? Math.min(next.start, silenceAfter(s.lastT)) : silenceAfter(s.lastT);
      // 스타카토: 소리가 다음 묶음 전에 끝나는 음이 대부분이면 밟지 않는다.
      const onsets = s.clusters.map(c => c.t).concat(next ? [next.start] : []);
      let detached = 0, counted = 0, legatoEnd = s.start;
      s.clusters.forEach((c, k) => {
        const ioi = (onsets[k + 1] ?? lastEnd) - c.t;
        for (const n of c.notes) {
          const short = ioi > 0.02 && n.end - n.start < ioi * 0.6;
          if (ioi > 0.02) { counted++; if (short) detached++; }
          if (!short) legatoEnd = Math.max(legatoEnd, n.end);
        }
      });
      if (counted && detached / counted >= 0.7) return;
      // 끊어 치는 음이 이어지면 거기서는 페달을 뗀다: 이어지는 소리가 끝나는 곳까지만 밟는다.
      const upAt = Math.min(up, legatoEnd);
      // 빠른 음계(맨 위 선율이 반음 · 온음씩 빠르게 4번 넘게 이어짐)는 페달을 밟으면 뭉개지므로 반주 페달을 쓰지 않는다.
      let run = 0, scalar = false;
      for (let k = 1; k < s.clusters.length; k++) {
        const a = Math.max(...s.clusters[k - 1].notes.map(n => n.midi)), b = Math.max(...s.clusters[k].notes.map(n => n.midi));
        const step = Math.abs(b - a), ioi = s.clusters[k].t - s.clusters[k - 1].t;
        run = step >= 1 && step <= 2 && ioi < 0.3 ? run + 1 : 0;
        if (run >= 4) { scalar = true; break; }
      }
      // 분산화음 · 화음 반주: 한 화음 안에서 세 번 넘게 치고 서로 다른 음이 셋 이상(알베르티 · 아르페지오 · 반복 화음)
      const texture = extend && !scalar && s.clusters.length >= 3 && new Set(segNotes.map(n => n.midi)).size >= 3;
      // 레가토: 앞 음 소리가 같은 손 범위의 다음 음까지 이어지는가
      let legato = false;
      for (const a of segNotes) {
        for (const b of segNotes) {
          if (b.start >= a.start + CATCH && b.start < a.end - 0.05 && b.midi !== a.midi && Math.abs(b.midi - a.midi) <= HAND) { legato = true; break; }
        }
        if (legato) break;
      }
      if (!legato && !texture) return;
      const firstIoi = s.clusters.length > 1 ? s.clusters[1].t - s.start : (up - s.start);
      const down = s.start + Math.min(CATCH, Math.max(0.02, firstIoi * 0.4));
      if (upAt - down < 0.05) return;
      pedals.push([down, upAt]);
      // 밟은 동안 친 음은 페달을 뗄 때까지 울린다(같은 건반을 다시 치면 거기서 끝, 길어야 MAX_RING초).
      if (extend) {
        for (const a of segNotes) {
          if (a.start >= upAt || a.end >= upAt) continue;
          let ring = Math.min(upAt, a.start + MAX_RING);
          for (let k = firstStartAfter(a.start + 1e-6); k < list.length; k++) {
            const b = list[k];
            if (b.start >= ring) break;
            if (b.midi === a.midi) { ring = b.start; break; }
          }
          if (ring > a.end + 0.01) { if (a.keyEnd == null) a.keyEnd = a.end; a.end = ring; }
        }
      }
      // 페달이 밟힌 동안 손은 다음 음으로 옮겨 간다: 같은 손 범위의 다음 음을 칠 때 건반을 뗀다.
      for (const a of segNotes) {
        if (a.keyEnd != null) continue;
        if (a.end > upAt + 0.01) continue;         // 페달을 바꾸는 순간을 넘어 울리는 음은 손가락이 누른다
        let release = a.end;
        for (let k = firstStartAfter(a.start + MIN_HOLD); k < list.length; k++) {
          const b = list[k];
          if (b.start >= a.end) break;
          if (b.midi !== a.midi && Math.abs(b.midi - a.midi) <= HAND) { release = b.start - 0.01; break; }
        }
        // 페달이 소리를 잡은 뒤에만 뗀다.
        release = Math.max(release, down + 0.03, a.start + MIN_HOLD);
        if (release < a.end - 0.02) a.keyEnd = release;
      }
    });
    return mergeIntervals(pedals, 0.0);
  }

  // filePedals: { sustain, sostenuto, soft } (초 단위 [시작, 끝] 목록) — 있으면 그대로 쓴다.
  // filePedals.inferred: 곡을 불러올 때 이미 규칙으로 정해 소리까지 늘린 페달(theater.js)
  function plan(notes, filePedals = null) {
    const fromFile = Boolean(filePedals && Array.isArray(filePedals.sustain));
    const sustain = fromFile ? mergeIntervals(filePedals.sustain) : inferPedal(notes);
    for (const n of notes) if (!(n.keyEnd > n.start) || n.keyEnd > n.end) n.keyEnd = n.end;
    return {
      source: fromFile ? (filePedals.inferred ? "inferred" : "file") : "inferred",
      sustain,
      sostenuto: fromFile ? mergeIntervals(filePedals.sostenuto || []) : [],
      soft: fromFile ? mergeIntervals(filePedals.soft || []) : [],
    };
  }

  // 시각 t에 페달이 얼마나 밟혔는지(0~1, 밟고 떼는 데 약 0.05초)
  function depthAt(intervals, t, ramp = 0.05) {
    let best = 0;
    for (const [a, b] of intervals || []) {
      if (t < a - ramp) break;
      if (t > b + ramp) continue;
      const on = Math.min(1, Math.max(0, (t - a) / ramp + 1)), off = Math.min(1, Math.max(0, (b - t) / ramp));
      best = Math.max(best, Math.min(on, off));
    }
    return best;
  }

  window.MobiTheaterPedal = Object.freeze({ plan, inferPedal, depthAt, mergeIntervals });
})();
