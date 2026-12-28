// Tempo map from the transcribed notes, ported 1:1 from w2m/tempo.py (checked against it with node on
// synthetic and real songs). See the Python file for the method; comments here only mark JS specifics.
import { DRUM, roundHalfEven } from './dsp.mjs';

const TFPS = 100;
export const DEFAULT_TEMPO = {
  mode: 'auto', min: 32, max: 255, prefer: 120.0, changes: true, change_penalty: 8.0,
  min_segment_beats: 16, align_bars: true, integer_bpm: true, follow_beats: true,
  integer_block_beats: 8, integer_tolerance: 0.015,
  quantize: true, quantize_max_ms: 40, quantize_min_fit: 0.7,   // v2.1.2, see quantizeNotes
  grid_lines: true, grid_min_seconds: 6.0, grid_min_fit: 0.55, grid_margin: 0.08,   // v2.1.3, see gridLinesMap
};
const KICK = [35, 36], SNARE = [37, 38, 39, 40], HATS = [42, 44, 46];

// ---------- numpy-like helpers ----------
const pyRound = (x, d) => Number(x.toFixed(d));                 // Python round(x, d) on the exact binary value
const pmod = (a, b) => ((a % b) + b) % b;                         // Python % (non-negative for b > 0)
const argmax = a => { let j = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[j]) j = i; return j; };
const amax = a => { let m = -Infinity; for (const v of a) if (v > m) m = v; return m; };
const amin = a => { let m = Infinity; for (const v of a) if (v < m) m = v; return m; };
const mean = a => { let s = 0; for (const v of a) s += v; return s / a.length; };
const std = a => { const m = mean(a); let s = 0; for (const v of a) s += (v - m) ** 2; return Math.sqrt(s / a.length); };
function median(a) {
  const s = Float64Array.from(a).sort(), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : 0.5 * (s[n / 2 - 1] + s[n / 2]);
}
function searchsorted(arr, v, right = false) {                    // first index i with arr[i] >= v (> v if right)
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (right ? arr[m] <= v : arr[m] < v) lo = m + 1; else hi = m; }
  return lo;
}
function interp(x, xp, fp) {                                      // np.interp for one x (xp increasing)
  const n = xp.length;
  if (x <= xp[0]) return fp[0];
  if (x >= xp[n - 1]) return fp[n - 1];
  const j = searchsorted(xp, x, true) - 1;
  const t = (x - xp[j]) / (xp[j + 1] - xp[j]);
  return fp[j] + t * (fp[j + 1] - fp[j]);
}
function gaussSmooth(x, sigma = 1.5) {
  const r = Math.ceil(3 * sigma), k = [];
  let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-0.5 * (i / sigma) ** 2); k.push(v); s += v; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const n = x.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let d = -r; d <= r; d++) { const j = i + d; if (j >= 0 && j < n) acc += x[j] * k[d + r]; }
    out[i] = acc;
  }
  return out;
}
function polyfit1(x, y, w) {                                      // weighted least squares y = a + P x, weights w
  let sw = 0, sx = 0, sy = 0;
  for (let i = 0; i < x.length; i++) { sw += w[i]; sx += w[i] * x[i]; sy += w[i] * y[i]; }
  const mx = sx / sw, my = sy / sw;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < x.length; i++) { const dx = x[i] - mx; sxx += w[i] * dx * dx; sxy += w[i] * dx * (y[i] - my); }
  const P = sxy / sxx;
  return [P, my - P * mx];
}
const range = (a, b) => { const r = []; for (let i = a; i < b; i++) r.push(i); return r; };

// ---------- pieces (same names as Python) ----------
export function onsetEnvelopes(notes, n) {
  const env = new Float64Array(n), low = new Float64Array(n), back = new Float64Array(n);
  for (const nt of notes) {
    let p = nt[0]; const prog = nt[1], on = nt[2], conf = nt[4] ?? 1;
    const f = roundHalfEven(on * TFPS);
    if (f < 0 || f >= n) continue;
    const c = Math.min(Math.max(conf, 0.3), 1.0);
    let w, lw;
    if (Math.trunc(prog) === DRUM) {
      p = Math.trunc(p);
      w = KICK.includes(p) || SNARE.includes(p) ? 2.0 : (HATS.includes(p) ? 0.7 : 1.0);
      lw = KICK.includes(p) ? 2.0 : 0.0;
      if (SNARE.includes(p)) back[f] += c;
    } else {
      w = 1.0;
      const pr = Math.trunc(prog);
      lw = pr >= 32 && pr < 40 ? 1.0 : (p < 48 ? 0.5 : 0.0);
    }
    env[f] += w * c; low[f] += lw * c;
  }
  const l1 = a => a.map(v => Math.log1p(v));
  return [gaussSmooth(l1(env)), gaussSmooth(l1(low)), gaussSmooth(l1(back))];
}

export function tempoGrid(lo, hi, step = 0.01) {
  const n = Math.floor(Math.log(hi / lo) / Math.log1p(step)) + 1;
  return Float64Array.from({ length: n }, (_, k) => lo * (1.0 + step) ** k);
}

function acf(x, maxLag) {                                         // direct form == Python's zero-padded FFT
  const L = x.length, r = new Float64Array(L);
  const top = Math.min(L - 1, maxLag);
  for (let k = 0; k <= top; k++) { let s = 0; for (let i = 0; i + k < L; i++) s += x[i] * x[i + k]; r[k] = s; }
  if (!(r[0] > 1e-12)) return new Float64Array(L);
  const r0 = r[0];
  for (let k = 0; k <= top; k++) r[k] /= r0;
  return r;
}

function localScores(env, bpms, prefer, win = 1200, hop = 300) {
  const n = env.length, starts = [];
  for (let s = 0; s <= Math.max(1, n - win); s += hop) starts.push(s);
  if (starts[starts.length - 1] + win < n) starts.push(n - win);
  const K = bpms.length, lags = bpms.map(b => 60.0 * TFPS / b);
  const prior = bpms.map(b => Math.exp(-0.5 * (Math.log2(b / prefer) / 0.9) ** 2));
  const maxLag = Math.ceil(4 * amax(lags)) + 2;
  const out = starts.map(() => new Float64Array(K));
  starts.forEach((s, i) => {
    const seg = env.subarray(s, s + win), m = mean(seg);
    const x = seg.map(v => v - m);
    if (x.length < 2 || std(x) < 1e-6) return;
    const r = acf(x, maxLag), L = r.length, idx = Float64Array.from({ length: L }, (_, k) => k);
    const sc = new Float64Array(K);
    for (const mm of [1, 2, 3, 4]) {
      for (let k = 0; k < K; k++) { const q = mm * lags[k]; if (q < L - 1) sc[k] += interp(q, idx, r) / mm; }
    }
    for (let k = 0; k < K; k++) sc[k] = Math.max(sc[k], 0.0) * prior[k] + 1e-3;
    const mx = amax(sc);
    for (let k = 0; k < K; k++) out[i][k] = Math.log(sc[k] / mx);
  });
  const centres = starts.map(s => Math.min(s + Math.floor(win / 2), n - 1));
  return [out, centres];
}

function viterbi(scores, bpms, changes = true, penalty = 8.0) {
  const W = scores.length, K = bpms.length;
  if (!changes || W === 1) {
    const tot = new Float64Array(K);
    for (const row of scores) for (let k = 0; k < K; k++) tot[k] += row[k];
    return new Array(W).fill(argmax(tot));
  }
  const lb = bpms.map(b => Math.log2(b)), cost = [];
  for (let a = 0; a < K; a++) {
    const row = new Float64Array(K);
    for (let b = 0; b < K; b++) row[b] = a === b ? 0 : (Math.abs(a - b) <= 1 ? 0.5 : penalty + 4.0 * Math.abs(lb[a] - lb[b]));
    cost.push(row);
  }
  let acc = Float64Array.from(scores[0]);
  const back = [new Int32Array(K)];
  for (let w = 1; w < W; w++) {
    const bk = new Int32Array(K), nacc = new Float64Array(K);
    for (let to = 0; to < K; to++) {
      let best = -Infinity, j = 0;
      for (let fr = 0; fr < K; fr++) { const v = acc[fr] - cost[fr][to]; if (v > best) { best = v; j = fr; } }
      bk[to] = j; nacc[to] = best + scores[w][to];
    }
    back.push(bk); acc = nacc;
  }
  const path = new Array(W);
  path[W - 1] = argmax(acc);
  for (let w = W - 1; w > 0; w--) path[w - 1] = back[w][path[w]];
  return path;
}

function trackBeats(env, period, tightness = 100.0) {
  const n = env.length, sd = std(env) + 1e-9;
  const e = env.map(v => v / sd), score = Float64Array.from(e), back = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    const P = period[t], lo = Math.max(1, roundHalfEven(0.5 * P)), hi = roundHalfEven(2.0 * P);
    if (t - lo < 0) continue;
    let best = -Infinity, bp = -1;
    for (let tau = lo; tau <= Math.min(hi, t); tau++) {
      const v = score[t - tau] - tightness * Math.log(tau / P) ** 2;
      if (v > best) { best = v; bp = t - tau; }
    }
    if (best > 0) { score[t] = e[t] + best; back[t] = bp; }
  }
  const tail = Math.max(1, roundHalfEven(period[n - 1]));
  let t = n - tail + argmax(score.subarray(n - tail));
  const beats = [];
  while (t >= 0) { beats.push(t); t = back[t]; }
  return beats.reverse();
}

function fit(times, ks, w) {                                      // -> [a, P]
  if (times.length < 2) return [times.length ? times[0] : 0.0, 0.5];
  const [P, a] = polyfit1(ks, times, w);
  return [a, P];
}
const sl = (arr, a, b) => arr.slice(a, b + 1);                    // inclusive slice

function segments(beatT, beatBpm, changes, minBeats) {
  const n = beatT.length;
  if (!changes || n < 2 * minBeats) return [[0, n - 1]];
  const groups = [[0, 0, beatBpm[0]]];
  for (let k = 1; k < n; k++) {
    const g = groups[groups.length - 1];
    if (Math.abs(Math.log(beatBpm[k] / g[2])) < 0.02) g[1] = k; else groups.push([k, k, beatBpm[k]]);
  }
  let changed = true;
  while (changed && groups.length > 1) {
    changed = false;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g[1] - g[0] + 1 < minBeats) {
        const j = i > 0 && (i === groups.length - 1 ||
          Math.abs(Math.log(groups[i - 1][2] / g[2])) <= Math.abs(Math.log(groups[i + 1][2] / g[2]))) ? i - 1 : i + 1;
        const lo = Math.min(i, j), hi = Math.max(i, j);
        groups[lo] = [groups[lo][0], groups[hi][1],
          (groups[lo][1] - groups[lo][0]) >= (groups[hi][1] - groups[hi][0]) ? groups[lo][2] : groups[hi][2]];
        groups.splice(hi, 1);
        changed = true;
        break;
      }
    }
  }
  return groups.map(g => [g[0], g[1]]);
}

const peakAt = (x, frames, r = 2) => frames.map(f => {
  let m = -Infinity;
  for (let i = Math.max(0, f - r); i < Math.min(x.length, f + r + 1); i++) if (x[i] > m) m = x[i];
  return m;
});

function metre(beatF, low, env, notes) {
  if (beatF.length < 12) return [4, 0];
  let acc = beatF.map(f => {
    const a = Math.max(0, f - 2), b = Math.min(low.length, f + 3);
    let ml = -Infinity, me = -Infinity;
    for (let i = a; i < b; i++) { if (low[i] > ml) ml = low[i]; if (env[i] > me) me = env[i]; }
    return ml + 0.5 * me;
  });
  const nd = notes.filter(nt => nt[1] !== DRUM);
  if (nd.length) {
    const df = []; for (let i = 1; i < beatF.length; i++) df.push(beatF[i] - beatF[i - 1]);
    const P = median(df) / TFPS, bt = beatF.map(f => f / TFPS), hold = new Float64Array(beatF.length);
    for (const nt of nd) {
      const j = Math.min(Math.max(searchsorted(bt, nt[2] - 0.5 * P), 0), beatF.length - 1);
      if (Math.abs(beatF[j] / TFPS - nt[2]) <= 0.06) hold[j] += Math.min(Math.max((nt[3] - nt[2]) / P, 0.0), 4.0);
    }
    if (amax(hold) > 0) {
      const lh = hold.map(v => Math.log1p(v)), lm = amax(lh), am = amax(acc);
      acc = acc.map((v, i) => v + 0.7 * lh[i] / lm * am);
    }
  }
  const best = {};
  for (const nb of [4, 3]) {
    const A = range(0, nb).map(ph => { const s = []; for (let i = ph; i < acc.length; i += nb) s.push(acc[i]); return mean(s); });
    best[nb] = [amax(A) / (mean(A) + 1e-9), argmax(A)];
  }
  const nb = best[3][0] > best[4][0] * 1.08 ? 3 : 4;
  return [nb, best[nb][1]];
}

const DENSITY_TARGET = 2.0, DENSITY_SIGMA = 0.6, PRIOR_SIGMA = 0.9;
const octaveScore = (bpm, perBeat, prefer) =>
  -0.5 * (Math.log2(bpm / prefer) / PRIOR_SIGMA) ** 2 - 0.5 * (Math.log2(Math.max(perBeat, 1e-3) / DENSITY_TARGET) / DENSITY_SIGMA) ** 2;
function startsPerBeat(starts, beatT) {
  if (beatT.length < 2) return 0.0;
  const a = beatT[0], b = beatT[beatT.length - 1];
  return (searchsorted(starts, b, true) - searchsorted(starts, a)) / (beatT.length - 1);
}
const preferDouble = (bpm, perBeat, prefer, margin = 0.3) =>
  octaveScore(2 * bpm, perBeat / 2, prefer) > octaveScore(bpm, perBeat, prefer) + margin;

function needsDouble(beatF, snare, nSnare) {
  if (nSnare < 24 || beatF.length < 16) return false;
  const on = peakAt(snare, beatF);
  const mids = []; for (let i = 0; i < beatF.length - 1; i++) mids.push(Math.floor((beatF[i] + beatF[i + 1]) / 2));
  const mid = peakAt(snare, mids), thr = 0.3 * amax(snare);
  const hitOn = on.filter(v => v > thr).length, hitMid = mid.filter(v => v > thr).length;
  return hitMid >= 2 * Math.max(hitOn, 1) && hitMid >= 0.25 * mid.length;
}

function sse(ks, bt, w, lo, hi) {
  const x = sl(ks, lo, hi), y = sl(bt, lo, hi), ww = sl(w, lo, hi);
  const [P, a0] = polyfit1(x, y, ww);
  let e = 0; for (let i = 0; i < x.length; i++) e += ww[i] * (y[i] - a0 - P * x[i]) ** 2;
  return e;
}
function refineBounds(segs, beatT, ks, w, reach = 12) {
  segs = segs.map(g => [...g]);
  for (let i = 0; i < segs.length - 1; i++) {
    const a = segs[i][0], b = segs[i + 1][1];
    let best = null, arg = segs[i + 1][0];
    for (let cut = Math.max(a + 4, segs[i + 1][0] - reach); cut <= Math.min(b - 3, segs[i + 1][0] + reach); cut++) {
      const err = sse(ks, beatT, w, a, cut - 1) + sse(ks, beatT, w, cut, b);
      if (best === null || err < best) { best = err; arg = cut; }
    }
    segs[i][1] = arg - 1; segs[i + 1][0] = arg;
  }
  return segs;
}

function locateSwitch(env, [a1, P1], [a2, P2], tLo, tHi) {
  const n = env.length;
  const pk = ts => peakAt(env, ts.map(t => Math.min(Math.max(roundHalfEven(t * TFPS), 0), n - 1)));
  const zone = range(Math.max(0, Math.trunc(tLo * TFPS)), Math.min(n, Math.trunc(tHi * TFPS) + 1));
  const base = zone.length ? mean(peakAt(env, zone)) : 0.0;
  const b1 = range(Math.ceil((tLo - a1) / P1), Math.floor((tHi - a1) / P1) + 1).map(k => a1 + k * P1);
  const b2 = range(Math.ceil((tLo - a2) / P2), Math.floor((tHi - a2) / P2) + 1).map(k => a2 + k * P2);
  if (!b1.length || !b2.length) return 0.5 * (tLo + tHi);
  const e1 = pk(b1).map(v => v - base), e2 = pk(b2).map(v => v - base);
  let best = -Infinity, arg = b1[0], c1 = 0;
  b1.forEach((tj, i) => {
    c1 += e1[i];
    let s2 = 0; b2.forEach((t, k) => { if (t > tj + 0.5 * P2) s2 += e2[k]; });
    const sc = c1 + s2;
    if (sc >= best - 1e-9) { best = Math.max(sc, best); arg = tj; }
  });
  return arg;
}

// ---------- positions ----------
function absPos(t, tm) {
  const segs = tm.segments;
  if (tm.beat_times && tm.beat_times.length) {
    const bt = tm.beat_times, n = bt.length, f = tm.beat_first;
    const Pf = 60.0 / segs[0].bpm, Pl = 60.0 / segs[segs.length - 1].bpm;
    if (t < bt[0]) return f + (t - bt[0]) / Pf;
    if (t > bt[n - 1]) return f + n - 1 + (t - bt[n - 1]) / Pl;
    if (t === bt[n - 1]) return f + n - 1;
    const j = searchsorted(bt, t, true) - 1;
    return f + j + (t - bt[j]) / (bt[j + 1] - bt[j]);
  }
  const starts = segs.map(s => s.time);
  const j = Math.min(Math.max(searchsorted(starts, t, true) - 1, 0), segs.length - 1);
  return segs[j].beat + (t - starts[j]) / (60.0 / segs[j].bpm);
}

export function beatTime(b, tm) {
  const segs = tm.segments, bt = tm.beat_times, n = bt.length, f = tm.beat_first;
  const Pf = 60.0 / segs[0].bpm, Pl = 60.0 / segs[segs.length - 1].bpm;
  if (b < f) return bt[0] + (b - f) * Pf;
  if (b > f + n - 1) return bt[n - 1] + (b - (f + n - 1)) * Pl;
  const j = Math.min(Math.floor(b - f), n - 2), r = b - f - j;
  return n === 1 ? bt[0] : bt[j] + r * (bt[j + 1] - bt[j]);
}

/** seconds (audio time) -> beats from MIDI tick 0 */
export function beatPosition(t, tm) { return absPos(t, tm) - absPos(tm.offset_seconds ?? 0.0, tm); }

/** v2.1.2 (tempo.quantize_notes): note starts move onto the beat grid of the tempo map: the nearer of the 16th grid and
 *  (triplets) the 8th-triplet grid when it is at most maxMove seconds away; the note keeps its length. Nothing moves
 *  when the map does not fit the song (tm.grid_fit < minFit: free or swung timing) or the tempo is fixed.
 *  MobiBard: tick 0 is audio time 0, which need not be on a beat, so the grid is counted from the end of the pickup bar
 *  (tm.pickup_beats); a start is never moved before time 0.
 *  -> { notes (same order), moved (share of notes moved) } */
export function quantizeNotes(notes, tm, maxMove = 0.04, minFit = 0.7, triplets = true) {
  if (!tm || !notes.length || tm.mode === 'fixed' || !tm.beat_times || (tm.grid_fit ?? 0) < minFit) return { notes, moved: 0 };
  const up = Number(tm.pickup_beats) || 0, base = absPos(tm.offset_seconds ?? 0.0, tm) + up;
  let n = 0;
  const out = notes.map(nt => {
    const on = nt[2], b = beatPosition(on, tm) - up;
    let best = roundHalfEven(b * 4.0) / 4.0;
    if (triplets) { const c = roundHalfEven(b * 3.0) / 3.0; if (Math.abs(c - b) < Math.abs(best - b) - 1e-9) best = c; }
    const t = beatTime(best + base, tm);
    if (t < 0 || !(Math.abs(t - on) <= maxMove)) return nt.slice();
    n++;
    const q = nt.slice();
    q[3] = Math.fround(Math.max(nt[3] + (t - on), t + 0.03)); q[2] = Math.fround(t);
    return q;
  });
  return { notes: out, moved: n / notes.length };
}

// up: beats from tick 0 to the first bar line (pickup), so that the grid lies on the beats
export function gridFit(notes, tm, tol = 0.035, rel = 0.15, up = Number(tm.pickup_beats) || 0) {
  if (!notes.length) return 0.0;
  let ok = 0;
  for (const nt of notes) {
    const on = nt[2], q = (beatPosition(on, tm) - up) * 4.0;
    const d = Math.max(beatPosition(on + 0.01, tm) - beatPosition(on - 0.01, tm), 1e-6);
    const sixteenth = 0.02 / d / 4.0, off = Math.abs(q - roundHalfEven(q));
    if (off * sixteenth <= tol && off <= rel) ok++;
  }
  return ok / notes.length;
}

export function fixedTempo(bpm = 120.0, reason = null) {
  const tm = { mode: 'fixed', segments: [{ beat: 0, time: 0.0, bpm, bpm_written: bpm }], time_signature: [4, 4],
    offset_seconds: 0.0, bar_aligned: false, bpm, constant: true };
  if (reason) tm.note = reason;
  return tm;
}

// 박 시각(bt, 곡에서 잡은 실제 박)을 정수 BPM 구간들로 근사한다. 정수 템포 하나로는 121.3처럼 소수점이 있는 템포를
// 표현하지 못해 곡이 진행될수록 재생 시각이 밀리므로, L박 단위로 바로 아래/위 정수 템포를 골라 누적 오차를 tol(초) 안으로 묶는다.
// 현재 템포로 오차가 tol 안이면 그대로 둔다(템포 변경이 늘어나지 않게). 반환: { bt: 정수 템포로 만든 박 시각, segs: [{ka, bpm}] }
// cuts: 템포가 바뀌는 박 번호(v2.1.3 격자 방식). 묶음이 두 템포에 걸쳐 섞이지 않게 여기서 끊는다.
function integerTempoPath(bt, lo, hi, L, tol, cuts = []) {
  const N = bt.length;
  if (N < 2) return null;
  L = Math.max(2, L | 0);
  const M = new Float64Array(N); M[0] = bt[0];
  const segs = []; let cur = null;
  for (let s = 0, e; s < N - 1; s = e) {
    e = Math.min(s + L, N - 1);
    for (const k of cuts) if (k > s && k < e) e = k;
    const n = e - s, span = bt[e] - bt[s];
    if (!(span > 0)) return null;
    const bhat = 60.0 * n / span;
    const cl = v => Math.min(Math.max(v, Math.ceil(lo)), Math.floor(hi));
    const cands = [...new Set([cl(Math.floor(bhat)), cl(Math.ceil(bhat))])];
    const err = bpm => Math.abs(M[s] + n * 60.0 / bpm - bt[e]);
    let pick = null;
    if (cur != null && err(cur) <= tol) pick = cur;
    else { pick = cands[0]; for (const b of cands) if (err(b) < err(pick)) pick = b; }
    for (let j = 1; j <= n; j++) M[s + j] = M[s] + j * 60.0 / pick;
    if (!segs.length || segs[segs.length - 1].bpm !== pick) segs.push({ ka: s, bpm: pick });
    cur = pick;
  }
  return { bt: M, segs };
}

// ---------- main ----------
function fromPath(winBpm, ctx, allowDouble) {
  const { notes, n, env, low, snenv, nearest, c, hi } = ctx;
  const period = Float64Array.from(nearest, i => 60.0 * TFPS / winBpm[i]);
  let beatF = trackBeats(env, period);
  if (beatF.length < 8) return null;
  let mult = 1.0;
  const bpmNow = median(beatF.map(f => winBpm[nearest[f]]));
  if (allowDouble && amax(winBpm) * 2 <= hi && (needsDouble(beatF, snenv, ctx.nSnare) ||
      preferDouble(bpmNow, startsPerBeat(ctx.starts, beatF.map(f => f / TFPS)), Number(c.prefer)))) {
    mult = 2.0;
    beatF = trackBeats(env, period.map(p => p / 2));
  }
  let beatT = beatF.map(f => f / TFPS);
  const beatBpm = beatF.map(f => winBpm[nearest[f]] * mult);
  let segs = segments(beatT, beatBpm, !!c.changes, Math.trunc(c.min_segment_beats));
  let ks = range(0, beatT.length);
  const weights = bf => { const ev = bf.map(f => env[f]), m = amax(ev); return ev.map(v => 0.05 + v / (m + 1e-9)); };
  let bw = weights(beatF);
  if (segs.length > 1) segs = refineBounds(segs, beatT, ks, bw);
  let fits = segs.map(([a, b]) => fit(sl(beatT, a, b), sl(ks, a, b), sl(bw, a, b)));
  if (segs.length > 1) {
    const bp = fits.map(([, P]) => 60.0 / P);
    if (amax(bp) / amin(bp) < 1.02) { segs = [[0, beatT.length - 1]]; fits = [fit(beatT, ks, bw)]; }
  }
  const bounds = [];
  for (let i = 0; i < segs.length - 1; i++) {
    const [a1, b1] = segs[i], [a2, b2] = segs[i + 1];
    const x1 = a1, y1 = Math.max(a1 + 1, b1 - 6), x2 = Math.min(b2 - 1, a2 + 6), y2 = b2;
    const l1 = fit(sl(beatT, x1, y1), sl(ks, x1, y1), sl(bw, x1, y1));
    const l2 = fit(sl(beatT, x2, y2), sl(ks, x2, y2), sl(bw, x2, y2));
    const Pold = l1[1], Pnew = l2[1], tMid = beatT[b1], reach = Math.max(4.0, 10 * Math.max(Pold, Pnew));
    const loT = Math.max(beatT[a1], tMid - reach, bounds.length ? bounds[bounds.length - 1] : -1.0);
    const hiT = Math.min(beatT[b2], tMid + reach);
    bounds.push(locateSwitch(env, l1, l2, loT, hiT) + 0.5 * Pnew);
  }
  const bf = bounds.map(b => b * TFPS), Ps = fits.map(([, P]) => P);
  const period2 = Float64Array.from({ length: n }, (_, t) => Ps[searchsorted(bf, t, true)] * TFPS);
  beatF = trackBeats(env, period2);
  beatT = beatF.map(f => f / TFPS);
  ks = range(0, beatT.length);
  bw = weights(beatF);
  const lab = beatT.map(t => searchsorted(bounds, t, true));
  segs = [];
  for (let j = 0; j < fits.length; j++) {
    const idx = []; lab.forEach((l, i) => { if (l === j) idx.push(i); });
    if (idx.length >= 4) segs.push([idx[0], idx[idx.length - 1]]);
  }
  if (!segs.length) segs = [[0, beatT.length - 1]];
  segs[0] = [0, segs[0][1]];
  segs[segs.length - 1] = [segs[segs.length - 1][0], beatT.length - 1];
  for (let i = 1; i < segs.length; i++) segs[i] = [segs[i - 1][1] + 1, segs[i][1]];
  if (segs.length > 1) segs = refineBounds(segs, beatT, ks, bw);
  fits = segs.map(([a, b]) => fit(sl(beatT, a, b), sl(ks, a, b), sl(bw, a, b)));
  return buildMap(beatF, beatT, segs, fits, ctx);
}

function buildMap(beatF, beatT, segs, fits, ctx) {
  const { notes, env, low, c, hi } = ctx;
  segs = segs.slice();
  const ks = range(0, beatT.length);
  const ev = beatF.map(f => env[f]), evMax = amax(ev), bw = ev.map(v => 0.05 + v / (evMax + 1e-9));
  const [nb, phase] = metre(beatF, low, env, notes);
  const [a0, P0] = fits[0];
  const tFirst = amin(notes.map(nt => nt[2]));
  const kFirst = Math.floor((tFirst + 0.05 - a0) / P0);
  const k0 = c.align_bars ? kFirst - pmod(kFirst - phase, nb) : 0;
  let T0 = c.align_bars ? a0 + k0 * P0 : 0.0;
  for (let i = 1; i < segs.length; i++) {
    const [ka, kb] = segs[i], [a, P] = fits[i];
    if (ka - 1 > segs[i - 1][0] && Math.abs(beatT[ka - 1] - (a + (ka - 1) * P)) < 0.15 * P) {
      segs[i - 1] = [segs[i - 1][0], ka - 2]; segs[i] = [ka - 1, kb];
    }
  }
  const N = beatT.length, pred = new Float64Array(N);
  segs.forEach(([ka, kb], i) => { const [a, P] = fits[i]; for (let k = ka; k <= kb; k++) pred[k] = a + ks[k] * P; });
  let bt = Float64Array.from(pred);
  if (c.follow_beats && N >= 9) {
    const r = beatT.map((t, k) => t - pred[k]);
    const rm = r.map((_, k) => median(r.slice(Math.max(0, k - 2), k + 3)));
    const cand = new Float64Array(N);
    for (let k = 0; k < N; k++) {
      let num = 0, den = 0;
      for (let d = -4; d <= 4; d++) { const j = k + d; if (j >= 0 && j < N) { num += rm[j] * bw[j]; den += bw[j]; } }
      cand[k] = pred[k] + num / Math.max(den, 1e-9);
    }
    let ok = true;
    for (let k = 1; k < N; k++) {
      const Pk = pred[k] - pred[k - 1], d = cand[k] - cand[k - 1];
      if (d < 0.5 * Pk || d > 1.5 * Pk) { ok = false; break; }
    }
    if (ok) bt = cand;
  }
  let segStarts = segs.map(([ka], i) => ({ ka, bpm: 60.0 / fits[i][1] }));
  // 정수 BPM만 쓸 수 있으므로(MML/에디터), 박 위치를 정수 템포로 다시 만든다(integerTempoPath).
  if (c.integer_bpm) {
    const r = integerTempoPath(bt, ctx.lo, hi, Math.trunc(c.integer_block_beats), Number(c.integer_tolerance), ctx.cutSegments ? segs.map(([ka]) => ka) : []);
    if (r) { bt = r.bt; segStarts = r.segs; }
  }
  const outSegs = segStarts.map(({ ka, bpm }) => ({ beat: ka - k0, bpm }));
  const tm = { mode: 'auto', segments: outSegs, time_signature: [nb, 4], bar_aligned: !!c.align_bars, beats: N,
    beat_first: -k0, beat_times: Array.from(bt, x => pyRound(x, 4)) };
  // 마디선 정렬: tick 0은 항상 오디오 0초. 노트 시간은 건드리지 않고,
  // 오디오 시작이 마디 중간이면 첫 마디를 못갖춘마디(pickup)로 표시한다.
  T0 = 0.0;
  tm.offset_seconds = T0;
  const ref = absPos(T0, tm);
  tm.pickup_beats = 0.0;
  if (c.align_bars) {
    const r = pmod(ref, nb);
    // 에디터 최소 단위(64분음표 = 1/16박)에 맞춰 못갖춘마디 길이를 정수 단위로 맞춘다.
    const u = Math.round((nb - r) * 16);
    if (u > 0 && u < nb * 16) tm.pickup_beats = u / 16;
  }
  outSegs.forEach((sg, i) => {
    sg.time = i === 0 ? T0 : beatTime(sg.beat, tm);
    sg.beat = i === 0 ? 0.0 : pyRound(sg.beat - ref, 4);
    const b = Math.min(Math.max(sg.bpm, ctx.lo), hi);
    sg.bpm_written = c.integer_bpm ? Math.min(Math.max(roundHalfEven(b), ctx.lo), hi) : b;
  });
  tm.grid_fit = pyRound(gridFit(notes, tm), 3);
  tm.bpm = outSegs[0].bpm_written;
  tm.constant = outSegs.length === 1;
  return tm;
}

export function estimateTempo(notes, seconds, cfg = {}) {
  const c = { ...DEFAULT_TEMPO, ...cfg };
  const lo = Number(c.min), hi = Number(c.max);
  const clampPrefer = () => Math.min(Math.max(c.prefer, lo), hi);
  const uniq = new Set(notes.map(nt => roundHalfEven(nt[2] * 100)));
  if (uniq.size < 16) return fixedTempo(clampPrefer(), 'too few notes');
  const n = Math.trunc(Math.ceil(Math.max(seconds, amax(notes.map(nt => nt[2])) + 0.5) * TFPS)) + 1;
  const [env, low, snenv] = onsetEnvelopes(notes, n);
  const nSnare = notes.filter(nt => nt[1] === DRUM && SNARE.includes(roundHalfEven(nt[0]))).length;
  const bpms = tempoGrid(lo, hi);
  const [scores, centres] = localScores(env, bpms, Number(c.prefer));
  const path = viterbi(scores, bpms, !!c.changes, Number(c.change_penalty));
  const nearest = new Int32Array(n);
  for (let t = 0; t < n; t++) {
    let j = Math.min(Math.max(searchsorted(centres, t), 0), centres.length - 1);
    const p = Math.min(Math.max(j - 1, 0), centres.length - 1);
    if (Math.abs(centres[p] - t) < Math.abs(centres[j] - t)) j = p;
    nearest[t] = j;
  }
  const starts = Float64Array.from(new Set(notes.filter(nt => !(nt[1] === DRUM && HATS.includes(roundHalfEven(nt[0]))))
    .map(nt => roundHalfEven(nt[2] * 100)))).sort().map(v => v / 100);
  const ctx = { notes, n, env, low, snenv, nSnare, nearest, starts, c, lo, hi };
  const winBpm = Float64Array.from(path, k => bpms[k]);
  let best = fromPath(winBpm, ctx, true);
  if (!best) return fixedTempo(clampPrefer(), 'no beat found');
  if (best.grid_fit < 0.85) {
    const cands = [0.75, 4 / 3, 2 / 3, 1.5].map(r => winBpm.map(b => b * r));
    const K = bpms.length, tot = new Float64Array(K);
    for (const row of scores) for (let k = 0; k < K; k++) tot[k] += row[k];
    const order = range(0, K).sort((a, b) => tot[b] - tot[a] || a - b).slice(0, 40);
    const med = median(winBpm);
    for (const k of order) {
      const b = bpms[k], oc = Math.log2(b / med);
      if (Math.abs(oc - roundHalfEven(oc)) > 0.04 && cands.every(x => Math.abs(Math.log(b / median(x))) > 0.03))
        cands.push(new Float64Array(winBpm.length).fill(b));
      if (cands.length >= 7) break;
    }
    for (const wb of cands) {
      if (amin(wb) < lo || amax(wb) > hi) continue;
      const tm = fromPath(wb, ctx, true);
      if (tm && tm.grid_fit > best.grid_fit + 0.1) best = tm;
    }
  }
  // v2.1.3, see tempo.py. MobiBard: both maps are judged on their real beats. tm.grid_fit is measured from the pickup bar, whose
  // length is rounded to 1/16 beat (up to 1/32 beat off), which would turn down maps that do fit.
  const beatFit = tm => gridFit(notes, tm, undefined, undefined, -absPos(tm.offset_seconds, tm));
  const bestFit = best.grid_fit < 0.85 ? beatFit(best) : 1.0;
  if (bestFit < 0.85 && c.changes && (c.grid_lines ?? true)) {
    const tm = gridLinesMap(ctx, Number(c.grid_min_seconds ?? 6.0));
    const fit = tm ? beatFit(tm) : 0.0;
    if (tm && fit >= Number(c.grid_min_fit ?? 0.55) && fit > bestFit + Number(c.grid_margin ?? 0.08) &&
        octaveShare(best, tm, roundHalfEven(amin(notes.map(nt => nt[2])) * 100) / 100, roundHalfEven(amax(notes.map(nt => nt[2])) * 100) / 100) < 0.85) {
      tm.method = 'grid_lines';
      best = tm;
    }
  }
  return best;
}

/** cfg.mode = 'auto' or a number (fixed tempo, clipped to min..max). */
export function tempoMap(notes, seconds, cfg = {}) {
  const c = { ...DEFAULT_TEMPO, ...cfg };
  if (typeof c.mode === 'string' && c.mode.trim().toLowerCase() === 'auto') return estimateTempo(notes, seconds, c);
  let bpm = Number(c.mode);
  if (!Number.isFinite(bpm)) bpm = 120.0;
  const clipped = Math.min(Math.max(bpm, c.min), c.max);
  return fixedTempo(clipped, clipped === bpm ? null : `${bpm} BPM is outside ${c.min}..${c.max}`);
}

// ---------- v2.1.3: tempo from the note grid (same names as Python) ----------
const GRID_HOP = 2.0, GRID_HALF = 4.0, GRID_STEP = 0.002, GRID_BINS = 40;

function octaveShare(tmA, tmB, t0, t1) {
  const bpmAt = (tm, t) => { let b = tm.segments[0].bpm; for (const sg of tm.segments.slice(1)) if (sg.time <= t) b = sg.bpm; return b; };
  let same = 0, n = 0;
  for (let t = t0; t <= t1; t += 1.0) {
    const r = Math.log2(bpmAt(tmA, t) / bpmAt(tmB, t));
    if (Math.min(Math.abs(r), Math.abs(r - 1.0), Math.abs(r + 1.0)) < 0.03) same++;
    n++;
  }
  return same / Math.max(n, 1);
}

function onGrid(t, t0, s16, tol = 0.035, rel = 0.15) {
  const q = (t - t0) / s16, off = Math.abs(q - roundHalfEven(q));
  return off * s16 <= tol && off <= rel;
}

function gridScores(onsets, seconds, lo, hi, prefer) {
  const K = Math.floor(Math.log(hi / lo) / Math.log1p(GRID_STEP)) + 1, nb = GRID_BINS;
  const bpms = Float64Array.from({ length: K }, (_, k) => lo * (1.0 + GRID_STEP) ** k);
  const s16 = bpms.map(b => 15.0 / b);
  const kh = Array.from(s16, s => Math.max(1, Math.min(Math.floor(0.15 * nb + 1e-9), Math.floor(0.035 / s * nb + 1e-9))));
  const nblk = Math.max(1, Math.ceil(seconds / GRID_HOP));
  const prior = bpms.map(b => -0.5 * (Math.log2(b / prefer) / PRIOR_SIGMA) ** 2);
  const E = [], H = new Float64Array(nb);
  for (let i = 0; i < nblk; i++) {
    const row = new Float64Array(K), ctr = (i + 0.5) * GRID_HOP;
    E.push(row);
    const a = searchsorted(onsets, ctr - GRID_HALF), b = searchsorted(onsets, ctr + GRID_HALF);
    const core = searchsorted(onsets, (i + 1) * GRID_HOP) - searchsorted(onsets, i * GRID_HOP);
    if (b - a < 6 || core === 0) continue;
    let rowMax = 0;
    for (let k = 0; k < K; k++) {
      H.fill(0);
      for (let j = a; j < b; j++) {
        let ph = (onsets[j] - ctr) / s16[k];
        ph -= Math.floor(ph);
        H[Math.min(Math.trunc(ph * nb), nb - 1)] += 1;
      }
      const h = kh[k];
      let win = 0, top = 0;
      for (let d = -h; d <= h; d++) win += H[pmod(d, nb)];
      top = win;
      for (let x = 1; x < nb; x++) { win += H[pmod(x + h, nb)] - H[pmod(x - h - 1, nb)]; if (win > top) top = win; }
      const chance = (2 * h + 1) / nb;
      row[k] = Math.max((top / (b - a) - chance) / (1 - chance), 0.0) * core;
      if (row[k] > rowMax) rowMax = row[k];
    }
    for (let k = 0; k < K; k++) row[k] += 0.02 * rowMax * prior[k];
  }
  return [E, bpms];
}

function gridViterbi(E, penalty = 10.0, near = 3, drift = 0.3) {
  const nblk = E.length, K = E[0].length;
  let acc = Float64Array.from(E[0]);
  const back = [null];
  for (let i = 1; i < nblk; i++) {
    const best = Float64Array.from(acc), arg = Int32Array.from({ length: K }, (_, k) => k);
    for (let d = 1; d <= near; d++) for (const sh of [-d, d])
      for (let k = 0; k < K; k++) {
        const src = k + sh;
        if (src < 0 || src >= K) continue;
        const v = acc[src] - drift * d;
        if (v > best[k]) { best[k] = v; arg[k] = src; }
      }
    const j = argmax(acc), jump = acc[j] - penalty;
    for (let k = 0; k < K; k++) if (jump > best[k]) { best[k] = jump; arg[k] = j; }
    back.push(arg);
    for (let k = 0; k < K; k++) best[k] += E[i][k];
    acc = best;
  }
  const path = new Int32Array(nblk);
  path[nblk - 1] = argmax(acc);
  for (let i = nblk - 1; i > 0; i--) path[i - 1] = back[i][path[i]];
  return path;
}

function gridRuns(bp, minLen) {
  const r = [];
  bp.forEach((x, i) => {
    const g = r[r.length - 1];
    if (g && Math.abs(Math.log(x / g[2])) <= 0.012) g[1] = (i + 1) * GRID_HOP;
    else r.push([i * GRID_HOP, (i + 1) * GRID_HOP, x]);
  });
  let changed = true;
  while (changed && r.length > 1) {
    changed = false;
    for (let i = 0; i < r.length; i++) {
      const g = r[i];
      if (g[1] - g[0] < minLen) {
        const d = j => (j >= 0 && j < r.length ? Math.abs(Math.log2(r[j][2] / g[2])) : 99.0);
        const j = d(i - 1) <= d(i + 1) ? i - 1 : i + 1, a = Math.min(i, j), b = Math.max(i, j);
        const keep = r[j][1] - r[j][0] >= g[1] - g[0] ? r[j][2] : g[2];
        r.splice(a, b - a + 1, [r[a][0], r[b][1], keep]);
        changed = true;
        break;
      }
    }
  }
  return r;
}

function gridLine(onsets, t0, t1, bpm) {                            // -> [bpm, time of a grid line, share on the grid]
  const a = searchsorted(onsets, t0), b = searchsorted(onsets, t1), m = b - a;
  if (m < 4) return [bpm, t0, 0.0];
  let best = [-1.0, bpm, t0];
  for (let mm = -12; mm <= 12; mm++) {
    const bb = bpm * (1.0 + 0.001 * mm), s = 15.0 / bb, nj = Math.ceil(s / 0.004);
    for (let j = 0; j < nj; j++) {
      const ph = t0 + j * 0.004;
      let cnt = 0;
      for (let i = a; i < b; i++) if (onGrid(onsets[i], ph, s)) cnt++;
      const f = cnt / m;
      if (f > best[0] + 1e-12) best = [f, bb, ph];
    }
  }
  const [f, bb, ph] = best, s = 15.0 / bb;
  let sum = 0, cnt = 0;
  for (let i = a; i < b; i++) if (onGrid(onsets[i], ph, s)) { const q = (onsets[i] - ph) / s; sum += (q - roundHalfEven(q)) * s; cnt++; }
  return [bb, ph + sum / cnt, f];
}

function gridLinesMap(ctx, minLen = 6.0) {
  const { notes, n, c, lo, hi, starts } = ctx;
  const onsets = Float64Array.from(new Set(notes.map(nt => roundHalfEven(nt[2] * 100)))).sort().map(v => v / 100);
  const seconds = n / TFPS, prefer = Number(c.prefer);
  const count = (arr, t0, t1) => searchsorted(arr, t1) - searchsorted(arr, t0);
  const [E, bpms] = gridScores(onsets, seconds, lo, hi, prefer);
  const runs = gridRuns(Array.from(gridViterbi(E), k => bpms[k]), minLen);
  const lines = [];
  for (const [t0, t1, x] of runs) {
    const [b, ph, f] = gridLine(onsets, t0, t1, x), L = lines[lines.length - 1];
    if (L && Math.abs(Math.log(b / L[2])) < 0.01) {
      const [b2, ph2, f2] = gridLine(onsets, L[0], t1, L[2]);
      const n1 = count(onsets, L[0], t0), n2 = count(onsets, t0, t1);
      if (f2 * (n1 + n2) >= 0.97 * (L[4] * n1 + f * n2)) { lines[lines.length - 1] = [L[0], t1, b2, ph2, f2]; continue; }
    }
    lines.push([t0, t1, b, ph, f]);
  }
  const opts = [], unary = [];
  for (const [t0, t1, b] of lines) {
    const perBeat = count(starts, t0, t1) / Math.max((t1 - t0) * b / 60.0, 1e-9);
    const o = [0.5, 1.0, 2.0].filter(x => lo <= b * x && b * x <= hi);
    opts.push(o.map(x => b * x));
    unary.push(o.map(x => octaveScore(b * x, perBeat / x, prefer) * (t1 - t0) / 8.0));
  }
  let acc = unary[0].slice();
  const back = [];
  for (let i = 1; i < lines.length; i++) {
    const row = [], bk = [];
    opts[i].forEach((bj, j) => {
      const cand = opts[i - 1].map((bp, k) => acc[k] - Math.abs(Math.log2(bj / bp))), k = argmax(cand);
      row.push(cand[k] + unary[i][j]);
      bk.push(k);
    });
    acc = row;
    back.push(bk);
  }
  let j = argmax(acc);
  for (let i = lines.length - 1; i >= 0; i--) { lines[i][2] = opts[i][j]; if (i) j = back[i - 1][j]; }
  for (let i = 0; i < lines.length - 1; i++) {
    const A = lines[i], B = lines[i + 1];
    const a = searchsorted(onsets, A[1] - GRID_HOP * 1.5), b = searchsorted(onsets, A[1] + GRID_HOP * 1.5);
    if (b - a < 2) continue;
    let gain = 0, top = 0, jj = 0;
    for (let k = a; k < b; k++) {
      gain += (onGrid(onsets[k], A[3], 15.0 / A[2]) ? 1 : 0) - (onGrid(onsets[k], B[3], 15.0 / B[2]) ? 1 : 0);
      if (gain > top) { top = gain; jj = k - a + 1; }
    }
    const cut = jj < b - a ? onsets[a + jj] - 0.02 : onsets[b - 1] + 0.02;
    A[1] = B[0] = Math.min(Math.max(cut, A[0] + 1.0), B[1] - 1.0);
  }
  const beatT = [], segs = [], fits = [], env = ctx.env;
  lines.forEach(([t0, t1, b, ph], i) => {
    const P = 60.0 / b, last = i === lines.length - 1, end = last ? seconds + P : t1 + 2.0 * P;
    let ka, start;
    if (!beatT.length) {
      const first = Math.min(t0, onsets[0]) - P, score = [];
      for (let m = 0; m < 4; m++) {
        const k0 = Math.ceil((first - ph - m * P / 4.0) / P), cnt = Math.trunc((t1 - first) / P) + 1;
        let sum = 0;
        for (let k = k0; k < k0 + cnt; k++) {
          const bt = ph + m * P / 4.0 + P * k;
          if (bt >= 0 && bt < Math.min(t1, seconds)) sum += env[Math.min(roundHalfEven(bt * TFPS), n - 1)];
        }
        score.push(sum);
      }
      start = ph + argmax(score) * P / 4.0;
      start += Math.ceil((first - start) / P) * P;
      ka = 0;
    } else {
      const s16 = P / 4.0, prev = segs[segs.length - 1], Pold = fits[fits.length - 1][1];
      let best = null;
      for (let k = prev[0] + 1; k < beatT.length; k++) {
        const tk = beatT[k];
        if (Math.abs(tk - t0) > 2.0 * Pold + 1e-9) continue;
        const tb = ph + roundHalfEven((tk - ph) / s16) * s16, cost = Math.abs(tb - tk) + 0.02 * Math.abs(tk - t0);
        if (best === null || cost < best[0] - 1e-12) best = [cost, k, tb];
      }
      if (best === null)
        best = [0.0, beatT.length, Math.max(ph + Math.ceil((beatT[beatT.length - 1] + 0.5 * P - ph) / s16) * s16, t0)];
      ka = best[1]; start = best[2];
      beatT.length = ka;
      prev[1] = ka - 1;
    }
    for (let k = 0; start + k * P < end; k++) beatT.push(start + k * P);
    segs.push([ka, beatT.length - 1]);
    fits.push([start - ka * P, P]);
  });
  if (beatT.length < 8) return null;
  const beatF = beatT.map(t => Math.min(Math.max(roundHalfEven(t * TFPS), 0), n - 1));
  return buildMap(beatF, beatT, segs, fits, { ...ctx, cutSegments: true, c: { ...c, follow_beats: false } });
}
