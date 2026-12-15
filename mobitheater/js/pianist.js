// 모비시어터 1인칭 피아니스트: 어두운 방에서 그랜드 피아노 앞에 앉은 연주자의 눈으로 곡을 본다.
// - 곡의 모든 채널(타악기 제외)을 두 손이 칠 수 있는 만큼만 골라 손가락에 배정한다(한 손 5개·한 손 폭 약 10도 음정).
// - 손가락은 IK로 건반을 정확히 누르고, 건반은 소리가 나는 순간 바닥까지 내려간다. 손이 누른 건반만 빛난다.
// - 시선은 다음에 칠 손 쪽으로 천천히 옮겨 가며, 마우스로 고개를 돌릴 수 있는 만큼 둘러볼 수 있다.
// 렌더러(renderer.js)가 같은 WebGL2 컨텍스트를 넘겨 만들고, "pianist" 방식일 때 이쪽으로 그린다.
// 좌표: 미터 단위. x = 건반 방향(오른쪽 +), y = 위, z = 연주자 쪽(+). 흰 건반 앞 끝이 z = 0, 윗면이 y = 0.
(() => {
  "use strict";

  // ---- 행렬 · 벡터 ----
  const I4 = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  const chain = (...ms) => ms.reduce((a, b) => mul(a, b));
  const T = (x, y, z) => { const m = I4(); m[12] = x; m[13] = y; m[14] = z; return m; };
  const S = (x, y, z) => { const m = I4(); m[0] = x; m[5] = y; m[10] = z; return m; };
  const RX = a => { const c = Math.cos(a), s = Math.sin(a), m = I4(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; };
  const RY = a => { const c = Math.cos(a), s = Math.sin(a), m = I4(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; };
  const RZ = a => { const c = Math.cos(a), s = Math.sin(a), m = I4(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; };
  function normalMat(m) {
    const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C || 1e-9;
    return new Float32Array([A / det, B / det, C / det, -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det, (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det]);
  }
  const tp = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
  const td = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const sc = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const ease = u => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
  const basis = (p, x, y, z) => new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, p[0], p[1], p[2], 1]);
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function lookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]), -(yx * eye[0] + yy * eye[1] + yz * eye[2]), -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1]);
  }

  // ---- 건반 치수(실제 그랜드 피아노 기준) ----
  const KW = 0.0235, KGAP = 0.0011, WL = 0.150, WFRONT = 0.050, WTH = 0.022;
  const BWB = 0.0136, BWT = 0.0104, BL = 0.095, BH = 0.0125, BFRONT = -0.055;
  const PIVOT_Z = -0.46, DIP = 0.0095, DIP_ANG = DIP / (0 - PIVOT_Z);
  const WHITE_PC = [true, false, true, false, true, true, false, true, false, true, false, true];
  const BLACK_SHIFT = { 1: -0.1, 3: 0.1, 6: -0.12, 8: 0, 10: 0.12 };
  const isWhite = m => WHITE_PC[((m % 12) + 12) % 12];
  const KEYS = [];
  (() => {
    let wi = 0;
    for (let m = 21; m <= 108; m++) if (isWhite(m)) { KEYS[m] = { white: true, x: (wi + 0.5) * KW - 52 * KW / 2 }; wi++; }
    for (let m = 21; m <= 108; m++) if (!isWhite(m)) KEYS[m] = { white: false, x: KEYS[m - 1].x + KW / 2 + (BLACK_SHIFT[m % 12] || 0) * KW };
    for (let m = 21; m <= 108; m++) {
      const k = KEYS[m]; if (!k.white) continue;
      k.x0 = k.x - KW / 2 + KGAP / 2; k.x1 = k.x + KW / 2 - KGAP / 2;
      if (KEYS[m - 1] && !KEYS[m - 1].white) k.x0 = Math.max(k.x0, KEYS[m - 1].x + BWB / 2 + KGAP);
      if (KEYS[m + 1] && !KEYS[m + 1].white) k.x1 = Math.min(k.x1, KEYS[m + 1].x - BWB / 2 - KGAP);
    }
  })();
  const BLACKS = []; for (let m = 21; m <= 108; m++) if (!KEYS[m].white) BLACKS.push(m);
  const KX = m => KEYS[m].x;
  const keyTop = m => (KEYS[m].white ? 0 : BH);
  // 그 자리의 건반 윗면 높이(쉬는 손가락이 건반을 뚫지 않게)
  function surfaceY(x, z) {
    if (z < BFRONT + 0.004 && z > BFRONT - BL) for (const m of BLACKS) if (Math.abs(x - KEYS[m].x) < BWT / 2 + 0.002) return BH;
    return 0;
  }
  const dipAt = z => DIP_ANG * (z - PIVOT_Z);

  // ---- 손 치수(오른손 기준, 손목 중심이 원점, -z가 손가락 방향, +y가 손등) ----
  const FING = [
    null,
    { k: [-0.027, 0.002, -0.096], L: [0.041, 0.025, 0.020], r: [0.0088, 0.0079, 0.0071, 0.0063] },
    { k: [-0.006, 0.003, -0.101], L: [0.046, 0.028, 0.021], r: [0.0090, 0.0081, 0.0073, 0.0065] },
    { k: [0.014, 0.002, -0.097], L: [0.043, 0.026, 0.020], r: [0.0085, 0.0077, 0.0069, 0.0062] },
    { k: [0.031, -0.002, -0.087], L: [0.034, 0.020, 0.018], r: [0.0075, 0.0068, 0.0062, 0.0056] },
  ];
  // 엄지(해부): 손목 쪽 CMC 관절에서 손바닥 옆 MCP 관절까지는 첫 뼈(중수골)가 엄지두덩 속에 묻혀 있고,
  // 밖으로 보이는 것은 MCP 뒤의 두 마디(첫마디·끝마디)다. 손톱은 위·바깥을 향하고, 손바닥 쪽으로 굽는다.
  // 엄지는 다른 손가락과 달리 손톱이 바깥 옆(엄지 쪽)을 보도록 돌아가 있고(엎침), 건반은 손톱이 아니라 끝마디 옆면으로 누른다.
  const THUMB = { c: [-0.014, -0.011, -0.012], mcp: [-0.036, -0.012, -0.049], up: nrm([-0.82, 0.56, -0.05]), L: [0.030, 0.026], r: [0.0118, 0.0110, 0.0099, 0.0087, 0.0079] };
  // 손 중심(가운데 손가락) 기준 손가락 위치. [왼손][손가락], [오른손][손가락] — 손가락 0 = 엄지
  const OFF = [[0.046, 0.023, 0, -0.021, -0.040], [-0.046, -0.023, 0, 0.021, 0.040]];
  const STRETCH = [0.054, 0.028, 0.023, 0.025, 0.031];
  const SPAN = 0.192;
  // 손 중심을 정할 때 손가락별 비중: 엄지는 옆으로 잘 벌어지므로 가볍게, 가운데·약지는 거의 못 벌어지므로 무겁게
  const HXW = [0.25, 1.0, 1.5, 1.4, 0.8];
  const FDEPTH = [-0.014, 0.004, 0.010, 0.006, 0.002];
  const PERCUSSION = new Set([12, 13]);
  const REST_GAP = 3.0, REST_MOVE = 0.95;
  const HAND_GAP = 0.118;   // 두 손 중심 사이 최소 거리(손바닥 폭 + 여유)
  const HOLD_MAX = 1.1;   // 손가락이 한 건반을 계속 누르는 최대 시간(그 뒤는 서스테인 페달)
  // 페달 라이어: 바닥(-0.72) 위 페달 상자, 페달은 상자 앞에서 연주자 쪽으로 뻗는다(끝이 건반 앞보다 조금 안쪽).
  const FLOOR_Y = -0.72, PEDAL_Y = -0.66, PEDAL_Z = -0.24, PEDAL_LEN = 0.17;
  const PEDAL_PIVOT_Z = PEDAL_Z + 0.01, PEDAL_X = [-0.068, 0, 0.068], PEDAL_TRAVEL = 0.15;   // 끝이 약 2.5cm 내려간다(1인칭에서 보이도록 실제보다 조금 크게)   // 소프트 · 소스테누토 · 서스테인
  // 음계(도~시)별 건반 빛 색: 네온 대신 깊고 무거운 보석 색(호박·가넷·와인·자두·바이올렛·사파이어·심해·딥 틸·포레스트·올리브 골드·앤틱 골드·구리).
  // 흰 기를 빼고 채도를 높인 색(밝기는 낮게 두어 하얗게 날아가지 않고 묵직하게 남는다)
  const PC_GLOW = [[1.00, 0.36, 0.02], [0.92, 0.05, 0.08], [0.80, 0.02, 0.30], [0.56, 0.03, 0.66], [0.34, 0.06, 0.88], [0.08, 0.16, 0.95],
    [0.02, 0.34, 0.88], [0.00, 0.50, 0.52], [0.03, 0.56, 0.22], [0.60, 0.50, 0.02], [0.96, 0.56, 0.02], [1.00, 0.24, 0.02]];
  const glowRgb = m => PC_GLOW[((m % 12) + 12) % 12];
  const COMBOS = [[[]]];
  for (let k = 1; k <= 5; k++) {
    const out = [], rec = (start, acc) => { if (acc.length === k) { out.push(acc.slice()); return; } for (let i = start; i < 5; i++) { acc.push(i); rec(i + 1, acc); acc.pop(); } };
    rec(0, []); COMBOS[k] = out;
  }

  // ---- 연주 계획: 노트 → 왼손·오른손 손가락 타건 목록 ----
  // 같은 순간(30ms 안)에 시작하는 노트를 한 덩어리로 보고, 두 손으로 칠 수 있는 만큼만 고른다.
  // 가장 높은 음(선율)과 가장 낮은 음(베이스)을 우선 살리고, 손 이동 거리·속도·손가락 벌림이 작은 쪽을 고른다.
  function assignFingers(h, xs, blacks, fixed, prevX, stayX = null) {
    const k = xs.length;
    if (!k || k > 5) return null;
    let best = null;
    for (const c of COMBOS[k]) {
      const fing = h === 1 ? c : c.slice().reverse();
      let ok = true;
      for (let i = 0; i < k; i++) if (fixed[i] >= 0 && fixed[i] !== fing[i]) { ok = false; break; }
      if (!ok) continue;
      let hx = 0, ws = 0, lo = -Infinity, hi = Infinity;
      for (let i = 0; i < k; i++) { const c = xs[i] - OFF[h][fing[i]], w = HXW[fing[i]]; hx += c * w; ws += w; lo = Math.max(lo, c - STRETCH[fing[i]]); hi = Math.min(hi, c + STRETCH[fing[i]]); }
      hx /= ws;
      // 손가락마다 닿는 범위가 겹치는 곳 안에서 손 중심을 정한다(옥타브처럼 넓은 화음도 가능하게)
      if (lo <= hi) hx = clamp(hx, lo, hi);
      if (stayX != null) hx = stayX;
      let cost = 0, over = false;
      for (let i = 0; i < k; i++) {
        const st = xs[i] - OFF[h][fing[i]] - hx, lim = STRETCH[fing[i]];
        cost += st * st * 260;
        if (Math.abs(st) > lim) { cost += 6 + (Math.abs(st) - lim) * 200; over = true; }
        if (blacks[i] && fing[i] === 0) cost += 0.35;
        if (blacks[i] && fing[i] === 4) cost += 0.12;
      }
      // 지금 손 자리에서 손을 벌려 닿으면 그대로 친다(손 옮기기에는 고정 비용)
      cost += Math.abs(hx - prevX) * 2.6 + (Math.abs(hx - prevX) > 0.01 ? 0.5 : 0);
      if (stayX != null && over) continue;
      if (!best || cost < best.cost) best = { fing, hx, cost };
    }
    return best;
  }

  // ---- 운지(손가락 번호) 모델: Parncutt 외(1997) 인간공학 운지 모델 ----
  // 손가락 쌍(작은 번호 a < 큰 번호 b)이 각각 친 두 음의 거리(반음, 오른손은 b음 − a음, 왼손은 반대)가
  // [MinPrac, MinComf, MinRel, MaxRel, MaxComf, MaxPrac] 범위 밖이면 어렵다. 엄지가 아닌 쌍은 최소가 +1이라
  // 2~5번 손가락끼리는 서로 엇갈려 칠 수 없다(해부학적으로 거의 불가능). 엄지만 밑으로 지나가거나 넘어갈 수 있다.
  const SPANS = {
    "1-2": [-5, -3, 1, 5, 8, 10], "1-3": [-4, -2, 3, 7, 10, 12], "1-4": [-3, -1, 5, 9, 12, 14], "1-5": [-1, 1, 7, 10, 13, 15],
    "2-3": [1, 1, 1, 2, 3, 5], "2-4": [1, 1, 3, 4, 5, 7], "2-5": [2, 2, 5, 6, 8, 10], "3-4": [1, 1, 1, 2, 2, 4], "3-5": [1, 1, 3, 4, 5, 7], "4-5": [1, 1, 1, 2, 3, 5],
  };
  const isBlackM = m => !isWhite(m);
  // 두 손가락(0=엄지 … 4=새끼)이 음 ma, mb를 칠 때의 Parncutt 비용. h = 0 왼손, 1 오른손
  // 이 손 모델로 '동시에' 누를 수 있는 최대 벌림(반음). 실제 측정에서 넘으면 손가락이 건반에 닿지 않았다.
  const MODEL_MAX = { "1-2": 4, "1-3": 6, "1-4": 7, "1-5": 12, "2-3": 4, "2-4": 4, "2-5": 7, "3-4": 2, "3-5": 5, "4-5": 3 };
  function modelOver(h, fa, ma, fb, mb) {
    if (fa === fb) return 0;
    const lo = Math.min(fa, fb), hi = Math.max(fa, fb), mlo = lo === fa ? ma : mb, mhi = lo === fa ? mb : ma;
    return Math.max(0, (h ? 1 : -1) * (mhi - mlo) - MODEL_MAX[`${lo + 1}-${hi + 1}`]);
  }
  function pairCost(h, fa, ma, fb, mb, sequential) {
    if (fa === fb) return 0;
    let lo = fa, hi = fb, mlo = ma, mhi = mb;
    if (fa > fb) { lo = fb; hi = fa; mlo = mb; mhi = ma; }
    const d = (h ? 1 : -1) * (mhi - mlo);
    const [minP, minC, minR, maxR, maxC, maxP] = SPANS[`${lo + 1}-${hi + 1}`];
    const thumb = lo === 0;
    let c = 0;
    if (d < minP || d > maxP) c += 30 + 4 * Math.max(minP - d, d - maxP);   // 손 구조상 불가능
    if (!sequential) { const o = modelOver(h, fa, ma, fb, mb); if (o > 0) c += 30 + 6 * o; }
    if (d < minC) c += 2 * (minC - d);                                      // 무리한 벌림
    if (d > maxC) c += 2 * (d - maxC);
    if (d < minR) c += (thumb ? 1 : 2) * (minR - d);                        // 좁게 오므림
    if (d > maxR) c += (thumb ? 1 : 2) * (d - maxR);                        // 넓게 벌림
    if (sequential && thumb && d < 0) {                                     // 엄지 넘기기(엄지 밑으로 지나가기 / 손가락이 넘어가기)
      c += isBlackM(lo === fa ? ma : mb) && !isBlackM(lo === fa ? mb : ma) ? 4 : 2;
      if (hi === 1) c += 1.5;   // 검지로 엄지를 넘는 것은 3·4번보다 불편하다(음계에서는 3·4번이 넘어간다)
    }
    return c;
  }
  function fingerUnary(h, notes, fing) {
    let c = 0;
    for (let i = 0; i < notes.length; i++) {
      const f = fing[i], m = notes[i].midi;
      if (f >= 3) c += 0.5;                                  // 약한 손가락(4·5)
      if (f === 0 && isBlackM(m)) c += notes.length > 1 ? 0.8 : 1.6;   // 엄지는 검은건반을 피한다
      if (f === 4 && isBlackM(m) && notes.length === 1) c += 1.0;
      for (let j = i + 1; j < notes.length; j++) c += pairCost(h, f, m, fing[j], notes[j].midi, false);
    }
    return c;
  }
  // 손 하나의 타건들을 시간순 '사건'으로 묶고, 다음 마디까지 내다보도록 곡 전체를 비터비로 풀어 손가락을 다시 정한다.
  function refinger(H) {
    const all = H.fs.flat().sort((a, b) => a.start - b.start || a.midi - b.midi);
    if (!all.length) return;
    const ev = [];
    for (const s of all) { const last = ev[ev.length - 1]; if (last && s.start - last.t < 0.004) last.notes.push(s); else ev.push({ t: s.start, notes: [s] }); }
    const h = H.h;
    const cand = ev.map(e => {
      e.notes.sort((a, b) => a.midi - b.midi);
      const k = Math.min(5, e.notes.length);
      const xs = e.notes.map(n => KX(n.midi));
      return COMBOS[k].map(c => {
        const fing = h === 1 ? c : c.slice().reverse();
        let hx = 0, ws = 0, lo = -Infinity, hi = Infinity;
        for (let i = 0; i < k; i++) { const cc = xs[i] - OFF[h][fing[i]], w = HXW[fing[i]]; hx += cc * w; ws += w; lo = Math.max(lo, cc - STRETCH[fing[i]]); hi = Math.min(hi, cc + STRETCH[fing[i]]); }
        hx /= ws; if (lo <= hi) hx = clamp(hx, lo, hi);
        // 이 손 모델이 실제로 닿을 수 있는 벌림인지(닿지 않으면 사실상 고르지 않는다)
        let reach = lo <= hi ? 0 : 40 + (lo - hi) * 400;
        // 여러 손가락이 동시에 한계까지 벌어지는 자세는 피한다(모두 끝까지 벌리면 실제로 닿지 않는다)
        if (k > 1) { let tight = 0; for (let i = 0; i < k; i++) tight += Math.max(0, Math.abs(xs[i] - hx - OFF[h][fing[i]]) / STRETCH[fing[i]] - 0.65); reach += tight * 8; }
        // 손가락을 60%만 벌려도 닿는 '편한' 손 위치 범위
        let clo = -Infinity, chi = Infinity;
        for (let i = 0; i < k; i++) { const cc = xs[i] - OFF[h][fing[i]]; clo = Math.max(clo, cc - STRETCH[fing[i]] * 0.6); chi = Math.min(chi, cc + STRETCH[fing[i]] * 0.6); }
        return { fing, hx, clo, chi, unary: fingerUnary(h, e.notes, fing) + reach };
      });
    });
    const trans = (pe, ps, ne, ns) => {
      const gap = ne.t - pe.t, relax = gap > 0.6 ? 0.35 : gap > 0.3 ? 0.7 : 1;
      let c = 0, n = 0;
      for (let i = 0; i < pe.notes.length; i++) for (let j = 0; j < ne.notes.length; j++) {
        const p = pe.notes[i], q = ne.notes[j], fa = ps.fing[i], fb = ns.fing[j];
        const held = p.end > q.start + 0.02;
        if (fa === fb) {
          if (held) c += 60;                                       // 누르고 있는 손가락은 다시 못 쓴다
          else if (p.midi !== q.midi) c += gap < 0.5 ? 7 : 2;   // 같은 손가락으로 다른 건반은 끊어진다(레가토 불가)
        } else {
          let pc = pairCost(h, fa, p.midi, fb, q.midi, true) * relax;
          if (held) { const o = modelOver(h, fa, p.midi, fb, q.midi); if (o > 0) pc += 12 + 4 * o; }   // 누른 채로는 못 벌린다(놓고 페달)
          // 엄지 아닌 손가락끼리 엇갈림: 누른 채이거나 빠르면 사실상 불가능
          const lo = Math.min(fa, fb);
          if (lo > 0) { const d = (h ? 1 : -1) * ((fa < fb ? q.midi - p.midi : p.midi - q.midi)); if (d < 1) pc += held || gap < 0.35 ? 40 : 8; }
          if (fa === 2 && fb === 3) pc += 1;                       // 3 → 4
          if (fa === 2 && fb === 3 && !isBlackM(p.midi) && isBlackM(q.midi)) pc += 1;   // 4번이 검은건반
          c += pc;
        }
        n++;
      }
      c /= Math.max(1, n);
      // 손 위치 이동(다음 마디까지 내다본 결과로 손을 덜 움직이게)
      const dx = Math.abs(ns.hx - ps.hx), v = dx / Math.max(0.06, gap);
      c += dx * 18 + (dx > 0.012 ? 1.6 : 0) + (v > 1.4 ? (v - 1.4) * 3 : 0);
      return c;
    };
    // 비터비
    let cost = cand[0].map(st => st.unary + Math.abs(st.hx - H.poses[0].x) * 4);
    const back = [];
    for (let i = 1; i < ev.length; i++) {
      const nc = [], bk = [];
      for (let b = 0; b < cand[i].length; b++) {
        let best = Infinity, arg = 0;
        for (let a = 0; a < cand[i - 1].length; a++) {
          const v = cost[a] + trans(ev[i - 1], cand[i - 1][a], ev[i], cand[i][b]);
          if (v < best) { best = v; arg = a; }
        }
        nc.push(best + cand[i][b].unary); bk.push(arg);
      }
      cost = nc; back.push(bk);
    }
    let arg = cost.indexOf(Math.min(...cost));
    const pick = new Array(ev.length);
    for (let i = ev.length - 1; i >= 0; i--) { pick[i] = arg; if (i > 0) arg = back[i - 1][arg]; }
    // 결과 반영: 손가락 번호, 손가락별 목록, 손 위치
    const hxAt = new Map();
    // 지금 손 자리에서 편하게 닿으면 손을 그대로 두고, 아니면 필요한 만큼만 옮긴다(잔걸음 줄이기).
    let cur = null;
    ev.forEach((e, i) => {
      const st = cand[i][pick[i]];
      e.notes.forEach((n, j) => { n.f = st.fing[j]; });
      if (cur === null || st.clo > st.chi) cur = st.hx;
      else if (cur < st.clo || cur > st.chi) cur = clamp(st.hx, st.clo, st.chi);
      st.hx = cur;
      hxAt.set(Math.round(e.t * 1e5), cur);
    });
    // 새로 칠 손 자리에서 닿지 않거나, 같은 손가락을 써야 하거나, 손가락 순서가 엇갈리는 '누르고 있던' 건반은
    // 그 순간 손을 떼고 페달에 맡긴다(한 손 안에서 해부학적으로 불가능한 자세가 생기지 않게).
    ev.forEach((e, i) => {
      const st = cand[i][pick[i]];
      for (const s0 of all) {
        if (s0.start >= e.t - 0.002 || s0.end <= e.t + 0.02) continue;
        const reachOk = Math.abs(KX(s0.midi) - (st.hx + OFF[h][s0.f])) <= STRETCH[s0.f] + 0.006;
        let ok = reachOk && !e.notes.some(n => n.f === s0.f || modelOver(h, n.f, n.midi, s0.f, s0.midi) > 0);
        if (ok) for (const n of e.notes) { const up = n.midi > s0.midi; if (n.midi !== s0.midi && (h === 1 ? (n.f > s0.f) !== up : (n.f < s0.f) !== up)) { ok = false; break; } }
        if (!ok) s0.end = Math.max(s0.start + 0.03, e.t - 0.03);
      }
    });
    H.fs = [[], [], [], [], []];
    for (const s of all) H.fs[s.f].push(s);
    for (const list of H.fs) {
      list.sort((a, b) => a.start - b.start);
      for (let j = 1; j < list.length; j++) if (list[j - 1].end > list[j].start - 0.04) list[j - 1].end = Math.max(list[j - 1].start + 0.02, list[j].start - 0.04);
    }
    for (const p of H.poses) { const v = hxAt.get(Math.round(p.t * 1e5)); if (v !== undefined) p.x = v; }
    for (let i = 1; i < H.poses.length; i++) H.poses[i].z = zForStrikes(H.fs.flat().filter(s => Math.abs(s.start - H.poses[i].t) < 0.004));
  }
  function zForStrikes(list) {
    if (!list.length) return 0;
    let b = 0, thumbB = 0; for (const s of list) if (!KEYS[s.midi].white) { b++; if (s.f === 0) thumbB = 1; }
    return -0.026 * (b / list.length) - 0.008 * thumbB;
  }

  function buildPlan(rawNotes) {
    const notes = [];
    for (const n of rawNotes) {
      if (n.drum || PERCUSSION.has(n.preset | 0)) continue; // 드럼 파트는 건반으로 치지 않는다(소리는 그대로)
      let m = Math.round(n.midi);
      while (m < 21) m += 12;
      while (m > 108) m -= 12;
      // end = 소리 끝(건반 빛), keyEnd = 건반을 뗀 시각(그 뒤는 페달이 소리를 잇는다)
      const end = Math.max(n.start + 0.05, n.end);
      const keyEnd = clamp(Number.isFinite(n.keyEnd) ? n.keyEnd : end, n.start + 0.05, end);
      notes.push({ midi: m, start: n.start, end, keyEnd, part: n.part | 0, vel: clamp((Number(n.vol ?? n.volume) || 10) / 15, 0.15, 1) });
    }
    notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    const hands = [0, 1].map(h => ({ h, x: KX(h ? 67 : 48), lastT: -1e9, held: [], fs: [[], [], [], [], []], poses: [{ t: -1e9, moveStart: -1e9, moveEnd: -1e9, x: KX(h ? 67 : 48), z: 0 }], starts: [] }));
    const all = [];
    let dropped = 0, total = 0;
    // 채널(파트)별로 마지막에 친 손·시각·음: 같은 선율은 같은 손으로 이어 치게 한다.
    const partLast = new Map(), partBias = new Map();
    // C4(가운데 도) 기준: 왼쪽은 왼손, 오른쪽은 오른손. 가운데 ±1반음은 어느 손이든 괜찮다.
    const sideCost = (h, m) => (h === 0 ? Math.max(0, m - 61) : Math.max(0, 59 - m)) * 0.16;
    const lineCost = (h, n) => {
      let c = 0;
      const L = partLast.get(n.part);
      if (L && L.h !== h && t0Ref.t - L.t < 0.8 && Math.abs(n.midi - L.m) <= 7) c += 2.2;   // 이어지는 선율에서 손 바꾸기
      const b = partBias.get(n.part) || 0;                                                // 이 채널을 주로 맡는 손
      if ((h === 0 && b > 0.4) || (h === 1 && b < -0.4)) c += 0.5 * Math.abs(b);
      return c;
    };
    const t0Ref = { t: 0 };
    const zFor = list => {
      if (!list.length) return 0;
      let b = 0, thumbB = 0; for (const s of list) if (!KEYS[s.midi].white) { b++; if (s.f === 0) thumbB = 1; }
      return -0.026 * (b / list.length) - 0.008 * thumbB;
    };
    for (let i = 0; i < notes.length;) {
      const t = notes[i].start;
      const byMidi = new Map();
      while (i < notes.length && notes[i].start - t <= 0.03) {
        const n = notes[i++], prev = byMidi.get(n.midi);
        if (!prev) byMidi.set(n.midi, { ...n }); else { prev.end = Math.max(prev.end, n.end); prev.keyEnd = Math.max(prev.keyEnd, n.keyEnd); prev.vel = Math.max(prev.vel, n.vel); }
      }
      const cl = [...byMidi.values()].sort((a, b) => a.midi - b.midi);
      t0Ref.t = t;
      total += cl.length;
      const k = cl.length;
      const top = cl[k - 1].midi, bottom = cl[0].midi;
      const trimHigh = list => { if (!list.length) return []; const out = [list[list.length - 1]]; for (let j = list.length - 2; j >= 0 && out.length < 5; j--) if (KX(out[0].midi) - KX(list[j].midi) <= SPAN && KX(list[list.length - 1].midi) - KX(list[j].midi) <= SPAN) out.unshift(list[j]); return out; };
      const trimLow = list => { if (!list.length) return []; const out = [list[0]]; for (let j = 1; j < list.length && out.length < 5; j++) if (KX(list[j].midi) - KX(list[0].midi) <= SPAN) out.push(list[j]); return out; };
      const planHand = (h, nn) => {
        const H = hands[h];
        const newMidi = new Set(nn.map(n => n.midi));
        const heldNow = H.held.filter(s => s.end > t + 0.015);
        const held = heldNow.filter(s => !newMidi.has(s.midi));
        if (!nn.length) return { h, nn, held, heldNow, hx: H.x, cost: 0, fing: [], items: held.map(s => ({ x: KX(s.midi) })) };
        const tryAssign = keep => {
          const items = [...keep.map(s => ({ x: KX(s.midi), black: !KEYS[s.midi].white, fixed: s.f, s })), ...nn.map(n => ({ x: KX(n.midi), black: !KEYS[n.midi].white, fixed: -1, n }))].sort((a, b) => a.x - b.x);
          if (items.length > 5 || items[items.length - 1].x - items[0].x > SPAN) return null;
          const xs = items.map(o => o.x), bl = items.map(o => o.black), fx = items.map(o => o.fixed);
          let r = assignFingers(h, xs, bl, fx, H.x);
          if (!r || r.cost > 6) return null;
          // 손을 옮기지 않고 손가락을 벌려 닿으면 그쪽을 고른다(벌림이 조금 불편해도)
          const rs = H.lastT > -1e8 ? assignFingers(h, xs, bl, fx, H.x, H.x) : null;
          if (rs && rs.cost <= r.cost + 0.9) r = rs;
          return { ...r, items, keep };
        };
        // 페달이 소리를 이어 주므로, 쥐고 있던 건반은 편할 때만 계속 누른다.
        // (계속 누르면 손이 덜 편하거나 손 자리가 달라지면 떼고 페달에 맡긴다)
        const rFree = tryAssign([]);
        const rKeep = held.length ? tryAssign(held) : null;
        let r = rFree, relCost = 0;
        if (rKeep && (!rFree || (rKeep.cost <= rFree.cost + 0.25 && Math.abs(rKeep.hx - rFree.hx) < 0.012))) r = rKeep;
        else if (held.length) relCost = held.length * 0.03;
        if (!r) return null;
        const dist = Math.abs(r.hx - H.x), gap = Math.max(0.02, t - H.lastT), v = dist / gap;
        // 닿는 범위면 손을 벌려 치고, 손을 옮기는 것 자체에 값을 매겨 잦은 이동을 줄인다
        let cost = r.cost * 0.15 + relCost + (dist > 0.01 ? 0.55 : 0) + dist * 3.2 + (v > 1.6 ? (v - 1.6) * 0.5 : 0);
        if (h === 0 && r.hx > KX(66)) cost += (r.hx - KX(66)) * 5;
        if (h === 1 && r.hx < KX(53)) cost += (KX(53) - r.hx) * 5;
        return { h, nn, held: r.keep, heldNow, hx: r.hx, cost, fing: r.fing, items: r.items };
      };
      let best = null;
      for (let s = 0; s <= k; s++) {
        const L = trimLow(cl.slice(0, s)), R = trimHigh(cl.slice(s));
        const pl = planHand(0, L), pr = planHand(1, R);
        if (!pl || !pr) continue;
        const played = new Set([...L, ...R].map(n => n.midi));
        let cost = pl.cost + pr.cost;
        for (const n of L) cost += sideCost(0, n.midi) + lineCost(0, n);
        for (const n of R) cost += sideCost(1, n.midi) + lineCost(1, n);
        for (const n of cl) if (!played.has(n.midi)) cost += 1 + (n.midi === top ? 2.5 : 0) + (n.midi === bottom ? 1.2 : 0) + (n.end - n.start > 0.5 ? 0.3 : 0);
        // 손바닥이 겹치지 않게: 두 손 중심이 HAND_GAP보다 가까워지면 크게 감점(쉬는 손은 비켜 줄 수 있어 조금만)
        {
          const xL = L.length ? pl.hx : hands[0].x, xR = R.length ? pr.hx : hands[1].x, gap = xR - xL;
          if (gap < HAND_GAP) {
            const idleBusy = (h, nn) => !nn.length && hands[h].held.some(s => s.end > t + 0.02);
            const canDodge = (!L.length && !idleBusy(0, L)) || (!R.length && !idleBusy(1, R));
            cost += canDodge ? 0.6 + (HAND_GAP - gap) * 10 : 5 + (HAND_GAP - gap) * 120;
          }
          // 옮겨 가는 도중에도 다른 손 자리를 지나 겹치지 않게(지금 자리와 갈 자리 모두로 따진다)
          const gapMove = Math.min(xR, hands[1].x) - Math.max(xL, hands[0].x);
          if (gapMove < HAND_GAP - 0.01 && gap >= HAND_GAP) cost += 1.5 + (HAND_GAP - gapMove) * 40;
        }
        let cross = false;
        if (pl.items.length && pr.items.length) {
          const lmax = Math.max(...pl.items.map(o => o.x)), rmin = Math.min(...pr.items.map(o => o.x));
          if (lmax > rmin - 0.012) { cross = true; cost += L.length && R.length ? 4 : 1.5; }
        }
        if (!best || cost < best.cost) best = { cost, pl, pr, played, cross };
      }
      if (!best) continue;
      dropped += k - best.played.size;
      for (const [h, list] of [[0, best.pl.nn], [1, best.pr.nn]]) for (const n of list) {
        partLast.set(n.part, { h, t, m: n.midi });
        partBias.set(n.part, (partBias.get(n.part) || 0) * 0.9 + (h ? 0.1 : -0.1));
      }
      const results = [best.pl, best.pr];
      for (const r of results) {
        const H = hands[r.h];
        if (!r.nn.length) continue;
        // 손 이동: 앞에서 누르던 건반 소리가 끝나 갈 무렵 미리 출발해 여유 있게(최대 0.38초) 옮기고, 타건 전에 도착해 기다린다.
        const keepSet = new Set(r.held);
        let freeT = H.lastT;
        for (const s0 of H.held) if (!keepSet.has(s0) && s0.start < t) freeT = Math.max(freeT, Math.min(s0.end, t));
        // 크게 옮길 때는 앞 음을 조금 일찍 떼고 떠난다(사이 시간의 55%, 최대 0.32초 전). 작은 이동은 음 끝에서.
        const dist = Math.abs(r.hx - H.x), gap = t - H.lastT;
        const lead = dist < 0.025 ? 0.08 : Math.min(0.32, gap * 0.55, 0.12 + dist * 0.8);
        const moveStart = clamp(Math.min(freeT - 0.06, t - lead), H.lastT + 0.01, t - 0.05);
        const moveEnd = clamp(moveStart + 0.38, moveStart + 0.04, Math.max(moveStart + 0.04, t - 0.03));
        for (const s of H.held) {
          if (s.end <= moveStart || keepSet.has(s)) continue;
          const sameKey = r.nn.some(n => n.midi === s.midi);
          // 크게 옮길 때는 떠나는 순간 손가락을 뗀다(누른 채 끌려가지 않게). 작은 이동은 살짝 겹쳐도 된다.
          s.end = Math.max(s.start + 0.03, Math.min(s.end, sameKey ? t - 0.035 : moveStart + (dist < 0.03 ? 0.05 : 0.0)));
        }
        const fresh = [];
        r.items.forEach((o, j) => {
          if (!o.n) return;
          const f = r.fing[j];
          const list = H.fs[f], prev = list[list.length - 1];
          if (prev && prev.end > t - 0.04) prev.end = Math.max(prev.start + 0.02, t - 0.04);
          // 손가락은 건반을 뗀 시각(keyEnd)까지, 길어야 HOLD_MAX만 누르고, 그다음은 페달이 소리를 잇는다.
          const st = { midi: o.n.midi, start: t, end: Math.min(o.n.keyEnd ?? o.n.end, t + HOLD_MAX), sound: o.n.end, part: o.n.part, f, h: r.h, app: 0.08, vel: o.n.vel || 0.66 };
          list.push(st); all.push(st); fresh.push(st); H.starts.push(t);
        });
        H.held = [...r.held, ...fresh];
        H.poses.push({ t, moveStart, moveEnd, x: r.hx, z: zFor(H.held) });
        H.x = r.hx; H.lastT = t;
      }
      // 쉬는 손이 너무 가까우면 미리 옆으로 비켜 준다.
      if (hands[1].x - hands[0].x < HAND_GAP) {
        for (const [h, other, dirS] of [[0, 1, -1], [1, 0, 1]]) {
          const H = hands[h];
          if ((h === 0 ? best.pl : best.pr).nn.length) continue;
          const nx = hands[other].x + dirS * HAND_GAP;
          const ms = Math.max(H.lastT + 0.01, t - 0.3), me = Math.max(ms + 0.08, t - 0.02);
          for (const s0 of H.held) if (s0.end > ms) s0.end = Math.max(s0.start + 0.03, ms + 0.04);
          H.held = [];
          H.poses.push({ t, moveStart: ms, moveEnd: me, x: nx, z: 0 });
          H.x = nx; H.lastT = t;
        }
      }
      // 두 손이 겹치면 새 노트가 없는 손이 쥐고 있던 건반을 놓는다.
      if (best.cross) {
        const L = hands[0], R = hands[1];
        const rmin = Math.min(...R.held.filter(s => s.end > t).map(s => KX(s.midi)), Infinity);
        for (const s of L.held) if (s.end > t && KX(s.midi) > rmin - 0.012 && s.start < t) s.end = Math.max(s.start + 0.03, t - 0.03);
        const lmax = Math.max(...L.held.filter(s => s.end > t).map(s => KX(s.midi)), -Infinity);
        for (const s of R.held) if (s.end > t && KX(s.midi) < lmax + 0.012 && s.start < t) s.end = Math.max(s.start + 0.03, t - 0.03);
      }
    }
    // 곡 전체 흐름(다음 마디까지)을 보고 피아노 운지 규칙으로 손가락을 다시 정한다
    for (const H of hands) refinger(H);
    // 손가락마다 다음 타건 전 들어 올렸다 내리는 시간
    for (const H of hands) for (const list of H.fs) list.forEach((s, j) => {
      const prevEnd = j > 0 ? list[j - 1].end : -1e9;
      s.app = clamp((s.start - 0.02) - (prevEnd + 0.06), 0.025, 0.11);
    });
    // 손마다 연주하는 구간: 3초 넘게 비는 곳만 손을 내려 쉰다(내리고 올리는 데 약 1초씩 들어서, 그보다 짧으면 내리자마자 올리게 된다).
    for (const H of hands) {
      const iv = H.fs.flat().map(s => [s.start - s.app - 0.05, s.end + 0.12]).sort((a, b) => a[0] - b[0]);
      const act = [];
      for (const v of iv) { const last = act[act.length - 1]; if (last && v[0] - last[1] < REST_GAP) last[1] = Math.max(last[1], v[1]); else act.push(v.slice()); }
      H.active = act;
      const ss = H.fs.flat().sort((a, b) => a.start - b.start);
      H.ss = ss;
      const gaps = [];
      let lastEnd = -1e9;
      for (const s of ss) {
        const g0 = lastEnd + 0.05, g1 = s.start - 0.02 - s.app;
        if (g1 - g0 >= 0.45 && g1 - g0 < REST_GAP) gaps.push([g0, g1]);
        lastEnd = Math.max(lastEnd, s.end);
      }
      H.gaps = gaps;
    }
    const byKey = new Map();
    for (const s of all) { if (!byKey.has(s.midi)) byKey.set(s.midi, []); byKey.get(s.midi).push(s); }
    for (const list of byKey.values()) list.sort((a, b) => a.start - b.start);
    return { hands, byKey, stats: { total, played: total - dropped, dropped } };
  }

  // ---- 도형 ----
  // 모서리를 둥글린 상자(seg = 모서리 조각 수). deform(pos)로 모양을 비틀 수 있다.
  function roundedBox(sx, sy, sz, r, seg = 3, deform = null) {
    const h = [sx / 2, sy / 2, sz / 2];
    r = Math.max(1e-5, Math.min(r, h[0] * 0.98, h[1] * 0.98, h[2] * 0.98));
    const samp = hv => { const a = []; for (let k = 0; k <= seg; k++) a.push(-hv + r * k / seg); for (let k = 0; k <= seg; k++) a.push(hv - r + r * k / seg); return a; };
    const out = [];
    for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
      const b = (a + 1) % 3, c = (a + 2) % 3, ub = samp(h[b]), uc = samp(h[c]);
      const grid = ub.map(u => uc.map(w => {
        const p = [0, 0, 0]; p[a] = s * h[a]; p[b] = u; p[c] = w;
        const inner = p.map((v, q) => clamp(v, -(h[q] - r), h[q] - r));
        const n = nrm(sub(p, inner));
        let pos = add(inner, sc(n, r));
        if (deform) pos = deform(pos);
        return [...pos, ...n];
      }));
      for (let i = 0; i < ub.length - 1; i++) for (let j = 0; j < uc.length - 1; j++) {
        const A = grid[i][j], B = grid[i + 1][j], C = grid[i + 1][j + 1], E = grid[i][j + 1];
        out.push(...A, ...B, ...C, ...A, ...C, ...E);
      }
    }
    return out;
  }
  // 굵기가 변하는 캡슐: 원점(반지름 r0)에서 -z 방향으로 L만큼(반지름 r1). L = 0이면 구.
  function capsule(L, r0, r1, radial = 16, cap = 6, xs = 1) {
    const rings = [];
    for (let k = 0; k <= cap; k++) { const a = k / cap * Math.PI / 2; rings.push([r0 * Math.cos(a), r0 * Math.sin(a), Math.cos(a), Math.sin(a)]); }
    for (let k = 0; k <= cap; k++) { const a = Math.PI / 2 + k / cap * Math.PI / 2; rings.push([-L + r1 * Math.cos(a), r1 * Math.sin(a), Math.cos(a), Math.sin(a)]); }
    const out = [];
    const P = (R, t) => { const n = nrm([Math.cos(t) * R[3] / xs, Math.sin(t) * R[3], R[2]]); return [Math.cos(t) * R[1] * xs, Math.sin(t) * R[1], R[0], ...n]; };
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < radial; j++) {
      const t0 = j / radial * Math.PI * 2, t1 = (j + 1) / radial * Math.PI * 2;
      const a = P(rings[i], t0), b = P(rings[i + 1], t0), c = P(rings[i + 1], t1), d = P(rings[i], t1);
      out.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    return out;
  }
  // 고리(ring) 격자로 면을 만든다: P[i][j](i = 길이 방향, j = 둘레). 법선은 이웃 점으로 구하고 바깥(axisPt 반대)을 향하게 한다.
  function ringGrid(P, axisPt) {
    const out = [], R = P.length, S = P[0].length;
    const N = P.map((row, i) => row.map((p, j) => {
      const a = P[Math.min(R - 1, i + 1)][j], b = P[Math.max(0, i - 1)][j], c = row[(j + 1) % S], d = row[(j - 1 + S) % S];
      let n = nrm(cross(sub(c, d), sub(a, b)));
      if (dot(n, sub(p, axisPt(i))) < 0) n = sc(n, -1);
      return n;
    }));
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < S; j++) {
      const j1 = (j + 1) % S, v = [[i, j], [i + 1, j], [i + 1, j1], [i, j], [i + 1, j1], [i, j1]];
      for (const [a, b] of v) out.push(...P[a][b], ...N[a][b]);
    }
    return out;
  }
  // 관(바지 다리 등): profile = [[u(0~1, +z 방향), 가로 반지름, 세로 반지름], …], 길이 1
  function tubeData(profile, seg = 18, rings = 24) {
    const at = u => {
      for (let k = 1; k < profile.length; k++) if (u <= profile[k][0] || k === profile.length - 1) {
        const [u0, a0, b0] = profile[k - 1], [u1, a1, b1] = profile[k], f = clamp((u - u0) / Math.max(1e-6, u1 - u0), 0, 1), e = f * f * (3 - 2 * f);
        return [a0 + (a1 - a0) * e, b0 + (b1 - b0) * e];
      }
      return [profile[0][1], profile[0][2]];
    };
    const P = [];
    for (let i = 0; i <= rings; i++) {
      const u = i / rings, [rx, ry] = at(u), row = [];
      for (let j = 0; j < seg; j++) { const a = j / seg * Math.PI * 2; row.push([Math.cos(a) * rx, Math.sin(a) * ry, u]); }
      P.push(row);
    }
    return ringGrid(P, i => [0, 0, i / rings]);
  }
  // 구두(옥스퍼드): 원점 = 뒤꿈치 바닥, +z = 발끝 쪽(길이 SHOE_LEN), +y = 위. 갑피와 밑창 · 굽을 따로 만든다.
  const SHOE_LEN = 0.27;
  function shoeWidth(t) {
    let w = t < 0.45 ? 0.029 + 0.010 * (t / 0.45) : t < 0.72 ? 0.039 + 0.004 * ((t - 0.45) / 0.27) : 0.043;
    if (t > 0.72) w *= Math.sqrt(Math.max(0, 1 - ((t - 0.72) / 0.28) ** 2));          // 둥근 앞코
    if (t < 0.07) w *= Math.sqrt(Math.max(0.02, t / 0.07));                            // 둥근 뒤꿈치
    return Math.max(0.0015, w);
  }
  function shoeSoleTop(t) { return t < 0.26 ? 0.026 : t < 0.34 ? 0.026 - (t - 0.26) / 0.08 * 0.014 : 0.012; }
  function shoeUpperData() {
    const P = [], rings = 34, seg = 22;
    for (let i = 0; i <= rings; i++) {
      const t = i / rings, w = shoeWidth(t) * 0.985, base = shoeSoleTop(t) - 0.002;
      // 높이: 뒤꿈치 · 발목 둘레는 높고, 발등을 따라 낮아지다 앞코에서 둥글게 닫힌다
      let h = t < 0.30 ? 0.074 : t < 0.42 ? 0.074 - (t - 0.30) / 0.12 * 0.006 : t < 0.72 ? 0.068 - (t - 0.42) / 0.30 * 0.028 : 0.040 - (t - 0.72) / 0.28 * 0.012;
      if (t > 0.80) h *= Math.sqrt(Math.max(0.02, 1 - ((t - 0.80) / 0.20) ** 2));
      if (t < 0.05) h *= 0.75 + 0.25 * (t / 0.05);
      const row = [];
      for (let j = 0; j < seg; j++) {
        const a = j / seg * Math.PI * 2, c = Math.cos(a), sN = Math.sin(a);
        const x = Math.sign(c) * Math.abs(c) ** (2 / 2.4) * w;
        const yy = sN >= 0 ? Math.abs(sN) ** (2 / 2.2) : -(Math.abs(sN) ** (2 / 6));   // 위는 둥글게, 바닥은 평평하게
        row.push([x, base + h / 2 + yy * h / 2, t * SHOE_LEN]);
      }
      P.push(row);
    }
    return ringGrid(P, i => [0, shoeSoleTop(i / rings) + 0.03, i / rings * SHOE_LEN]);
  }
  function shoeSoleData() {
    const P = [], rings = 34, seg = 20;
    for (let i = 0; i <= rings; i++) {
      const t = i / rings, w = shoeWidth(t) * 1.06 + 0.0015, top = shoeSoleTop(t), row = [];
      for (let j = 0; j < seg; j++) {
        const a = j / seg * Math.PI * 2, c = Math.cos(a), sN = Math.sin(a);
        const x = Math.sign(c) * Math.abs(c) ** (2 / 8) * w, y = top / 2 + Math.sign(sN) * Math.abs(sN) ** (2 / 8) * top / 2;
        row.push([x, y, t * SHOE_LEN]);
      }
      P.push(row);
    }
    return ringGrid(P, i => [0, shoeSoleTop(i / rings) / 2, i / rings * SHOE_LEN]);
  }

  const quadXY = () => [-0.5, -0.5, 0, 0, 0, 1, 0.5, -0.5, 0, 0, 0, 1, 0.5, 0.5, 0, 0, 0, 1, -0.5, -0.5, 0, 0, 0, 1, 0.5, 0.5, 0, 0, 0, 1, -0.5, 0.5, 0, 0, 0, 1];
  function xform(data, m) {
    const nm = normalMat(m), out = new Array(data.length);
    for (let i = 0; i < data.length; i += 6) {
      const p = tp(m, data[i], data[i + 1], data[i + 2]);
      const nx = data[i + 3], ny = data[i + 4], nz = data[i + 5];
      const n = nrm([nm[0] * nx + nm[3] * ny + nm[6] * nz, nm[1] * nx + nm[4] * ny + nm[7] * nz, nm[2] * nx + nm[5] * ny + nm[8] * nz]);
      out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2]; out[i + 3] = n[0]; out[i + 4] = n[1]; out[i + 5] = n[2];
    }
    return out;
  }
  // 다각형(x, z 쌍) 도우미
  const polyArea = P => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  function triangulate(P) {
    const idx = P.map((_, i) => i), tris = [], sgn = Math.sign(polyArea(P)) || 1;
    const crs = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let guard = 0;
    while (idx.length > 3 && guard++ < 10000) {
      let clipped = false;
      for (let i = 0; i < idx.length; i++) {
        const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
        const a = P[ia], b = P[ib], c = P[ic];
        if (crs(a, b, c) * sgn <= 1e-12) continue;
        let inside = false;
        for (const j of idx) {
          if (j === ia || j === ib || j === ic) continue;
          const p = P[j];
          if (crs(a, b, p) * sgn >= 0 && crs(b, c, p) * sgn >= 0 && crs(c, a, p) * sgn >= 0) { inside = true; break; }
        }
        if (inside) continue;
        tris.push([ia, ib, ic]); idx.splice(i, 1); clipped = true; break;
      }
      if (!clipped) break;
    }
    if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
    return tris;
  }
  function offsetPoly(P, d) {
    const sgn = Math.sign(polyArea(P)) || 1, n = P.length;
    return P.map((p, i) => {
      const a = P[(i + n - 1) % n], b = P[(i + 1) % n];
      const e1 = nrm([p[0] - a[0], 0, p[1] - a[1]]), e2 = nrm([b[0] - p[0], 0, b[1] - p[1]]);
      const n1 = [-e1[2] * sgn, e1[0] * sgn], n2 = [-e2[2] * sgn, e2[0] * sgn];
      let m = [n1[0] + n2[0], n1[1] + n2[1]]; const l = Math.hypot(m[0], m[1]) || 1; m = [m[0] / l, m[1] / l];
      const cosh = Math.max(0.5, m[0] * n1[0] + m[1] * n1[1]);
      return [p[0] + m[0] * d / cosh, p[1] + m[1] * d / cosh];
    });
  }
  // z <= zc 쪽(뒤쪽)만 남기거나(keepBack) 앞쪽만 남긴다.
  function clipZ(P, zc, keepBack) {
    const inside = p => (keepBack ? p[1] <= zc : p[1] >= zc), out = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) { const t = (zc - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, zc]); }
    }
    return out;
  }
  function capPoly(P, y, up) {
    const out = [], ny = up ? 1 : -1;
    for (const t of triangulate(P)) for (const i of t) out.push(P[i][0], y, P[i][1], 0, ny, 0);
    return out;
  }
  // 다각형 벽(outward = 바깥을 향한 면). 꺾인 곳은 날카롭게, 완만한 곳은 매끈하게.
  function wallPoly(P, y0, y1, outward) {
    const sgn = Math.sign(polyArea(P)) || 1, n = P.length, out = [];
    const en = P.map((p, i) => { const q = P[(i + 1) % n]; const e = nrm([q[0] - p[0], 0, q[1] - p[1]]); const s = outward ? 1 : -1; return [e[2] * sgn * s, e[0] * -sgn * s]; });
    const vn = (i, e) => { const a = en[(i + n - 1) % n], b = en[i % n]; const c = a[0] * b[0] + a[1] * b[1]; if (c < 0.82) return en[e]; const m = [a[0] + b[0], a[1] + b[1]]; const l = Math.hypot(m[0], m[1]) || 1; return [m[0] / l, m[1] / l]; };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, p = P[i], q = P[j], na = vn(i, i), nb = vn(j, i);
      const A = [p[0], y0, p[1], na[0], 0, na[1]], B = [q[0], y0, q[1], nb[0], 0, nb[1]], C = [q[0], y1, q[1], nb[0], 0, nb[1]], E = [p[0], y1, p[1], na[0], 0, na[1]];
      out.push(...A, ...B, ...C, ...A, ...C, ...E);
    }
    return out;
  }
  function slab(P, y0, y1) { return [...capPoly(P, y1, true), ...capPoly(P, y0, false), ...wallPoly(P, y0, y1, true)]; }
  function grandOutline() {
    const ctrl = [[0.76, -0.20], [0.76, -0.50], [0.72, -0.78], [0.55, -1.04], [0.36, -1.30], [0.24, -1.56], [0.14, -1.80], [-0.03, -2.01], [-0.33, -2.10], [-0.61, -2.03], [-0.76, -1.84]];
    const pts = [[-0.76, -0.20]];
    for (let i = 0; i < ctrl.length - 1; i++) {
      const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
      for (let s = 0; s < 10; s++) {
        const t = s / 10, t2 = t * t, t3 = t2 * t;
        pts.push([0, 1].map(c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
      }
    }
    pts.push(ctrl[ctrl.length - 1]);
    return pts;
  }
  // 세로선 x에서 다각형 경계의 가장 뒤쪽(z 최소) 지점
  function backZAt(P, x) {
    let z = null;
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
      const t = (x - a[0]) / (b[0] - a[0]), zz = a[1] + (b[1] - a[1]) * t;
      if (z === null || zz < z) z = zz;
    }
    return z;
  }

  // ---- 이어진 피부 표면(링을 잇는 튜브) ----
  // 링 = { p: 중심, x/y: 단면 축, w: 가로 반지름, top: 위쪽(손등) 반지름, h: 아래 반지름, fb: 아래 납작함, tint: 붉은 기 }
  function loftLayout(specs) {
    let vtx = 0; const idx = [], parts = [];
    for (const sp of specs) {
      const base = vtx;
      for (let i = 0; i < sp.rings - 1; i++) for (let j = 0; j < sp.segs; j++) {
        const a = base + i * sp.segs + j, b = base + i * sp.segs + (j + 1) % sp.segs, c = a + sp.segs, d = b + sp.segs;
        idx.push(a, c, d, a, d, b);
      }
      parts.push({ base, rings: sp.rings, segs: sp.segs }); vtx += sp.rings * sp.segs;
    }
    return { parts, vtx, idx: new Uint16Array(idx) };
  }
  const CS = [], SN = [];
  for (const n of [12, 18]) { CS[n] = []; SN[n] = []; for (let j = 0; j < n; j++) { CS[n].push(Math.cos(j / n * Math.PI * 2)); SN[n].push(Math.sin(j / n * Math.PI * 2)); } }
  function loftFill(data, part, rings) {
    const { base, segs } = part, cs = CS[segs], sn = SN[segs], nr = rings.length;
    for (let i = 0; i < nr; i++) {
      const R = rings[i];
      for (let j = 0; j < segs; j++) {
        const lx = cs[j] * R.w, ly = sn[j] > 0 ? sn[j] * R.top : sn[j] * R.h * R.fb;
        const o = (base + i * segs + j) * 7;
        data[o] = R.p[0] + R.x[0] * lx + R.y[0] * ly; data[o + 1] = R.p[1] + R.x[1] * lx + R.y[1] * ly; data[o + 2] = R.p[2] + R.x[2] * lx + R.y[2] * ly;
        data[o + 6] = R.tint || 0;
      }
    }
    const P = (i, j) => { const o = (base + i * segs + ((j + segs) % segs)) * 7; return [data[o], data[o + 1], data[o + 2]]; };
    for (let i = 0; i < nr; i++) for (let j = 0; j < segs; j++) {
      const a = sub(P(i, j + 1), P(i, j - 1)), l = sub(P(Math.min(nr - 1, i + 1), j), P(Math.max(0, i - 1), j));
      let n = cross(l, a);
      const c = rings[i].p, pv = P(i, j);
      if (Math.hypot(n[0], n[1], n[2]) < 1e-12) n = sub(pv, rings[Math.max(0, i - 1)].p);
      if (dot(n, sub(pv, c)) < 0 && i < nr - 1) n = sc(n, -1);
      if (i === nr - 1) n = sub(pv, rings[i - 1].p);
      n = nrm(n);
      const o = (base + i * segs + j) * 7;
      data[o + 3] = n[0]; data[o + 4] = n[1]; data[o + 5] = n[2];
    }
  }
  const crv = (p0, p1, p2, p3, t) => { const t2 = t * t, t3 = t2 * t; return [0, 1, 2].map(c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)); };
  // 손가락(또는 엄지): 점 5개(손바닥 속, 손마디, 마디1, 마디2, 끝), 마디별 손등 방향 4개, 점별 반지름 5개
  const CHAIN_N = 20, CAP_Q = [0.42, 0.72, 0.9, 0.98, 1.0], START_Q = [1.0, 0.8, 0.45];
  function chainRings(Pt, ups, radii, bumps) {
    const at = u => { const i = Math.min(3, Math.floor(u)), t = u - i; return crv(Pt[Math.max(0, i - 1)], Pt[i], Pt[i + 1], Pt[Math.min(4, i + 2)], t); };
    const rings = [];
    const t0v = nrm(sub(at(0.05), Pt[0]));
    for (let k = 0; k < CHAIN_N; k++) {
      const u = k / (CHAIN_N - 1) * 4, p = at(u);
      const tan = nrm(sub(at(Math.min(4, u + 0.03)), at(Math.max(0, u - 0.03))));
      const si = Math.min(3, Math.floor(u)), fr = u - si;
      const upv = nrm(lerp3(ups[si], ups[Math.min(3, si + 1)], fr * fr));
      const y = nrm(sub(upv, sc(tan, dot(upv, tan)))), x = cross(y, tan);
      const ri = Math.min(3, Math.floor(u)), r = radii[ri] + (radii[ri + 1] - radii[ri]) * (u - ri);
      const bump = bumps[0] * Math.exp(-(((u - 1) / 0.3) ** 2)) + bumps[1] * Math.exp(-(((u - 2) / 0.26) ** 2)) + bumps[2] * Math.exp(-(((u - 3) / 0.22) ** 2));
      // 마디 사이는 살짝 잘록하게, 마디는 손등 쪽으로 볼록하게
      const waist = 1 - 0.05 * Math.sin(Math.PI * (u % 1)) * (u > 1 ? 1 : 0);
      rings.push({ p, x, y, w: r * 1.10 * waist * (1 + bump * 0.3), top: r * 0.90 * (1 + bump), h: r * 0.92 * waist, fb: u > 3 ? 0.76 : 0.9, tint: Math.min(1, bump * 2.4 + (u > 3.1 ? (u - 3.1) * 0.9 : 0)) });
    }
    const first = rings[0];
    const head = START_Q.map(q => { const k = Math.sqrt(Math.max(0, 1 - q * q)); return { p: add(Pt[0], sc(t0v, -radii[0] * q * 0.9)), x: first.x, y: first.y, w: first.w * k, top: first.top * k, h: first.h * k, fb: first.fb, tint: 0 }; });
    rings.unshift(...head);
    const last = rings[rings.length - 1], tan = nrm(sub(Pt[4], at(3.85)));
    for (const q of CAP_Q) {
      const k = Math.sqrt(Math.max(0, 1 - q * q));
      rings.push({ p: add(Pt[4], sc(tan, radii[4] * q * 0.95)), x: last.x, y: last.y, w: last.w * k, top: last.top * k, h: last.h * k, fb: last.fb, tint: 0.75 });
    }
    return rings;
  }

  // ---- 셰이더 ----
  const NL = 16;
  const MESH_VS = `#version 300 es
  layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal; layout(location=2) in float aTint;
  uniform mat4 uVP; uniform mat4 uModel; uniform mat3 uNormal;
  out vec3 vW; out vec3 vN; out vec3 vL; out float vTint;
  void main(){ vec4 w = uModel * vec4(aPos, 1.0); vW = w.xyz; vN = uNormal * aNormal; vL = aPos; vTint = aTint; gl_Position = uVP * w; }`;
  const MESH_FS = `#version 300 es
  precision highp float;
  in vec3 vW; in vec3 vN; in vec3 vL; in float vTint;
  out vec4 o;
  #define NL ${NL}
  uniform vec3 uEye; uniform int uMode; uniform vec3 uAlbedo; uniform vec3 uEmit; uniform float uSpec; uniform float uGloss;
  uniform vec4 uLP[NL]; uniform vec3 uLC[NL]; uniform int uNL;
  uniform vec3 uSpotP; uniform vec3 uSpotD; uniform vec3 uSpotC; uniform vec2 uSpotCone;
  uniform vec3 uSpot2P; uniform vec3 uSpot2D; uniform vec3 uSpot2C; uniform vec4 uSpot2Cone; uniform vec3 uSpot2Core;
  uniform vec3 uDirL; uniform vec3 uDirC; uniform vec3 uAmbUp; uniform vec3 uAmbDn;
  uniform vec3 uFadeC; uniform sampler2D uTex;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void addLight(vec3 L, vec3 C, vec3 N, vec3 V, float wrap, float gloss, inout vec3 diff, inout vec3 spc){
    float nl = dot(N, L);
    diff += C * max(0.0, (nl + wrap) / (1.0 + wrap));
    if (nl > 0.0) { vec3 H = normalize(L + V); spc += C * pow(max(dot(N, H), 0.0), gloss) * (gloss + 8.0) / 25.13 * nl; }
  }
  void main(){
    vec3 N = normalize(vN), V = normalize(uEye - vW);
    if (dot(N, V) < 0.0) N = -N;
    vec3 alb = uAlbedo, emit = uEmit; float spec = uSpec, gloss = uGloss, wrap = 0.0, metal = 0.0, alpha = 1.0;
    if (uMode == 1) { wrap = 0.55; alb = mix(alb, alb * vec3(1.16, 0.74, 0.68), clamp(vTint, 0.0, 1.0)); }
    if (uMode == 4) { metal = 1.0; alb *= 0.82 + 0.3 * hash(vec2(floor(vW.x * 700.0), floor(vW.z * 30.0))); }
    if (uMode == 5) metal = 1.0;
    if (uMode == 2 || uMode == 3) {
      float fz = smoothstep(-0.14, -0.005, vL.z);
      emit *= 0.32 + 1.05 * fz * fz;
      float g = clamp(max(emit.r, max(emit.g, emit.b)) * 1.6, 0.0, 0.95);
      alb *= 1.0 - g; spec *= 1.0 - g * 0.6;
    }
    if (uMode == 7) {
      vec2 q = vL.xy + 0.5; float pg = step(0.5, q.x); vec2 pq = vec2(fract(q.x * 2.0), q.y); float ink = 0.0;
      if (pq.x > 0.08 && pq.x < 0.92 && pq.y > 0.07 && pq.y < 0.86) {
        float sy = (0.86 - pq.y) / 0.79 * 6.0, ln = fract(sy) * 10.0;
        if (ln < 4.25) ink = max(ink, smoothstep(0.12, 0.0, abs(fract(ln + 0.5) - 0.5)));
        float cx = floor(pq.x * 22.0), hs = hash(vec2(cx, floor(sy)) + pg * 13.0);
        if (hs > 0.3) { float ny = floor(hs * 9.0) * 0.5; vec2 dd = vec2((fract(pq.x * 22.0) - 0.5) * 2.2, (ln - ny) * 0.9); ink = max(ink, smoothstep(0.7, 0.45, length(dd))); }
      }
      alb *= 1.0 - ink * 0.85;
    }
    if (uMode == 9) { vec4 t = texture(uTex, vL.xy + 0.5); alpha = t.a; if (alpha < 0.02) discard; metal = 1.0; }
    if (uMode == 10) alb *= 0.8 + 0.4 * hash(vec2(floor(vW.x * 5.0), 0.0));
    vec3 diff = vec3(0.0), spc = vec3(0.0);
    { vec3 Ld = normalize(uDirL); diff += uDirC * max(0.0, (dot(N, Ld) + wrap) / (1.0 + wrap)); }
    vec3 Ls = uSpotP - vW; float ds = length(Ls); Ls /= ds;
    float cone = smoothstep(uSpotCone.y, uSpotCone.x, dot(-Ls, uSpotD));
    addLight(Ls, uSpotC * cone / (1.0 + ds * ds * 2.2), N, V, wrap, gloss, diff, spc);
    vec3 L2 = uSpot2P - vW; float d2 = length(L2); L2 /= d2;
    // 보면대 아래(건반·건반 뚜껑)로는 빛이 내려가지 않게 가린다
    // 악보 전체를 덮는 은은한 빛 + 가운데를 또렷하게 비추는 좁은 심지
    float c2 = dot(-L2, uSpot2D), gate = smoothstep(0.078, 0.11, vW.y);
    vec3 s2 = uSpot2C * smoothstep(uSpot2Cone.y, uSpot2Cone.x, c2) + uSpot2Core * smoothstep(uSpot2Cone.w, uSpot2Cone.z, c2);
    addLight(L2, s2 * gate / (1.0 + d2 * d2 * 0.3), N, V, wrap, gloss, diff, spc);
    vec3 kd = vec3(0.0), kt = vec3(0.0);
    for (int i = 0; i < NL; i++) {
      if (i >= uNL) break;
      vec3 L = uLP[i].xyz - vW; float d = length(L); L /= max(d, 1e-4);
      float r = uLP[i].w; vec3 C = uLC[i] / (1.0 + d * d / (r * r));
      if (uMode == 0) C *= 0.5;   // 검은 칠에 비친 건반 빛은 은은하게
      vec3 d0 = diff; addLight(L, C, N, V, wrap, gloss, diff, spc); kd += diff - d0;
      // 손가락처럼 얇은 피부는 아래에서 오는 빛이 붉게 비쳐 나온다
      if (uMode == 1) kt += C * (max(0.0, -dot(N, L)) * 0.35 + pow(max(0.0, dot(V, -L)), 3.0) * 0.45);
    }
    vec3 amb = mix(uAmbDn, uAmbUp, N.y * 0.5 + 0.5);
    vec3 specTint = metal > 0.5 ? alb : vec3(1.0);
    vec3 col = alb * (amb + diff) * (metal > 0.5 ? 0.3 : 1.0) + spc * spec * specTint;
    float fr = pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 R = reflect(-V, N);
    vec3 env = mix(vec3(0.002, 0.002, 0.003), vec3(0.022, 0.024, 0.032), smoothstep(-0.2, 0.9, R.y));
    col += env * (0.04 + 0.96 * fr) * spec * specTint;
    if (uMode == 1) {
      float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
      col += alb * vec3(0.22, 0.06, 0.04) * (length(kd) * 0.4 + length(diff - kd) * 0.25) + kd * alb * rim * 0.4;
      col += kt * alb * vec3(1.0, 0.40, 0.26) * (0.12 + vTint * 0.75);
      col += (amb + diff) * rim * vec3(0.05, 0.04, 0.04);
    }
    if (uMode == 6) col += alb * (amb + diff) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * 2.0;
    if (uMode == 9) emit += alb * 0.02;
    float fd = length(vW - uFadeC);
    col *= exp(-max(0.0, fd - 1.25) * 1.0);
    o = vec4(col + emit, alpha);
  }`;
  const POST_VS = `#version 300 es
  layout(location=0) in vec2 aPos; out vec2 vUv;
  void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;
  const BRIGHT_FS = `#version 300 es
  precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThr;
  void main(){
    vec3 c = (texture(uSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture(uSrc, vUv + uTexel * vec2(0.5, -0.5)).rgb + texture(uSrc, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture(uSrc, vUv + uTexel * vec2(0.5, 0.5)).rgb) * 0.25;
    float l = max(c.r, max(c.g, c.b)); o = vec4(c * max(l - uThr, 0.0) / max(l, 1e-4), 1.0);
  }`;
  const DOWN_FS = `#version 300 es
  precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uTexel;
  void main(){ o = vec4((texture(uSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture(uSrc, vUv + uTexel * vec2(0.5, -0.5)).rgb + texture(uSrc, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture(uSrc, vUv + uTexel * vec2(0.5, 0.5)).rgb) * 0.25, 1.0); }`;
  const BLUR_FS = `#version 300 es
  precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uDir;
  void main(){
    vec3 c = texture(uSrc, vUv).rgb * 0.2270;
    c += (texture(uSrc, vUv + uDir * 1.3846).rgb + texture(uSrc, vUv - uDir * 1.3846).rgb) * 0.3162;
    c += (texture(uSrc, vUv + uDir * 3.2308).rgb + texture(uSrc, vUv - uDir * 3.2308).rgb) * 0.0703;
    o = vec4(c, 1.0);
  }`;
  const COMP_FS = `#version 300 es
  precision highp float; in vec2 vUv; out vec4 o;
  uniform sampler2D uScene; uniform sampler2D uB1; uniform sampler2D uB2; uniform sampler2D uB3; uniform vec2 uRes; uniform float uTime; uniform float uBloom;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){
    vec3 c = texture(uScene, vUv).rgb;
    vec3 b = texture(uB1, vUv).rgb * 0.55 + texture(uB2, vUv).rgb * 0.75 + texture(uB3, vUv).rgb * 0.95;
    c += b * uBloom;
    c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
    vec2 q = vUv - 0.5; q.x *= uRes.x / max(uRes.y, 1.0);
    c *= mix(0.42, 1.0, smoothstep(1.0, 0.22, length(q)));
    c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
    c += (hash(vUv * uRes + fract(uTime * 7.1) * 97.0) - 0.5) * (2.5 / 255.0);
    o = vec4(c, 1.0);
  }`;
  function compile(gl, vs, fs) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const cache = {};
    return { p, u: name => (name in cache ? cache[name] : (cache[name] = gl.getUniformLocation(p, name))) };
  }

  // ---- 재질 ----
  const MAT = {
    lacquer: { mode: 0, albedo: [0.006, 0.006, 0.007], spec: 1.0, gloss: 280 },
    lacquerSoft: { mode: 0, albedo: [0.008, 0.008, 0.009], spec: 0.7, gloss: 120 },
    ivory: { mode: 2, albedo: [0.80, 0.77, 0.70], spec: 0.35, gloss: 90 },
    ebony: { mode: 3, albedo: [0.012, 0.012, 0.013], spec: 0.8, gloss: 150 },
    felt: { mode: 8, albedo: [0.20, 0.012, 0.018], spec: 0.0, gloss: 4 },
    damper: { mode: 8, albedo: [0.025, 0.025, 0.028], spec: 0.05, gloss: 8 },
    gold: { mode: 4, albedo: [0.86, 0.62, 0.27], spec: 1.0, gloss: 50 },
    steel: { mode: 5, albedo: [0.62, 0.62, 0.65], spec: 1.0, gloss: 140 },
    copper: { mode: 5, albedo: [0.80, 0.42, 0.20], spec: 1.0, gloss: 90 },
    paper: { mode: 7, albedo: [0.34, 0.33, 0.29], spec: 0.04, gloss: 10 },
    floor: { mode: 10, albedo: [0.020, 0.015, 0.012], spec: 0.35, gloss: 50 },
    decal: { mode: 9, albedo: [0.92, 0.70, 0.32], spec: 1.0, gloss: 60 },
    skin: { mode: 1, albedo: [0.52, 0.33, 0.25], spec: 0.16, gloss: 20 },
    nail: { mode: 1, albedo: [0.80, 0.60, 0.56], spec: 0.55, gloss: 80 },
    sleeve: { mode: 6, albedo: [0.014, 0.014, 0.019], spec: 0.05, gloss: 10 },
    shoe: { mode: 0, albedo: [0.012, 0.009, 0.008], spec: 0.85, gloss: 140 },
    sole: { mode: 6, albedo: [0.020, 0.012, 0.008], spec: 0.15, gloss: 20 },
    trousers: { mode: 6, albedo: [0.020, 0.021, 0.026], spec: 0.08, gloss: 14 },
  };

  function create(gl, host = {}) {
    const mesh = compile(gl, MESH_VS, MESH_FS);
    const bright = compile(gl, POST_VS, BRIGHT_FS), down = compile(gl, POST_VS, DOWN_FS), blur = compile(gl, POST_VS, BLUR_FS), comp = compile(gl, POST_VS, COMP_FS);
    const upload = data => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindVertexArray(null);
      return { vao, count: data.length / 6, first: 0 };
    };
    const triVao = gl.createVertexArray(); gl.bindVertexArray(triVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // ---- 건반(한 버퍼에 모아 두고 건반마다 범위로 그린다) ----
    const keyData = [], keyRange = [];
    for (let m = 21; m <= 108; m++) {
      const k = KEYS[m], first = keyData.length / 6;
      if (k.white) {
        keyData.push(...xform(roundedBox(KW - KGAP, WTH, WFRONT + 0.004, 0.0016, 3), T(k.x, -WTH / 2, -WFRONT / 2 - 0.002)));
        const bl = WL - WFRONT;
        keyData.push(...xform(roundedBox(k.x1 - k.x0, WTH - 0.0004, bl, 0.0009, 2), T((k.x0 + k.x1) / 2, -WTH / 2 - 0.0002, -WFRONT - bl / 2)));
      } else {
        const sy = BH + 0.010;
        const g = roundedBox(BWB, sy, BL, 0.0018, 3, p => {
          const ty = (p[1] + sy / 2) / sy;
          const out = [p[0] * (1 - ty * (1 - BWT / BWB)), p[1], p[2]];
          if (p[2] > BL / 2 - 0.013 && ty > 0.5) out[1] -= (p[2] - (BL / 2 - 0.013)) / 0.013 * 0.0035 * (ty - 0.5) * 2;
          return out;
        });
        keyData.push(...xform(g, T(k.x, (BH - 0.010) / 2, BFRONT - BL / 2)));
      }
      keyRange[m] = { first, count: keyData.length / 6 - first };
    }
    const keyGeo = upload(keyData);

    // ---- 그랜드 피아노 ----
    const statics = [];
    const addStatic = (mat, data, model) => { if (data.length) statics.push({ g: upload(data), mat, model: model || I4() }); };
    const lac = [], lacSoft = [], gold = [], steel = [], copper = [], damp = [], felt = [], floor = [];
    const push = (arr, data, m) => { const d = m ? xform(data, m) : data; for (let i = 0; i < d.length; i++) arr.push(d[i]); };
    const outline = grandOutline();
    const inner = offsetPoly(outline, 0.045);
    // 림(옆판)
    push(lac, wallPoly(outline, -0.30, 0.075, true));
    push(lac, wallPoly(inner, -0.02, 0.075, false));
    for (let i = 0; i < outline.length; i++) {
      const j = (i + 1) % outline.length, a = outline[i], b = outline[j], c = inner[j], d = inner[i];
      lac.push(a[0], 0.075, a[1], 0, 1, 0, b[0], 0.075, b[1], 0, 1, 0, c[0], 0.075, c[1], 0, 1, 0, a[0], 0.075, a[1], 0, 1, 0, c[0], 0.075, c[1], 0, 1, 0, d[0], 0.075, d[1], 0, 1, 0);
    }
    // 건반 덮개 아래(액션 덮개)와 프레임(금빛 철골), 현, 댐퍼
    const ZF = -0.47;
    push(lacSoft, capPoly(clipZ(inner, ZF, false), 0.072, true));
    const plate = clipZ(inner, ZF, true);
    push(gold, capPoly(plate, 0.004, true));
    push(gold, roundedBox(1.40, 0.026, 0.05, 0.006, 2), T(0, 0.012, ZF - 0.02));
    for (const [x0, z0, x1, z1] of [[-0.55, ZF - 0.04, -0.62, -1.70], [-0.18, ZF - 0.04, -0.05, -1.80], [0.18, ZF - 0.04, 0.22, -1.40], [0.50, ZF - 0.04, 0.42, -1.10]]) {
      const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(x1 - x0, z1 - z0);
      push(gold, roundedBox(0.035, 0.03, len, 0.008, 2), chain(T((x0 + x1) / 2, 0.018, (z0 + z1) / 2), RY(ang)));
    }
    for (let x = -0.66; x <= 0.661; x += 0.0145) {
      const zb = backZAt(plate, x); if (zb === null) continue;
      const z0 = ZF - 0.05, z1 = zb + 0.05; if (z1 > z0 - 0.1) continue;
      const len = z0 - z1, bass = x < -0.30;
      push(bass ? copper : steel, roundedBox(bass ? 0.0022 : 0.0012, bass ? 0.0022 : 0.0012, len, 0.0005, 1), T(x + (bass ? 0.02 : 0), 0.034, (z0 + z1) / 2));
    }
    for (let x = -0.62; x <= 0.36; x += 0.0205) push(damp, roundedBox(0.014, 0.022, 0.045, 0.003, 2), T(x, 0.048, ZF - 0.10));
    // 키 슬립, 양옆 치크 블록, 건반 뒤 붉은 펠트, 이름판, 접힌 건반 뚜껑
    push(lac, roundedBox(1.395, 0.052, 0.024, 0.004, 3), T(0, -0.032, 0.015));
    for (const s of [-1, 1]) push(lac, roundedBox(0.078, 0.097, 0.218, 0.009, 3), T(s * (0.611 + 0.041), -0.0125, -0.096));
    push(felt, roundedBox(1.222, 0.008, 0.006, 0.002, 1), T(0, 0.001, -0.1535));
    push(lac, roundedBox(1.226, 0.054, 0.008, 0.002, 2), T(0, 0.024, -0.1605));
    push(lac, roundedBox(1.30, 0.012, 0.058, 0.004, 2), chain(T(0, 0.066, -0.184), RX(38 * Math.PI / 180)));
    push(lacSoft, roundedBox(1.52, 0.03, 0.27, 0.01, 2), T(0, 0.06, -0.335));
    // 보면대
    const deskM = chain(T(0, 0.092, -0.300), RX(-17 * Math.PI / 180));
    push(lac, roundedBox(0.86, 0.300, 0.016, 0.004, 2), chain(deskM, T(0, 0.150, -0.008)));
    push(lac, roundedBox(0.86, 0.020, 0.042, 0.004, 2), chain(deskM, T(0, 0.008, 0.016)));
    push(lacSoft, roundedBox(0.70, 0.05, 0.03, 0.006, 2), T(0, 0.085, -0.33));
    // 뚜껑(왼쪽 직선 변에 경첩, 오른쪽이 들린다)과 받침대
    const LID_ANG = 36 * Math.PI / 180, lidPivot = [-0.76, 0.077];
    const lidM = chain(T(lidPivot[0], lidPivot[1], 0), RZ(LID_ANG), T(-lidPivot[0], -lidPivot[1], 0));
    push(lac, slab(clipZ(outline, ZF, true), 0.077, 0.099), lidM);
    const propBase = [0.60, 0.075, -1.12];
    const lidPt = tp(lidM, 0.66, 0.077, -1.12);
    {
      const dvec = sub(lidPt, propBase), len = Math.hypot(...dvec), z = nrm(sc(dvec, -1));
      const y = nrm(cross(z, [1, 0, 0])), x = cross(y, z);
      push(lacSoft, capsule(len, 0.011, 0.009, 12, 3), basis(lidPt, x, y, z));
    }
    // 페달 라이어(건반 아래 두 기둥 · 페달 상자). 페달 세 개(왼쪽 소프트 · 가운데 소스테누토 · 오른쪽 서스테인)는 매 프레임 따로 그린다.
    for (const sx of [-1, 1]) push(lac, roundedBox(0.03, 0.34, 0.035, 0.008, 2), T(sx * 0.085, PEDAL_Y + 0.20, PEDAL_Z - 0.02));
    push(lac, roundedBox(0.27, 0.055, 0.08, 0.01, 2), T(0, PEDAL_Y + 0.005, PEDAL_Z - 0.03));
    push(lac, roundedBox(0.24, 0.02, 0.05, 0.006, 2), T(0, -0.31, PEDAL_Z - 0.02));
    // 바닥
    push(floor, [-4, 0, -4, 0, 1, 0, 4, 0, -4, 0, 1, 0, 4, 0, 4, 0, 1, 0, -4, 0, -4, 0, 1, 0, 4, 0, 4, 0, 1, 0, -4, 0, 4, 0, 1, 0], T(0, -0.72, -1));
    addStatic(MAT.lacquer, lac); addStatic(MAT.lacquerSoft, lacSoft); addStatic(MAT.gold, gold); addStatic(MAT.steel, steel);
    addStatic(MAT.copper, copper); addStatic(MAT.damper, damp); addStatic(MAT.felt, felt); addStatic(MAT.floor, floor);
    const quad = upload(quadXY());
    const paperModel = chain(deskM, T(0, 0.165, 0.002), S(0.46, 0.30, 1));
    // 이름판의 금박 글자
    const decalTex = gl.createTexture();
    {
      const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 128;
      const cx = cv.getContext("2d");
      cx.fillStyle = "#fff"; cx.textAlign = "center"; cx.textBaseline = "middle";
      cx.font = "italic 600 92px Georgia, 'Times New Roman', serif";
      cx.fillText("MobiBard", 512, 68);
      gl.bindTexture(gl.TEXTURE_2D, decalTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    const decalModel = chain(T(0, 0.026, -0.1563), S(0.20, 0.025, 1));

    // ---- 손: 피부는 매 프레임 이어진 표면으로 다시 만들고(아래 handGeo), 손톱·소매만 고정 도형 ----
    const nailGeo = upload(roundedBox(1, 1, 1, 0.3, 3));
    const FOREARM = 0.27;
    const HAND_LAYOUT = loftLayout([{ rings: 21, segs: 18 }, ...[0, 1, 2, 3, 4].map(() => ({ rings: START_Q.length + CHAIN_N + CAP_Q.length, segs: 12 }))]);
    const handGeo = [0, 1].map(() => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const data = new Float32Array(HAND_LAYOUT.vtx * 7);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, HAND_LAYOUT.idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, buf, data, count: HAND_LAYOUT.idx.length, indexed: true };
    });
    const sleeveGeo = upload(capsule(0.16, 0.050, 0.046, 18, 4, 1.15));
    // 페달(놋쇠 막대)과 발(구두 · 정강이)
    const pedalGeo = upload(roundedBox(0.026, 0.012, PEDAL_LEN, 0.005, 2));
    const shoeGeo = upload(shoeUpperData()), soleGeo = upload(shoeSoleData());
    // 바지: 정강이(밑단이 구두 위로 살짝 퍼진다 → 종아리 → 무릎), 무릎, 허벅지(무릎 → 의자 위 엉덩이)
    const shinGeo = upload(tubeData([[0, 0.056, 0.050], [0.08, 0.050, 0.046], [0.45, 0.052, 0.050], [0.78, 0.058, 0.056], [1, 0.060, 0.058]]));
    const kneeGeo = upload(tubeData([[0, 0.010, 0.010], [0.18, 0.052, 0.050], [0.5, 0.064, 0.062], [0.82, 0.060, 0.058], [1, 0.012, 0.012]], 18, 12));
    const thighGeo = upload(tubeData([[0, 0.062, 0.058], [0.35, 0.072, 0.064], [0.8, 0.086, 0.072], [1, 0.090, 0.074]]));
    const cuffGeo = upload(capsule(0.012, 0.048, 0.048, 18, 3, 1.15));

    // ---- 상태 ----
    let plan = buildPlan([]);
    let width = 1, height = 1, orbit = { yaw: 0, pitch: 0, zoom: 1 };
    const cam = { fx: 0, lean: 0, init: false };
    const ik = [0, 1].map(() => [0, 1, 2, 3, 4].map(() => [0.4, 0.9]));
    let fb = null;
    const ZERO3 = [0, 0, 0];
    const partRgb = part => (typeof host.partColor === "function" ? host.partColor(part) : [0.4, 0.75, 1.0]);

    // 페달: 파일 기록 또는 연주 규칙으로 정한 구간(renderer · pedal-plan.js). 규칙으로 정했을 때는
    // 손이 옮겨 가며 일찍 뗀 건반의 소리도 페달이 잇도록 그 구간을 더한다(그래도 남는 것은 표현적 허용).
    let pedal = { source: "none", sustain: [], sostenuto: [], soft: [] };
    function setNotes(list, pedalPlan = null) {
      plan = buildPlan(Array.isArray(list) ? list : []);
      pedal = { source: pedalPlan?.source || "none", sustain: (pedalPlan?.sustain || []).slice(), sostenuto: (pedalPlan?.sostenuto || []).slice(), soft: (pedalPlan?.soft || []).slice() };
      if (pedal.source !== "file") {
        const need = [];
        for (const list2 of plan.byKey.values()) for (const st of list2) if ((st.sound || st.end) > st.end + 0.08) need.push([Math.max(st.start + 0.05, st.end - 0.04), st.sound]);
        const merge = window.MobiTheaterPedal?.mergeIntervals;
        pedal.sustain = merge ? merge([...pedal.sustain, ...need]) : pedal.sustain;
      }
      cam.init = false;
      for (const h of ik) for (const s of h) { s[0] = 0.4; s[1] = 0.9; }
    }
    function layout(w, h, o) {
      width = Math.max(1, w | 0); height = Math.max(1, h | 0);
      if (o) orbit = o;
      if (!fb || fb.w !== width || fb.h !== height) setupFbo(width, height);
    }

    // ---- 화면 뒤 버퍼(멀티샘플 → 장면 텍스처 → 빛 번짐) ----
    function setupFbo(w, h) {
      if (fb) {
        for (const t of fb.textures) gl.deleteTexture(t);
        for (const f of fb.fbos) gl.deleteFramebuffer(f);
        for (const r of fb.rbs) gl.deleteRenderbuffer(r);
      }
      const attempt = hdr => {
        const IF = hdr ? gl.RGBA16F : gl.RGBA8, TY = hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
        const textures = [], fbos = [], rbs = [];
        const tex = (tw, th) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, IF, tw, th, 0, gl.RGBA, TY, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); textures.push(t); return t; };
        const fbo = t => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); fbos.push(f); return f; };
        const complete = () => gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        const sceneTex = tex(w, h), scene = fbo(sceneTex);
        if (!complete()) return { fail: true, textures, fbos, rbs };
        let ms = null, samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
        if (samples > 1) {
          ms = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, ms); fbos.push(ms);
          const c = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, c); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, IF, w, h); rbs.push(c);
          const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h); rbs.push(d);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
          if (!complete()) ms = null;
        }
        if (!ms) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, scene);
          const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); rbs.push(d);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
          if (!complete()) return { fail: true, textures, fbos, rbs };
        }
        const levels = [2, 4, 8].map(div => {
          const lw = Math.max(1, Math.round(w / div)), lh = Math.max(1, Math.round(h / div));
          const ta = tex(lw, lh), tb = tex(lw, lh);
          return { w: lw, h: lh, ta, tb, a: fbo(ta), b: fbo(tb) };
        });
        return { w, h, hdr, ms, scene, sceneTex, levels, textures, fbos, rbs };
      };
      const hdrOk = Boolean(gl.getExtension("EXT_color_buffer_float"));
      let r = hdrOk ? attempt(true) : { fail: true, textures: [], fbos: [], rbs: [] };
      if (r.fail) {
        for (const t of r.textures) gl.deleteTexture(t); for (const f of r.fbos) gl.deleteFramebuffer(f); for (const x of r.rbs) gl.deleteRenderbuffer(x);
        r = attempt(false);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      fb = r.fail ? null : r;
      if (fb) fb.w = w, fb.h = h;
    }

    // ---- 시간 → 손 위치 ----
    function poseAt(H, t) {
      const P = H.poses;
      let a = 0, b = P.length - 1;
      while (a < b) { const m = (a + b + 1) >> 1; if (P[m].moveStart <= t) a = m; else b = m - 1; }
      const p = P[a];
      if (a > 0 && t < p.moveEnd) {
        const q = P[a - 1], u = clamp((t - p.moveStart) / Math.max(1e-3, p.moveEnd - p.moveStart), 0, 1);
        const e = u * u * u * (10 - 15 * u + 6 * u * u);          // 최소 저크: 부드럽게 출발해 부드럽게 내려앉는다
        const dist = Math.abs(p.x - q.x), k = Math.min(1, dist / 0.15), arc = Math.sin(Math.PI * u);
        return {
          x: q.x + (p.x - q.x) * e, z: q.z + (p.z - q.z) * e,
          lift: (dist < 0.012 ? 0.004 : 0.010 + 0.030 * k) * Math.pow(arc, 0.85),
          lead: Math.sin(Math.PI * Math.min(1, u * 1.15)) * k,     // 손목이 먼저 떠서 이끄는 정도
          dirX: Math.sign(p.x - q.x) * arc * k,
        };
      }
      return { x: p.x, z: p.z, lift: 0, lead: 0, dirX: 0 };
    }
    function restAt(H, t) {
      const A = H.active;
      if (!A || !A.length) return 1;
      let a = 0, b = A.length - 1, j = -1;
      while (a <= b) { const m = (a + b) >> 1; if (A[m][0] <= t) { j = m; a = m + 1; } else b = m - 1; }
      if (j >= 0 && t <= A[j][1]) return 0;
      const leave = j >= 0 ? ease((t - A[j][1] - 0.15) / REST_MOVE) : 1;      // 마지막 음 뒤 잠시 있다가 내려간다
      const back = j + 1 < A.length ? ease((A[j + 1][0] - t) / REST_MOVE) : 1;  // 다음 음 전에 다 올라와 있다
      return Math.min(leave, back);
    }
    const countIn = (arr, t0, t1) => {
      const lb = v => { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m] < v) a = m + 1; else b = m; } return a; };
      return lb(t1) - lb(t0);
    };
    // 건반의 눌림(0~1)과 빛(0~): 소리가 나는 순간 바닥에 닿고, 손을 떼면 올라온다.
    function keyStateAt(m, t) {
      const list = plan.byKey.get(m);
      if (!list) return null;
      let a = 0, b = list.length - 1, j = -1;
      while (a <= b) { const mid = (a + b) >> 1; if (list[mid].start - 0.02 <= t) { j = mid; a = mid + 1; } else b = mid - 1; }
      if (j < 0) return null;
      const s = list[j];
      let dip = 0, glow = 0;
      if (t <= s.end) dip = ease((t - (s.start - 0.02)) / 0.02);
      else dip = 1 - ease((t - s.end) / 0.06);
      if (t >= s.start) {
        const sEnd = Math.max(s.end, s.sound || s.end);
        const ge = 0.78 + 0.22 * Math.exp(-(Math.min(t, sEnd) - s.start) * 5);
        glow = (t <= sEnd ? ge : ge * Math.exp(-(t - sEnd) * 7)) * Math.min(1, (t - s.start) / 0.03 + 0.4);
      }
      if (dip <= 0 && glow < 0.01) return null;
      return { dip: Math.max(0, dip), glow, part: s.part };
    }

    // 평면 IK: 손가락 마디 각도(a = 손허리손가락 관절, b = 첫마디 관절, 끝마디 = b × k)
    function solvePlanar(L, k, d, h, st, aMin = 0.05, bMax = 1.75, aMax = 1.35) {
      // 시작값: 두 마디 팔로 본 해석해(끝 두 마디를 하나로 묶는다)
      const l1 = L[0], l2 = L.length === 3 ? L[1] + L[2] * 0.92 : L[1];
      const r = Math.min(Math.hypot(d, h), l1 + l2 - 1e-4), phi = Math.atan2(-h, d);
      const cb = clamp((r * r - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1);
      let b = clamp(Math.acos(cb) / (L.length === 3 ? 1 + k * 0.5 : 1), 0.04, bMax);
      let a = clamp(phi - Math.atan2(l2 * Math.sin(Math.acos(cb)), l1 + l2 * cb), aMin, aMax);
      for (let it = 0; it < 30; it++) {
        const t1 = a, t2 = a + b, t3 = a + b + k * b;
        const c1 = Math.cos(t1), s1 = Math.sin(t1), c2 = Math.cos(t2), s2 = Math.sin(t2);
        let x = L[0] * c1 + L[1] * c2, y = -(L[0] * s1 + L[1] * s2);
        let ja0 = -(L[0] * s1 + L[1] * s2), ja1 = -(L[0] * c1 + L[1] * c2), jb0 = -L[1] * s2, jb1 = -L[1] * c2;
        if (L.length === 3) {
          const c3 = Math.cos(t3), s3 = Math.sin(t3);
          x += L[2] * c3; y -= L[2] * s3; ja0 -= L[2] * s3; ja1 -= L[2] * c3; jb0 -= (1 + k) * L[2] * s3; jb1 -= (1 + k) * L[2] * c3;
        }
        const ex = d - x, ey = h - y;
        if (ex * ex + ey * ey < 1e-10) break;
        const lam = 2e-5, A = ja0 * ja0 + ja1 * ja1 + lam, B = ja0 * jb0 + ja1 * jb1, C = jb0 * jb0 + jb1 * jb1 + lam;
        const g0 = ja0 * ex + ja1 * ey, g1 = jb0 * ex + jb1 * ey, det = A * C - B * B;
        if (Math.abs(det) < 1e-16) break;
        let da = (C * g0 - B * g1) / det, db = (A * g1 - B * g0) / det;
        const mx = Math.max(Math.abs(da), Math.abs(db)); if (mx > 0.35) { da *= 0.35 / mx; db *= 0.35 / mx; }
        a = clamp(a + da, aMin, aMax); b = clamp(b + db, 0.04, bMax);
      }
      st[0] = a; st[1] = b;
      return L.length === 3 ? [a, a + b, a + b + k * b] : [a, a + b];
    }

    // 손 하나의 그릴 목록(손바닥·손가락 마디·손톱·팔)을 만든다.
    let dbgErr = null;
    const handPos = [[0, 0, 0], [0, 0, 0]];
    function buildHand(h, t, keyFrac, bodyX, out, xAdj = 0) {
      const H = plan.hands[h];
      const pose = poseAt(H, t);
      pose.x += xAdj;
      const sx = h ? 1 : -1;
      // 손가락별 타건 단계
      const ph = [];
      let drop = 0;
      for (let f = 0; f < 5; f++) {
        const list = H.fs[f];
        let a = 0, b = list.length - 1, j = -1;
        while (a <= b) { const m = (a + b) >> 1; if (list[m].start - 0.02 - list[m].app <= t) { j = m; a = m + 1; } else b = m - 1; }
        let info = { mode: "rest" };
        if (j >= 0) {
          const s = list[j], pressT = s.start - 0.02;
          if (t < pressT) info = { mode: "approach", s, u: (t - (pressT - s.app)) / s.app, prev: j > 0 ? list[j - 1] : null };
          else if (t <= s.end) info = { mode: "press", s };
          else if (t <= s.end + 0.09) info = { mode: "release", s, u: (t - s.end) / 0.09 };
          if (t >= s.start && t - s.start < 0.25) drop += Math.exp(-(t - s.start) * 22) * 0.0025;
        }
        ph.push(info);
      }
      const keyTip = (m, f) => {
        const K = KEYS[m];
        if (K.white) {
          // 검은건반을 함께 누르는 손은 앞으로 나가 있으므로 흰 건반도 더 안쪽(검은건반 사이)을 누른다
          const z = clamp(-0.042 - FDEPTH[f] + pose.z * 2.2, -0.128, -0.012);
          return [z < -0.052 ? (K.x0 + K.x1) / 2 : K.x, 0, z];
        }
        return [K.x, BH - 0.001, (f === 0 ? -0.064 : -0.086) + pose.z * 0.2];   // 엄지는 검은건반 앞쪽 끝을 누른다
      };
      // 세기 표현: 세게 칠 음 앞에서는 손목이 들렸다가(준비), 칠 때 팔 무게로 떨어지고 튕겨 오른다.
      // 약한 음은 건반 가까이에서 손끝만 쓴다. 손은 치는 손가락 쪽으로 살짝 기울어진다(회전 주법).
      let prep = 0, hit = 0, roll = 0, velAvg = 0, velN = 0;
      {
        const ss = H.ss || [];
        let lo = 0, hi = ss.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (ss[m].start < t - 0.4) lo = m + 1; else hi = m; }
        for (let i = lo; i < ss.length && ss[i].start < t + 0.25; i++) {
          const s = ss[i], v = s.vel || 0.66, dt0 = t - s.start;
          if (dt0 >= 0) {
            const imp = Math.pow(v, 1.4) * Math.exp(-dt0 * 11);
            hit += imp; roll += (s.f - 2) / 2 * imp;
            velAvg += v; velN++;
          } else if (dt0 > -0.22) {
            const u = (dt0 + 0.22) / 0.22;
            prep = Math.max(prep, Math.pow(v, 1.8) * Math.pow(Math.sin(Math.PI * u * 0.92), 1.4));
          }
        }
      }
      hit = Math.min(1.5, hit); roll = clamp(roll, -1, 1);
      const soft = velN ? 1 - velAvg / velN : 0.3;
      // 프레이즈 사이 숨: 잠깐 비는 동안 손이 살며시 떠오른다
      let breath = 0;
      if (H.gaps) for (const [g0, g1] of H.gaps) { if (t > g0 && t < g1) { breath = Math.min(1, (g1 - g0) / 1.2) * Math.pow(Math.sin(Math.PI * (t - g0) / (g1 - g0)), 1.3); break; } if (g0 > t) break; }
      const dynLift = 0.011 * prep - 0.0075 * hit + 0.016 * breath - 0.003 * soft;
      const dynPitch = -0.13 * prep + 0.07 * hit + 0.10 * breath - 0.16 * pose.lead;
      const dynRoll = -sx * 0.16 * roll;
      const dynYaw = -0.08 * pose.dirX;   // 이동하는 쪽으로 손끝이 살짝 먼저 돈다
      let wrist = [pose.x, 0.052 + pose.lift - drop + dynLift, 0.070 + pose.z];
      // 쉬는 구간: 건반에서 살짝 들어 올린 뒤 몸 쪽으로 빼며 무릎 위로 내린다.
      const away = restAt(H, t);
      if (away > 0) {
        const lap = [bodyX + sx * 0.15, -0.20, 0.33];
        const zb = ease(Math.min(1, away * 1.5)), yb = ease(Math.max(0, (away - 0.3) / 0.7));
        wrist = [wrist[0] + (lap[0] - wrist[0]) * ease(away), wrist[1] + (lap[1] - wrist[1]) * yb + 0.06 * Math.sin(Math.PI * clamp(away * 1.4, 0, 1)), wrist[2] + (lap[2] - wrist[2]) * zb];
      }
      const shoulder = lerp3([bodyX + sx * 0.19, -0.05, 0.40], [bodyX + sx * 0.22, -0.24, 0.62], away);
      let yawX = 0;
      const frameAt = w => {
        const dir = nrm(sub(shoulder, w));
        const yaw = Math.atan2(dir[0], dir[2]) * 0.7 + yawX;
        return { dir, M: chain(T(...w), RY(yaw + dynYaw * (1 - away)), RX(0.10 - 0.35 * away + dynPitch * (1 - away)), RZ(-sx * (0.10 + 0.5 * away) + dynRoll * (1 - away))) };
      };
      // 누르는 손가락이 모두 편안히 닿도록(손가락 길이의 85% 안) 손목을 건반 쪽으로 옮긴다.
      const reach = [];
      for (let f = 0; f < 5; f++) {
        const info = ph[f];
        if (info.mode !== "press") continue;
        const kt = keyTip(info.s.midi, f);
        if (f === 0) reach.push({ loc: THUMB.c, E: add(kt, [0, THUMB.r[4] * 0.9, 0]), L: 0.090, Lmin: 0.052, thumb: true });
        else { const Ls = FING[f].L[0] + FING[f].L[1] + FING[f].L[2]; reach.push({ loc: FING[f].k, E: add(kt, [0, FING[f].r[3] * 0.9, 0]), L: Ls * 0.86, Lmin: Ls * 0.54 }); }
      }
      let fr = frameAt(wrist);
      for (let it = 0; it < 24 && reach.length; it++) {
        // 닿지 않는 손가락마다 필요한 이동을 모아 평균만큼 옮긴다(한 손가락만 보고 옮기면 다른 손가락이 멀어진다).
        let mv = [0, 0, 0], n = 0, worstE = 0, torque = 0;
        const sd = nrm(td(fr.M, 1, 0, 0));
        for (const r of reach) {
          const K = tp(fr.M, sx * r.loc[0], r.loc[1], r.loc[2]), Dv = sub(r.E, K), e = Math.hypot(...Dv) - r.L;
          if (e > 0) { mv = add(mv, sc(nrm(Dv), e)); n++; worstE = Math.max(worstE, e); }
          const ec = r.Lmin - Math.hypot(...Dv);
          if (ec > 0) { mv = add(mv, sc(nrm(Dv), -ec * 0.7)); n++; worstE = Math.max(worstE, ec); }
          if (!r.thumb) {
            const fw = nrm(td(fr.M, 0, 0, -1)), lat = dot(Dv, sd), el = Math.abs(lat) - Math.max(0, dot(Dv, fw)) * (r.loc === FING[4].k ? 0.7 : 0.35) - 0.003;
            // 손끝이 손마디 바로 아래(또는 뒤)에 오면 손을 조금 뒤로 뺀다
            const ef = 0.034 - dot(Dv, fw);
            if (ef > 0) { mv = add(mv, sc(fw, -ef * 0.8)); n++; worstE = Math.max(worstE, ef); }
            if (el > 0) {
              mv = add(mv, sc(sd, Math.sign(lat) * el * 0.6)); n++; worstE = Math.max(worstE, el);
              // 바깥 손가락이 옆으로 멀면 손을 그쪽으로 조금 비튼다(넓은 화음에서 손이 돌아가듯)
              if (Math.abs(r.loc[0]) > 0.02) torque += Math.sign(lat) * el * Math.sign(sx * r.loc[0]);   // 바깥 손가락(검지·새끼)만 손을 비튼다
            }
          }
        }
        if (!n || worstE < 0.0015) break;
        if (torque) yawX = clamp(yawX - clamp(torque * 5, -0.12, 0.12) * sx, -0.4, 0.4);
        wrist = add(wrist, sc(mv, 1.1 / n));
        wrist[1] = Math.max(wrist[1], 0.028);
        fr = frameAt(wrist);
      }
      const { dir, M } = fr;
      handPos[h] = wrist;
      const elbow = add(wrist, sc(dir, FOREARM));
      const up = nrm(td(M, 0, 1, 0)), fwd = nrm(td(M, 0, 0, -1)), side = nrm(td(M, 1, 0, 0));
      const HG = handGeo[h];
      // 팔 → 손목 → 손바닥을 한 덩어리 피부로
      {
        const z = dir, y0 = nrm(sub([0, 1, 0], sc(z, z[1]))), x0 = cross(y0, z);
        const Mf = basis(elbow, x0, y0, z);
        out.push({ g: sleeveGeo, m: chain(Mf, T(0, 0, 0.04)), mat: MAT.sleeve });
        out.push({ g: cuffGeo, m: chain(Mf, T(0, 0, -0.118)), mat: MAT.sleeve });
        const rings = [];
        const wristP = tp(M, 0, 0, 0.016);
        [0, 0.2, 0.4, 0.56, 0.7, 0.82, 0.92].forEach((u, k) => {
          const bl = k >= 5 ? (k - 4) * 0.3 : 0;
          const xa = nrm(lerp3(x0, side, bl)), ya = nrm(lerp3(y0, up, bl));
          rings.push({ p: lerp3(elbow, wristP, u), x: xa, y: ya, w: 0.035 - 0.0085 * u, top: 0.030 - 0.011 * u, h: 0.030 - 0.011 * u, fb: 1, tint: 0 });
        });
        const PALM = [[0.010, 0.0265, 0.0172, 0.0], [-0.006, 0.0285, 0.0165, 0.0], [-0.021, 0.0320, 0.0150, 0], [-0.036, 0.0360, 0.0150, 0], [-0.051, 0.0392, 0.0148, 0], [-0.066, 0.0412, 0.0143, 0.03], [-0.080, 0.0420, 0.0137, 0.08], [-0.091, 0.0415, 0.0129, 0.14], [-0.100, 0.0402, 0.0120, 0.18],
          [-0.1065, 0.0370, 0.0103, 0.2], [-0.1105, 0.0305, 0.0080, 0.2], [-0.1130, 0.0190, 0.0050, 0.2], [-0.1138, 0.0020, 0.0008, 0.2], [-0.1139, 0.0001, 0.0001, 0.2]];
        for (const [z1, w, hh, tint] of PALM) {
          const bulge = Math.exp(-(((z1 + 0.032) / 0.026) ** 2));   // 엄지두덩: 엄지 쪽 손바닥이 두툼하다
          rings.push({ p: tp(M, sx * (0.002 - 0.005 * bulge), 0.002 - 0.002 * bulge, z1), x: side, y: up, w: w + 0.005 * bulge, top: hh * 1.08, h: hh * (1 + 0.25 * bulge), fb: 0.8, tint });
        }
        loftFill(HG.data, HAND_LAYOUT.parts[0], rings);
      }
      const pressPos = (s, f) => { const p = keyTip(s.midi, f); p[1] -= dipAt(p[2]) * (keyFrac.get(s.midi) || 0); return p; };
      const restClamp = p => { if (away < 0.3) p[1] = Math.max(p[1], surfaceY(p[0], p[2]) + 0.007); return p; };
      const targetFor = (f, rest, rTip) => {
        const info = ph[f];
        let p;
        if (info.mode === "press") p = pressPos(info.s, f);
        else if (info.mode === "approach") {
          const kt = keyTip(info.s.midi, f), u = clamp(info.u, 0, 1), e = ease(u);
          let from = rest;
          if (info.prev) {
            const since = (info.s.start - 0.02 - info.s.app) - info.prev.end;
            if (since < 0.09) from = lerp3(add(keyTip(info.prev.midi, f), [0, 0.006, 0]), rest, ease(since / 0.09));
          }
          p = lerp3(from, kt, e);
          p[1] += (0.005 + 0.019 * Math.pow(info.s.vel || 0.66, 1.5)) * Math.sin(Math.PI * u) * (1 - e * 0.3);
        } else if (info.mode === "release") {
          const u = clamp(info.u, 0, 1);
          p = lerp3(pressPos(info.s, f), rest, ease(u));
          p[1] += 0.005 * Math.sin(Math.PI * u);
        } else p = rest;
        return add(p, [0, rTip * 0.9, 0]);
      };
      // 네 손가락: 먼저 치는 손가락들의 방향을 정하고, 쉬는 손가락은 이웃을 따라 같은 쪽으로 기울게 한다
      // (손가락은 힘줄·손허리뼈 사이 인대로 묶여 있어 혼자 반대로 돌 수 없다. 끝이 서로 엇갈리지도 않는다.)
      const FD = [null];
      for (let f = 1; f <= 4; f++) {
        const F = FING[f];
        const K = tp(M, sx * F.k[0], F.k[1], F.k[2]);
        const rest = restClamp(add(K, add(add(sc(fwd, 0.030), sc(up, -0.056)), sc(side, sx * (f - 2.4) * 0.0018))));
        const E = targetFor(f, rest, F.r[3]);
        const D = sub(E, K);
        const md = ph[f].mode, u = clamp(ph[f].u || 0, 0, 1);
        const w = md === "press" ? 1 : md === "approach" ? ease(u) : md === "release" ? 1 - ease(u) : 0;
        const hzD = sub(D, sc(up, dot(D, up)));
        const yaw = Math.atan2(dot(hzD, side), dot(hzD, fwd));
        FD.push({ F, K, E, D, w, yaw, hz: Math.hypot(...hzD), lat: dot(K, side), lift: 0 });
      }
      {
        // 쉬는(또는 반쯤 쉬는) 손가락이 따를 방향: 움직이는 손가락들의 방향을 손가락 순서로 보간
        const act = [1, 2, 3, 4].filter(f => FD[f].w > 0.05);
        const restYaw = f => Math.atan2(sx * (f - 2.4) * 0.0018, 0.030);
        const Y0 = FD.map(d => d && d.yaw);
        for (let f = 1; f <= 4; f++) {
          const d = FD[f];
          const lo = act.filter(a => a < f).pop(), hi = act.find(a => a > f);
          if (d.w >= 1 || (lo === undefined && hi === undefined)) continue;
          let cy;
          const ay = a => Y0[a] * FD[a].w + restYaw(a) * (1 - FD[a].w);
          if (lo !== undefined && hi !== undefined) cy = ay(lo) + (ay(hi) - ay(lo)) * (f - lo) / (hi - lo);
          else cy = ay(lo !== undefined ? lo : hi) * 0.8 + restYaw(f) * 0.2;
          const own = d.w > 0 ? Y0[f] : restYaw(f);
          d.yaw = own * d.w + (restYaw(f) * 0.15 + cy * 0.85) * (1 - d.w);
        }
        // 손끝이 서로 엇갈리지 않게: 손가락 끝의 옆 위치가 손마디 순서를 지키도록(움직이는 손가락이 기준)
        const ord = Math.sign(FD[4].lat - FD[1].lat) || 1, GAP = 0.014;
        const tip = f => FD[f].lat + FD[f].hz * Math.sin(FD[f].yaw);
        const YL = 0.6, setTip = (f, x) => { const d = FD[f], v = clamp((x - d.lat) / Math.max(0.02, d.hz), -Math.sin(YL), Math.sin(YL)); d.yaw = Math.asin(v); };
        for (let pass = 0; pass < 4; pass++) {
          for (let f = 1; f <= 4; f++) {
            const d = FD[f];
            if (d.w >= 0.5) continue;   // 치러 가는 손가락이 기준, 나머지가 비켜 준다
            let mn = -Infinity, mx = Infinity;
            for (let g = 1; g <= 4; g++) {
              if (g === f) continue;
              const tg = tip(g) * ord;
              if (g < f) mn = Math.max(mn, tg + GAP * (f - g > 1 ? 0.5 : 1)); else mx = Math.min(mx, tg - GAP * (g - f > 1 ? 0.5 : 1));
            }
            const cur = tip(f) * ord;
            if (mn <= mx) { if (cur < mn || cur > mx) setTip(f, clamp(cur, mn, mx) * ord); }
            else setTip(f, ((mn + mx) / 2) * ord);
            // 옆으로 더 비킬 수 없으면(손가락 벌림 한계) 위로 살짝 들어 이웃 손가락 위를 지난다
            const now = tip(f) * ord, miss = Math.max(0, mn - now, now - mx);
            if (pass === 3 && miss > 0.002) d.lift = Math.min(1, miss / GAP + 0.3);
          }
        }
      }
      for (let f = 1; f <= 4; f++) {
        const { F, K, D: D0, w, yaw, hz, lift } = FD[f];
        const E = FD[f].E;
        const D = lift > 0 && w < 0.95 ? add(D0, sc(up, 0.014 * lift * (1 - w))) : D0;
        let fdir = nrm(add(sc(fwd, Math.cos(yaw)), sc(side, Math.sin(yaw))));
        const pressing = ph[f].mode === "press" || (ph[f].mode === "approach" && ph[f].u > 0.6);
        const yawF = yaw, lim = pressing ? (f === 4 ? 1.3 : 1.05) : 0.62;
        if (Math.abs(yawF) > lim) { const yy = clamp(yawF, -lim, lim); fdir = nrm(add(sc(fwd, Math.cos(yy)), sc(side, Math.sin(yy)))); }
        const pd = w >= 0.95 ? dot(D, fdir) : Math.max(dot(D, fdir), hz * 0.9), phh = dot(D, up), Lsum = F.L[0] + F.L[1] + F.L[2];
        const stretch = pressing ? clamp(Math.hypot(pd, phh) / (Lsum * 0.97), 1, 1.06) : 1;   // 손가락은 거의 늘리지 않는다(해부학적으로 불가능)
        const Ls = stretch > 1 ? F.L.map(v => v * stretch) : F.L;
        const th = solvePlanar(Ls, 0.45, pd, phh, ik[h][f], -0.3);   // 손허리손가락 관절은 조금 젖혀질 수 있다
        let J = K;
        const pts = [], upsF = [];
        th.forEach((a, i) => {
          const dI = add(sc(fdir, Math.cos(a)), sc(up, -Math.sin(a))), uI = add(sc(fdir, Math.sin(a)), sc(up, Math.cos(a)));
          // 관 시작점은 손등 위로 튀어나오지 않게 손바닥 안쪽 뒤로(손 방향 기준) 둔다
          if (i === 0) { pts.push(sub(sub(K, sc(fwd, 0.015)), sc(up, 0.003)), K); upsF.push(up, uI); }
          else upsF.push(uI);
          if (i === 2) {
            const z = sc(dI, -1), x = cross(uI, z), Mi = basis(J, x, uI, z);
            out.push({ g: nailGeo, m: chain(Mi, T(0, F.r[3] * 0.80, -Ls[2] * 0.62), RX(-0.08), S(F.r[3] * 1.42, F.r[3] * 0.30, F.L[2] * 0.62)), mat: MAT.nail });
          }
          J = add(J, sc(dI, Ls[i]));
          pts.push(J);
        });
        loftFill(HG.data, HAND_LAYOUT.parts[1 + f], chainRings(pts, upsF, [F.r[0] * 1.06, F.r[0] * 1.02, F.r[1], F.r[2], F.r[3] * 0.96], [0.20, 0.12, 0.07]));
        if (dbgErr && ph[f].mode === "press") dbgErr.push([h, f, Math.hypot(...sub(J, E)), ph[f].s.midi, Math.hypot(...D), dot(D, fdir), dot(D, up), yawF, stretch, dot(D, side)]);
      }
      // 엄지
      {
        const C = tp(M, sx * THUMB.c[0], THUMB.c[1], THUMB.c[2]);
        const MCP0 = tp(M, sx * THUMB.mcp[0], THUMB.mcp[1], THUMB.mcp[2]);
        const restTip = restClamp(add(MCP0, add(sc(fwd, 0.040), add(sc(up, -0.024), sc(side, -sx * 0.010)))));
        const E = targetFor(0, restTip, THUMB.r[4]);
        // 엄지 뿌리(CMC)는 사람 손에서 가장 많이 움직이는 관절이라, 첫 뼈가 목표 쪽으로 꽤 돌아간다(엄지 벌림·맞섬)
        const baseLen = Math.hypot(...sub(MCP0, C)), md0 = nrm(sub(MCP0, C));
        const md = nrm(add(sc(md0, 0.45), sc(nrm(sub(E, C)), 0.55)));
        const MCP = add(C, sc(md, baseLen));
        let tUp = nrm(td(M, sx * THUMB.up[0], THUMB.up[1], THUMB.up[2]));
        const D = sub(E, MCP);
        const fdir = nrm(sub(D, sc(tUp, dot(D, tUp))));
        tUp = nrm(sub(tUp, sc(fdir, dot(tUp, fdir))));
        const metaUp = nrm(sub(tUp, sc(md, dot(tUp, md))));
        const pd = dot(D, fdir), phh = dot(D, tUp), tp0 = ph[0].mode === "press" || (ph[0].mode === "approach" && ph[0].u > 0.6);
        const stretch = tp0 ? clamp(Math.hypot(pd, phh) / ((THUMB.L[0] + THUMB.L[1]) * 0.98), 1, 1.08) : 1;
        const Ls = stretch > 1 ? THUMB.L.map(v => v * stretch) : THUMB.L;
        // 피아노 엄지는 거의 펴진 채 옆면으로 누른다: MCP는 살짝 젖혀지거나(−) 조금 굽고, 끝마디(IP)는 0~35°까지만 굽는다
        // (갈고리처럼 말려 손톱으로 누르지 않게)
        const th = solvePlanar(Ls, 0, pd, phh, ik[h][0], -0.35, 0.62, 0.85);
        let J = MCP;
        const mid = lerp3(C, MCP, 0.55);
        const pts = [C, mid, MCP], upsT = [metaUp, metaUp];
        th.forEach((a, i) => {
          const dI = add(sc(fdir, Math.cos(a)), sc(tUp, -Math.sin(a))), uI = add(sc(fdir, Math.sin(a)), sc(tUp, Math.cos(a)));
          upsT.push(uI);
          if (i === 1) {
            const z = sc(dI, -1), x = cross(uI, z), Mi = basis(J, x, uI, z);
            out.push({ g: nailGeo, m: chain(Mi, T(0, THUMB.r[4] * 0.84, -Ls[1] * 0.60), RX(-0.06), S(THUMB.r[4] * 1.55, THUMB.r[4] * 0.28, THUMB.L[1] * 0.6)), mat: MAT.nail });
          }
          J = add(J, sc(dI, Ls[i]));
          pts.push(J);
        });
        // 점 5개: CMC(엄지두덩 속) · 중간 · MCP · IP · 끝 → 마디 혹은 MCP와 IP에만
        loftFill(HG.data, HAND_LAYOUT.parts[1], chainRings(pts, upsT, [THUMB.r[0], THUMB.r[0] * 0.86, THUMB.r[1], THUMB.r[2], THUMB.r[3]], [0.0, 0.10, 0.07]));
        if (dbgErr && ph[0].mode === "press") dbgErr.push([h, 0, Math.hypot(...sub(J, E)), ph[0].s.midi]);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, HG.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, HG.data);
      out.push({ g: HG, m: I4(), mat: MAT.skin });
      return pose;
    }

    // ---- 그리기 ----
    let lastUniform = null;
    const lp = new Float32Array(NL * 4), lc = new Float32Array(NL * 3);
    function drawItem(g, model, mat, emit) {
      const U = mesh.u;
      gl.uniformMatrix4fv(U("uModel"), false, model);
      gl.uniformMatrix3fv(U("uNormal"), false, normalMat(model));
      if (lastUniform !== mat) {
        gl.uniform1i(U("uMode"), mat.mode); gl.uniform3fv(U("uAlbedo"), mat.albedo);
        gl.uniform1f(U("uSpec"), mat.spec); gl.uniform1f(U("uGloss"), mat.gloss);
        lastUniform = mat;
      }
      gl.uniform3fv(U("uEmit"), emit || ZERO3);
      gl.bindVertexArray(g.vao);
      if (g.indexed) gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
      else gl.drawArrays(gl.TRIANGLES, g.first || 0, g.count);
    }
    // ---- 페달과 발: 오른발은 서스테인, 왼발은 소프트(소스테누토를 쓸 때는 가운데로) ----
    const feet = { lx: -0.16 };
    function drawPedalsAndFeet(t, dt) {
      const depthAt = window.MobiTheaterPedal?.depthAt || (() => 0);
      const depth = [depthAt(pedal.soft, t), depthAt(pedal.sostenuto, t), depthAt(pedal.sustain, t)];
      const tips = PEDAL_X.map((x, i) => {
        const a = depth[i] * PEDAL_TRAVEL;
        drawItem(pedalGeo, chain(T(x, PEDAL_Y + 0.012, PEDAL_PIVOT_Z), RX(a), T(0, 0, PEDAL_LEN / 2)), MAT.gold);
        return [x, PEDAL_Y + 0.012 - Math.sin(a) * PEDAL_LEN + 0.004, PEDAL_PIVOT_Z + Math.cos(a) * PEDAL_LEN];
      });
      // 왼발: 소스테누토 > 소프트 > 바닥에서 쉼(천천히 옮긴다)
      const lTarget = depth[1] > 0.01 ? 0 : depth[0] > 0.01 ? PEDAL_X[0] : -0.16;
      feet.lx += (lTarget - feet.lx) * (1 - Math.exp(-dt * 10));
      const lIdx = Math.abs(feet.lx) < 0.02 ? 1 : 0;
      const onPedal = Math.abs(feet.lx - PEDAL_X[lIdx === 1 ? 1 : 0]) < 0.02;
      // 발볼(앞꿈치)이 닿는 곳: 페달 위(끝보다 조금 안쪽), 쉴 때는 바닥
      const leftBall = onPedal ? [feet.lx, tips[lIdx][1] + 0.004, tips[lIdx][2] - 0.025] : [feet.lx, FLOOR_Y, PEDAL_PIVOT_Z + PEDAL_LEN + 0.03];
      // 오른발은 늘 서스테인 페달 위(밟지 않을 때는 발볼을 살짝 띄워 둔다)
      const rightBall = [PEDAL_X[2], tips[2][1] + 0.004 + (1 - depth[2]) * 0.010, tips[2][2] - 0.025];
      const BALL = 0.72 * SHOE_LEN;   // 뒤꿈치에서 발볼까지
      for (const [ball, side] of [[leftBall, -1], [rightBall, 1]]) {
        // 뒤꿈치는 바닥에 대고, 발볼이 페달 높이에 오도록 발을 기울인다(조금 바깥으로 벌린 발끝)
        const dy = Math.max(0, ball[1] - FLOOR_Y), horiz = Math.sqrt(Math.max(1e-6, BALL * BALL - dy * dy));
        const splay = side * 0.10;
        const heel = [ball[0] + Math.sin(splay) * horiz, FLOOR_Y, ball[2] + Math.cos(splay) * horiz];
        const z = nrm(sub(ball, heel)), y = nrm(cross([Math.cos(splay), 0, -Math.sin(splay)], z)), x = cross(y, z);
        const M = basis(heel, x, y, z);
        drawItem(soleGeo, M, MAT.sole);
        drawItem(shoeGeo, M, MAT.shoe);
        // 발목(구두 입구) → 무릎 → 엉덩이(의자 위)
        const ankle = tp(M, 0, 0.085, 0.055);
        const knee = [side * 0.115 + ball[0] * 0.35, -0.205, 0.30];
        const hip = [side * 0.105, -0.17, 0.74];
        const bone = (a, b, geo, over = 0) => {
          const d = sub(b, a), len = Math.hypot(...d), zz = sc(d, 1 / len);
          const yy = nrm(cross(zz, [1, 0, 0])), xx = cross(yy, zz);
          drawItem(geo, basis(sub(a, sc(zz, over)), xx, yy, sc(zz, len + over * 2)), MAT.trousers);
        };
        bone(add(ankle, [0, -0.02, 0.0]), knee, shinGeo);
        bone(hip, knee, thighGeo, 0.015);
        // 무릎(허벅지와 정강이가 만나는 곳)
        const kd = nrm(add(nrm(sub(knee, hip)), nrm(sub(ankle, knee))));
        const ky = nrm(cross(kd, [1, 0, 0])), kx = cross(ky, kd);
        drawItem(kneeGeo, basis(sub(knee, sc(kd, 0.065)), kx, ky, sc(kd, 0.13)), MAT.trousers);
      }
    }

    const postPass = (prog, target, w, h, setup) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, w, h);
      gl.useProgram(prog.p); setup(prog.u);
      gl.bindVertexArray(triVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const bindTex = (unit, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); };

    function render(time, playing, now, realDt, jumped) {
      if (!fb) setupFbo(width, height);
      const dbgT = typeof window !== "undefined" ? window.__pianistDebugTime : null;
      const t = typeof dbgT === "number" ? dbgT : time, dt = Math.max(0, Math.min(0.1, realDt || 0.016));
      // 건반 상태
      const keyFrac = new Map(), keyStates = [];
      for (let m = 21; m <= 108; m++) {
        const st = keyStateAt(m, t);
        if (!st) continue;
        keyFrac.set(m, st.dip); keyStates.push([m, st]);
      }
      // 시선: 앞으로 칠 손 쪽으로(오른손을 조금 더), 고개는 천천히 따라간다.
      // 시선: 앞뒤 2초 동안 두 손이 있을 자리를 고르게 보고(두 손 가운데 쪽으로 끌어당겨), 아주 천천히 따라간다.
      const avgX = h => { let sx0 = 0; for (let k = -2; k <= 8; k++) sx0 += poseAt(plan.hands[h], t + k * 0.25).x; return sx0 / 11; };
      const fx = [avgX(0), avgX(1)];
      const act = [0, 1].map(h => 0.6 + countIn(plan.hands[h].starts, t - 1.0, t + 2.0) * 0.5 + (h ? 0.3 : 0));
      const w0 = act[0] ** 1.2, w1 = act[1] ** 1.2;
      const target = ((fx[0] * w0 + fx[1] * w1) / (w0 + w1)) * 0.6 + ((fx[0] + fx[1]) / 2) * 0.4;
      if (!cam.init || jumped) { cam.fx = target; cam.lean = target; cam.vel = 0; cam.init = true; }
      else {
        // 부드러운 스프링(멈출 때 살짝 늦게 따라붙는다)
        const k = 2.2, c = 2 * Math.sqrt(k) * 1.05;
        cam.vel = (cam.vel || 0) + ((target - cam.fx) * k - cam.vel * c) * dt;
        cam.fx += cam.vel * dt;
        cam.lean += (cam.fx - cam.lean) * (1 - Math.exp(-dt * 0.6));
      }
      // 연주에 몸을 싣는 느린 흔들림(음이 많을수록 조금 더)
      const busy = Math.min(1, countIn(plan.hands[0].starts, t - 1.5, t + 0.5) * 0.06 + countIn(plan.hands[1].starts, t - 1.5, t + 0.5) * 0.06);
      const swayA = 0.004 + 0.010 * busy;
      const sway = Math.sin(now * 0.72) * swayA, bob = Math.sin(now * 1.44 + 0.6) * swayA * 0.45;
      if (jumped) for (const hh of ik) for (const s of hh) { s[0] = 0.4; s[1] = 0.9; }
      const eye = [cam.lean * 0.33 + sway, 0.47 + bob, 0.40 - Math.abs(sway) * 0.4];
      const look = [cam.fx + sway * 0.5, 0.0, -0.11];
      let yaw = Math.atan2(look[0] - eye[0], -(look[2] - eye[2])), pitch = Math.atan2(look[1] - eye[1], Math.hypot(look[0] - eye[0], look[2] - eye[2]));
      // 마우스로 돌린 고개: 좌우 약 37°, 위 35°·아래 32°(발과 페달이 보이게)
      yaw = clamp(yaw - clamp(orbit.yaw || 0, -0.65, 0.65), -1.45, 1.45);
      pitch = clamp(pitch - clamp(orbit.pitch || 0, -0.62, 0.55), -1.40, 0.40);
      const dirv = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
      const aspect = width / height;
      let vfov = Math.max(46 * Math.PI / 180, Math.min(92 * Math.PI / 180, 2 * Math.atan(Math.tan(39 * Math.PI / 180) / aspect)));
      vfov = clamp(vfov * clamp(orbit.zoom || 1, 0.55, 1.5), 20 * Math.PI / 180, 110 * Math.PI / 180);
      const roll = Math.sin(now * 0.72 - 0.4) * swayA * 1.6;
      let vp = mul(perspective(vfov, aspect, 0.02, 30), lookAt(eye, add(eye, dirv), [Math.sin(roll), Math.cos(roll), 0]));
      const dbg = typeof window !== "undefined" && window.__pianistDebugCam;
      if (dbg) { vp = mul(perspective((dbg.fov || 40) * Math.PI / 180, aspect, 0.01, 30), lookAt(dbg.eye, dbg.at, [0, 1, 0])); eye[0] = dbg.eye[0]; eye[1] = dbg.eye[1]; eye[2] = dbg.eye[2]; }
      // 손
      const items = [];
      dbgErr = typeof window !== "undefined" && window.__pianistDebug ? [] : null;
      let adjL = 0, adjR = 0;
      {
        const xl = poseAt(plan.hands[0], t).x, xr = poseAt(plan.hands[1], t).x, gap = xr - xl, need = HAND_GAP - 0.01;
        if (gap < need) { adjL = -(need - gap) / 2; adjR = (need - gap) / 2; }
      }
      buildHand(0, t, keyFrac, cam.lean * 0.5, items, adjL);
      buildHand(1, t, keyFrac, cam.lean * 0.5, items, adjR);
      if (dbgErr) window.__pianistDebug.push({ t, err: dbgErr });
      // 빛나는 건반 → 손과 피아노를 비추는 작은 빛
      const glowList = keyStates.filter(([, s]) => s.glow > 0.02).sort((a, b) => b[1].glow - a[1].glow).slice(0, NL);
      lp.fill(0); lc.fill(0);
      glowList.forEach(([m, s], i) => {
        const c = glowRgb(m), k = KEYS[m], I = s.glow * 1.2;
        lp[i * 4] = k.x; lp[i * 4 + 1] = keyTop(m) + 0.02; lp[i * 4 + 2] = k.white ? -0.05 : -0.10; lp[i * 4 + 3] = 0.075;
        lc[i * 3] = c[0] * I; lc[i * 3 + 1] = c[1] * I; lc[i * 3 + 2] = c[2] * I;
      });

      // ---- 장면 ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb ? (fb.ms || fb.scene) : null);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.useProgram(mesh.p); lastUniform = null; gl.vertexAttrib1f(2, 0);
      const U = mesh.u;
      gl.uniformMatrix4fv(U("uVP"), false, vp);
      gl.uniform3fv(U("uEye"), eye);
      gl.uniform4fv(U("uLP[0]"), lp); gl.uniform3fv(U("uLC[0]"), lc); gl.uniform1i(U("uNL"), glowList.length);
      // 보면대 위에 걸린 작은 램프가 건반 쪽만 희미하게 비춘다(연주자 쪽 뒤에서 오는 빛이 없어 뚜껑에 비치지 않는다).
      const spotP = [cam.fx * 0.85, 0.60, -0.36], spotT = [cam.fx, 0, -0.02];
      gl.uniform3fv(U("uSpotP"), spotP); gl.uniform3fv(U("uSpotD"), nrm(sub(spotT, spotP)));
      gl.uniform3f(U("uSpotC"), 0.15, 0.13, 0.11); gl.uniform2f(U("uSpotCone"), Math.cos(22 * Math.PI / 180), Math.cos(48 * Math.PI / 180));
      // 천장 높은 곳에서 악보만 아주 희미하게 비추는 좁은 스폿(건반·건반 뚜껑에는 닿지 않게)
      const s2P = [0, 1.70, -0.15], s2T = [0, 0.235, -0.335];
      gl.uniform3fv(U("uSpot2P"), s2P); gl.uniform3fv(U("uSpot2D"), nrm(sub(s2T, s2P)));
      // 악보 전체가 들어오게 넓히고, 촛불 같은 호박·적갈색으로
      const cd = a => Math.cos(a * Math.PI / 180);
      gl.uniform3f(U("uSpot2C"), 0.40, 0.21, 0.075); gl.uniform3f(U("uSpot2Core"), 0.62, 0.30, 0.09);
      gl.uniform4f(U("uSpot2Cone"), cd(7.5), cd(12.5), cd(3.0), cd(7.5));
      gl.uniform3fv(U("uDirL"), nrm([-0.35, 0.55, -1.0])); gl.uniform3f(U("uDirC"), 0.022, 0.026, 0.040);
      // 확인용(window.__pianistDebugBright): 어두운 곳의 모양을 보려고 주변광을 올린다
      const dbgB = typeof window !== "undefined" && window.__pianistDebugBright ? Number(window.__pianistDebugBright) || 20 : 1;
      gl.uniform3f(U("uAmbUp"), 0.011 * dbgB, 0.011 * dbgB, 0.015 * dbgB); gl.uniform3f(U("uAmbDn"), 0.003 * dbgB, 0.003 * dbgB, 0.004 * dbgB);
      gl.uniform3f(U("uFadeC"), cam.fx, 0, -0.12);
      for (const s of statics) drawItem(s.g, s.model, s.mat);
      drawItem(quad, paperModel, MAT.paper);
      // 건반
      const glowOf = new Map(keyStates.map(([m, s]) => [m, s]));
      for (let m = 21; m <= 108; m++) {
        const st = glowOf.get(m), r = keyRange[m];
        const ang = DIP_ANG * (st ? st.dip : 0);
        const model = ang ? chain(T(0, 0, PIVOT_Z), RX(ang), T(0, 0, -PIVOT_Z)) : I4();
        let emit = null;
        if (st && st.glow > 0.004) {
          const c = glowRgb(m), k = st.glow * (KEYS[m].white ? 1.45 : 1.6);
          emit = [c[0] * k, c[1] * k, c[2] * k];
        }
        drawItem({ vao: keyGeo.vao, first: r.first, count: r.count }, model, KEYS[m].white ? MAT.ivory : MAT.ebony, emit);
      }
      for (const it of items) drawItem(it.g, it.m, it.mat);
      drawPedalsAndFeet(t, dt);
      // 금박 글자(반투명)
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, decalTex); gl.uniform1i(U("uTex"), 0);
      drawItem(quad, decalModel, MAT.decal);
      gl.disable(gl.BLEND); gl.depthMask(true);

      // ---- 빛 번짐 · 톤 매핑 ----
      if (fb) {
        if (fb.ms) {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.scene);
          gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        }
        gl.disable(gl.DEPTH_TEST);
        const L = fb.levels;
        postPass(bright, L[0].a, L[0].w, L[0].h, u => { bindTex(0, fb.sceneTex, u("uSrc")); gl.uniform2f(u("uTexel"), 1 / width, 1 / height); gl.uniform1f(u("uThr"), fb.hdr ? 0.9 : 0.6); });
        for (let i = 0; i < L.length; i++) {
          if (i > 0) postPass(down, L[i].a, L[i].w, L[i].h, u => { bindTex(0, L[i - 1].ta, u("uSrc")); gl.uniform2f(u("uTexel"), 1 / L[i - 1].w, 1 / L[i - 1].h); });
          postPass(blur, L[i].b, L[i].w, L[i].h, u => { bindTex(0, L[i].ta, u("uSrc")); gl.uniform2f(u("uDir"), 1 / L[i].w, 0); });
          postPass(blur, L[i].a, L[i].w, L[i].h, u => { bindTex(0, L[i].tb, u("uSrc")); gl.uniform2f(u("uDir"), 0, 1 / L[i].h); });
        }
        postPass(comp, null, width, height, u => {
          bindTex(0, fb.sceneTex, u("uScene")); bindTex(1, L[0].ta, u("uB1")); bindTex(2, L[1].ta, u("uB2")); bindTex(3, L[2].ta, u("uB3"));
          gl.uniform2f(u("uRes"), width, height); gl.uniform1f(u("uTime"), now); gl.uniform1f(u("uBloom"), 0.6);
        });
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    }

    const api = { setNotes, layout, render, get stats() { return plan.stats; }, get handPos() { return handPos.map(p => p.slice()); }, get pedal() { return pedal; } };
    if (typeof window !== "undefined") window.__pianistLast = api;
    return api;
  }

  window.MobiTheaterPianist = Object.freeze({ create, _buildPlan: buildPlan, _keys: KEYS });
})();
