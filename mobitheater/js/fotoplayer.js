// 모비시어터 포토플레이어: 무성영화관 오케스트라 석의 자동 피아노(아메리칸 포토플레이어 Style 20 풍).
// - 가운데 자동 피아노: 앞판 두 개의 스풀 창에 천공 롤이 세로로 돌고, 롤 구멍이 트래커 바를 지날 때 건반이 저절로 눌린다.
//   (왼쪽 롤이 지금 곡을 연주하고, 오른쪽 롤은 다음 장면을 위해 걸어 둔 롤이다)
// - 오른쪽 사이드 체스트: 위칸에 파이프 두 줄(나무 플루트 · 금속 바이올린), 아래칸에 큰북 · 작은북 · 심벌 · 탬버린.
// - 연주자(모비바드 캐릭터)는 의자에 앉아 화면을 보며 줄을 당겨 큰북 · 심벌을 울리고, 왼손으로 작은북 키를 두드린다.
// - 뒤쪽 무대에는 영사기 빛을 받는 은막이 깜빡이며 장면을 비춘다.
// 악기 나누기: 피아노 · 하프 · 류트 · 만돌린 · 실로폰 · 뮤직박스 · 기타 → 건반, 샬루모 · 플루트 · 고양이 · 축음기 → 플루트 파이프,
//   바이올린 · 하모니카 → 바이올린 파이프, 큰북(낮은 음) → 큰북, 나머지 북 → 작은북, 심벌 → 심벌, 그 밖의 드럼 → 탬버린.
// 렌더러(renderer.js)가 같은 WebGL2 컨텍스트를 넘겨 만들고, "foto" 방식일 때 이쪽으로 그린다.
// 좌표: 미터 단위. x = 오른쪽 +, y = 위(바닥 0), z = 연주자 쪽(+). 피아노 앞면 가운데 아래가 x = 0, z ≈ 0.3.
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
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const sc = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const nrm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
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

  // ---- 치수 ----
  const PW = 1.52, PH = 1.34, PZ0 = -0.34, PZ1 = 0.30;         // 피아노 몸통 가로 · 높이 · 뒤 · 앞
  const KEY_Y = 0.725, KEY_Z0 = 0.335, KEY_L = 0.15;            // 흰건반 윗면 높이 · 뒤끝 · 길이
  const KEY_X0 = -0.61, KEY_W = 1.22 / 52;                      // 88건반(흰건반 52개)
  const WIN_X = [-0.30, 0.30], WIN_W = 0.36, WIN_Y0 = 0.87, WIN_Y1 = 1.25;   // 스풀 창 두 개
  const ROLL_W = 0.28, ROLL_Z = 0.215, TRK_Y = 1.045, ROLL_V = 0.045;        // 롤 폭 · 앞면 · 트래커 높이 · 빠르기(m/s)
  const SPOOL_TOP = 1.215, SPOOL_BOT = 0.905, SPOOL_R0 = 0.011, PAPER_T = 0.00022;
  // 양옆 체스트: 왼쪽 = 오르간(파이프 · 모터 · 바람통), 오른쪽 = 타악기. 몸통 높이는 피아노와 맞추고 피아노보다 넓고 깊다.
  const LX0 = -2.70, LX1 = -0.90, RX0 = 0.90, RX1 = 2.70, CHT = PH, CZ0 = -0.42, CZ1 = 0.32;
  const LMID = -1.85, RMID = 1.85;   // 칸막이: 왼쪽 = [기계 | 오르간], 오른쪽 = [큰북 · 심벌 | 작은북 · 탬버린 + 실로폰]
  const PIANO_L = 88, BASS = 88, SNARE = 89, CYM = 90, TRAP = 91, LANES = 92;
  const FLUTE_N = 18, VIOLIN_N = 24, XYLO_N = 20, STRING_N = 16;
  const PLUCK = new Set([3, 4, 5, 9]);   // 하프 · 류트 · 만돌린 · 기타 → 기계 현악기
  const WIND = new Set([1, 2, 10]);      // 샬루모 · 플루트 · 하모니카: 긴 음에서 줄을 길게 당긴다
  const PIPE_FLUTE = new Set([1, 2, 11, 14]), PIPE_VIOLIN = new Set([6, 10]);
  const PC_GLOW = [[1.00, 0.36, 0.02], [0.92, 0.05, 0.08], [0.80, 0.02, 0.30], [0.56, 0.03, 0.66], [0.34, 0.06, 0.88], [0.08, 0.16, 0.95],
    [0.02, 0.42, 0.86], [0.02, 0.62, 0.52], [0.10, 0.70, 0.12], [0.50, 0.70, 0.02], [0.92, 0.62, 0.02], [1.00, 0.48, 0.02]];
  // 롤 위 구멍 줄의 가로 위치: 88건반은 가운데 0.24 m, 북 · 심벌 줄은 양쪽 가장자리
  const rollX = k => (k < PIANO_L ? -0.12 + k * (0.24 / 87) : [-0.131, -0.126, 0.126, 0.131][k - PIANO_L]);

  // ---- 곡 → 롤 · 건반 · 파이프 ----
  function mergeLanes(L, gap) {
    L.sort((a, b) => a.start - b.start);
    const out = [];
    for (const h of L) {
      const p = out[out.length - 1];
      if (p && h.start <= p.end) { p.end = Math.max(p.end, h.end); continue; }
      out.push({ start: h.start, end: h.end });
    }
    for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.min(out[i].end, out[i + 1].start - gap);
    L.length = 0; for (const h of out) if (h.end > h.start + 0.01) L.push(h);
    return L;
  }
  // 파이프 한 줄(N개)에 맞게 곡에서 가장 많이 쓰는 연속 N반음 창을 잡고, 창 밖 음은 옥타브로 접는다
  function rankLanes(list, N) {
    let base = 60;
    if (list.length) {
      const hist = new Float64Array(128);
      for (const n of list) hist[Math.max(0, Math.min(127, n.midi))] += Math.min(2, n.end - n.start) + 0.3;
      let best = -1;
      for (let b = 24; b <= 127 - N; b++) { let s = 0; for (let k = 0; k < N; k++) s += hist[b + k]; if (s > best) { best = s; base = b; } }
    }
    const lanes = Array.from({ length: N }, () => []);
    for (const n of list) { let m = n.midi; while (m < base) m += 12; while (m >= base + N) m -= 12; lanes[m - base].push({ start: n.start, end: n.end }); }
    for (const L of lanes) mergeLanes(L, 0.03);
    return { base, lanes, starts: lanes.map(L => Float64Array.from(L.map(h => h.start))) };
  }
  function buildSong(raw) {
    const lanes = Array.from({ length: LANES }, () => []);      // 건반 88 + 북 · 심벌(누르는 건반 · 울리는 북)
    const flute = [], violin = [], xylo = [], strs = [], wind = [], act = { flute: [], violin: [], xylo: [], mando: [] };
    const pitched = [];                                          // 롤 두 개에 나눠 새길 음
    const fold = m => { while (m < 21) m += 12; while (m > 108) m -= 12; return m - 21; };
    for (const n of raw) {
      if (!Number.isFinite(n.start) || !Number.isFinite(n.midi)) continue;
      const p = n.preset | 0, m = Math.round(n.midi), start = n.start;
      const end = Math.max(start + 0.05, Number.isFinite(n.end) ? n.end : start + 0.2);
      if (p === 13) { lanes[CYM].push({ start, end: start + 0.08 }); continue; }
      if (p === 12 || n.drum) { lanes[BASS].push({ start, end: start + 0.08 }); continue; }   // 북은 모두 큰북 하나로
      const pipe = PIPE_FLUTE.has(p) || PIPE_VIOLIN.has(p) || p === 7 || p === 8 || PLUCK.has(p);
      if (WIND.has(p)) wind.push({ start, end });
      pitched.push({ k: fold(m), start, end, part: n.part | 0, pipe });
      if (PIPE_FLUTE.has(p)) { flute.push({ midi: m, start, end }); act.flute.push({ start, end }); continue; }
      if (PIPE_VIOLIN.has(p)) { violin.push({ midi: m, start, end }); act.violin.push({ start, end }); continue; }
      if (p === 7 || p === 8) { xylo.push({ midi: m, start, end: start + 0.12 }); act.xylo.push({ start, end }); continue; }   // 실로폰 · 뮤직박스 → 기계 실로폰
      if (PLUCK.has(p)) { strs.push({ midi: m, start, end: Math.min(end, start + 1.6) }); act.mando.push({ start, end }); continue; }
      lanes[fold(m)].push({ start, end });
    }
    // 롤 나누기: 파이프 파트와 건반 파트가 함께 있으면 파이프는 오른쪽 롤,
    // 아니면 파트들을 평균 음높이로 줄 세워 높은 쪽 절반(멜로디)을 오른쪽 롤로, 파트가 하나뿐이면 음높이 가운데를 기준으로 나눈다.
    const parts = new Map();
    for (const n of pitched) { const q = parts.get(n.part) || { pipe: n.pipe, sum: 0, c: 0 }; q.sum += n.k; q.c++; parts.set(n.part, q); }
    const ids = [...parts.keys()];
    let toRight;
    if (ids.some(i => parts.get(i).pipe) && ids.some(i => !parts.get(i).pipe)) toRight = n => n.pipe;
    else if (ids.length >= 2) {
      const sorted = ids.slice().sort((a, b) => parts.get(b).sum / parts.get(b).c - parts.get(a).sum / parts.get(a).c);
      const right = new Set(sorted.slice(0, Math.max(1, Math.floor(ids.length / 2))));
      toRight = n => right.has(n.part);
    } else {
      const ks = pitched.map(n => n.k).sort((a, b) => a - b), mid = ks.length ? ks[ks.length >> 1] : 60;
      toRight = n => n.k >= mid;
    }
    const rollL = Array.from({ length: PIANO_L }, () => []), rollR = Array.from({ length: PIANO_L }, () => []);
    for (const n of pitched) (toRight(n) ? rollR : rollL)[n.k].push({ start: n.start, end: n.end });
    for (let k = 0; k < LANES; k++) mergeLanes(lanes[k], k < PIANO_L ? 0.03 : 0.02);
    for (const L of rollL) mergeLanes(L, 0.03);
    for (const L of rollR) mergeLanes(L, 0.03);
    // 스톱(마개) 표시용: 2초 넘게 쉬지 않으면 한 덩어리로 본다
    for (const k of Object.keys(act)) { const L = act[k]; L.forEach(h => { h.end += 1.0; h.start -= 0.3; }); mergeLanes(L, -1.0); }
    let first = Infinity, last = 0;
    const scan = L => { for (const h of L) { if (h.start < first) first = h.start; if (h.end > last) last = h.end; } };
    lanes.forEach(scan); rollL.forEach(scan); rollR.forEach(scan);
    if (!Number.isFinite(first)) { first = 0; last = 0; }
    const st = L => Float64Array.from(L.map(h => h.start));
    const song = { lanes, starts: lanes.map(st), rolls: [rollL, rollR], rollStarts: [rollL.map(st), rollR.map(st)],
      flute: rankLanes(flute, FLUTE_N), violin: rankLanes(violin, VIOLIN_N), xylo: rankLanes(xylo, XYLO_N), strings: rankLanes(strs, STRING_N), act, first, last };
    song.wind = wind; song.beat = estimateBeat(raw);
    song.events = buildEvents(song);
    song.eventT = Float64Array.from(song.events.map(e => e.t));
    return song;
  }
  // 연주자의 손길: 박자마다 치지 않고, 소리 구성이 바뀌는 곳에서만 스톱을 젖히거나 줄을 한 번 당긴다
  // - 스톱: 플루트 · 바이올린 · 실로폰 · 만돌린 소리가 들어오거나 빠질 때(트레몰로는 플루트와 바이올린이 함께 울릴 때)
  // - 줄: 북이 한동안 쉬다가 다시 들어올 때 큰북 줄, 심벌은 8초 넘게 지난 뒤의 첫 심벌에서 심벌 줄
  // 손이 갔다 오는 데 시간이 걸리니 2.5초 안에 겹치는 손길은 건너뛴다
  function buildEvents(song) {
    const ev = [];
    const stops = [song.act.flute, song.act.violin, song.act.xylo, song.act.mando];
    stops.forEach((L, i) => L.forEach(h => { ev.push({ t: h.start, kind: "stop", idx: i }); ev.push({ t: h.end, kind: "stop", idx: i }); }));
    {
      const F = song.act.flute, V = song.act.violin;
      for (const a of F) for (const b of V) { const s = Math.max(a.start, b.start), e = Math.min(a.end, b.end); if (e > s + 2) { ev.push({ t: s, kind: "stop", idx: 4 }); ev.push({ t: e, kind: "stop", idx: 4 }); } }
    }
    const drums = song.lanes[BASS].map(h => h.start);
    drums.forEach((s, i) => { if (i === 0 || s - drums[i - 1] > 3) ev.push({ t: s - 0.15, kind: "cord", idx: 1 }); });
    // 관악기에 온음표(4박) 이상 긴 음이 나오면 기적 줄을 길게 당겨 버틴다(같은 줄은 8초에 한 번까지)
    const whole = song.beat * 4;
    for (const h of song.wind) if (h.end - h.start >= whole * 0.9) ev.push({ t: h.start - 0.1, kind: "cord", idx: 2, gap: 8, hold: Math.min(2.4, Math.max(0.9, (h.end - h.start) * 0.5)) });
    // 심벌: 1.5초 넘게 쉬다 다시 치는 심벌(강세)마다 심벌 줄(같은 줄은 6초에 한 번까지).
    // 하이햇처럼 쉬지 않고 이어지면 강세가 없으니 그 사이 심벌들도 후보로 둔다(8초 간격)
    const C = song.lanes[CYM];
    C.forEach((h, i) => { const accent = i === 0 || h.start - C[i - 1].start > 1.5; ev.push({ t: h.start - 0.05, kind: "cord", idx: 0, gap: accent ? 6 : 8, weak: !accent }); });
    // 전원: 곡이 시작하기 1초 전에 켜고, 끝나고 0.6초 뒤에 끈다(다른 손길보다 먼저 자리를 잡는다)
    const has = song.last > song.first;
    const power = has ? [{ t: Math.max(0.15, song.first - 1.0), kind: "power", idx: 1 }, { t: song.last + 0.6, kind: "power", idx: 0 }] : [];
    song.powerOn = has ? power[0].t + 0.15 : Infinity; song.powerOff = has ? power[1].t + 0.15 : Infinity;
    ev.sort((a, b) => a.t - b.t);
    const out = [...power];
    const span = e => [e.t - 0.6, e.t + (e.hold || 0.35) + 0.7];
    // 손은 하나라 겹치면 중요한 것부터: 심벌 줄 → 스톱 → 큰북 줄 → 긴 관악기 줄
    const pri = e => (e.kind === "cord" && e.idx === 0 ? (e.weak ? 4 : 0) : e.kind === "stop" ? 1 : e.idx === 1 ? 2 : 3);
    for (const e of ev.slice().sort((a, b) => pri(a) - pri(b) || a.t - b.t)) {
      const [a0, a1] = span(e);
      if (!out.every(o => { const [b0, b1] = span(o); return a1 + 0.8 < b0 || b1 + 0.8 < a0; })) continue;
      if (e.gap && out.some(o => o.kind === e.kind && o.idx === e.idx && Math.abs(o.t - e.t) < e.gap)) continue;   // 같은 줄을 너무 자주 당기지 않는다
      out.push(e);
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }
  // 박자 길이 어림: 서로 다른 시작 시각 사이 간격의 중앙값을 0.35~1.2초 범위로 두 배씩 맞춘다
  function estimateBeat(raw) {
    const on = [...new Set(raw.filter(n => Number.isFinite(n.start)).map(n => Math.round(n.start * 100) / 100))].sort((a, b) => a - b);
    const gaps = []; for (let i = 1; i < on.length; i++) { const g = on[i] - on[i - 1]; if (g > 0.08 && g < 2) gaps.push(g); }
    if (!gaps.length) return 0.5;
    gaps.sort((a, b) => a - b); let b = gaps[gaps.length >> 1];
    while (b < 0.35) b *= 2; while (b > 1.2) b /= 2;
    return b;
  }
  function lowerBound(arr, v) { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m] < v) a = m + 1; else b = m; } return a; }
  // 한 줄이 지금 얼마나 울리는지: 구멍이 트래커 위에 있는 동안 1, 지나간 뒤 빠르게 잦아든다
  function laneLevel(L, st, t, rel = 0.10) {
    const i = lowerBound(st, t + 1e-6) - 1; let lv = 0;
    for (let j = i; j >= 0 && j >= i - 2; j--) {
      const h = L[j];
      if (t < h.start) continue;
      if (t <= h.end) lv = Math.max(lv, Math.min(1, (t - h.start) / 0.02));
      else lv = Math.max(lv, Math.exp(-(t - h.end) / rel));
    }
    return lv;
  }
  const inSpan = (L, t) => L.some(h => t >= h.start && t <= h.end);
  // 88건반의 x 위치와 흰 · 검은 건반
  const KEYS = (() => {
    const out = []; let wi = 0;
    for (let m = 21; m <= 108; m++) {
      const pc = m % 12, black = [1, 3, 6, 8, 10].includes(pc);
      if (black) out.push({ black: true, x: KEY_X0 + wi * KEY_W });
      else { out.push({ black: false, x: KEY_X0 + (wi + 0.5) * KEY_W }); wi++; }
    }
    return out;
  })();

  // ---- 도형 ----
  function roundedBox(sx, sy, sz, r, seg = 3) {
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
        return [...add(inner, sc(n, r)), ...n];
      }));
      for (let i = 0; i < ub.length - 1; i++) for (let j = 0; j < uc.length - 1; j++) {
        const A = grid[i][j], B = grid[i + 1][j], C = grid[i + 1][j + 1], E = grid[i][j + 1];
        out.push(...A, ...B, ...C, ...A, ...C, ...E);
      }
    }
    return out;
  }
  // a에서 방향 d로 세운(지역 +y = d) 행렬
  function basisY(a, d) {
    const y = nrm(d), ref = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const x = nrm([y[1] * ref[2] - y[2] * ref[1], y[2] * ref[0] - y[0] * ref[2], y[0] * ref[1] - y[1] * ref[0]]);
    const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    return new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, a[0], a[1], a[2], 1]);
  }
  const box = (sx, sy, sz) => roundedBox(sx, sy, sz, Math.min(sx, sy, sz) * 0.12, 1);
  // 세로(+y) 회전체: prof = [[y, r], ...] 아래에서 위로
  // 단면을 따라 이웃 조각의 법선을 섞어 부드럽게 한다(45°보다 꺾인 곳은 모서리로 남긴다)
  function lathe(prof, seg = 20) {
    const segN = [];
    for (let i = 0; i < prof.length - 1; i++) {
      const dy = prof[i + 1][0] - prof[i][0], dr = prof[i + 1][1] - prof[i][1], L = Math.hypot(dy, dr) || 1;
      segN.push([dy / L, -dr / L]);   // [반지름 방향, 위 방향]
    }
    const vn = (i, side) => {   // 단면 점 i에서 조각 side(i-1 또는 i)가 쓸 법선
      const own = segN[side], other = side === i ? segN[i - 1] : segN[i];
      if (!other || own[0] * other[0] + own[1] * other[1] < 0.7) return own;
      const r = own[0] + other[0], y = own[1] + other[1], l = Math.hypot(r, y) || 1;
      return [r / l, y / l];
    };
    const out = [];
    for (let i = 0; i < prof.length - 1; i++) {
      const [y0, r0] = prof[i], [y1, r1] = prof[i + 1];
      const n0 = vn(i, i), n1 = vn(i + 1, i);
      for (let j = 0; j < seg; j++) {
        const a0 = j / seg * Math.PI * 2, a1 = (j + 1) / seg * Math.PI * 2;
        const P = (y, r, a, n) => [Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(a) * n[0], n[1], Math.sin(a) * n[0]];
        const A = P(y0, r0, a0, n0), B = P(y1, r1, a0, n1), C = P(y1, r1, a1, n1), D = P(y0, r0, a1, n0);
        out.push(...A, ...B, ...C, ...A, ...C, ...D);
      }
    }
    return out;
  }
  // 바퀴처럼 가로(+x)로 누운 원통
  const cylX = (r, w, seg = 24) => xform(lathe([[-w / 2, 0.0001], [-w / 2, r], [w / 2, r], [w / 2, 0.0001]], seg), RZ(-Math.PI / 2));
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

  // ---- 셰이더 ----
  const NL = 12;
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
  uniform vec3 uLampP; uniform vec3 uLampC; uniform vec3 uKeyP; uniform vec3 uKeyC;
  uniform vec3 uDirL; uniform vec3 uDirC; uniform vec3 uAmbUp; uniform vec3 uAmbDn;
  uniform float uFilm; uniform sampler2D uTex;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  void addLight(vec3 L, vec3 C, vec3 N, vec3 V, float gloss, inout vec3 diff, inout vec3 spc, float wrap){
    float nl = dot(N, L);
    diff += C * max(0.0, (nl + wrap) / (1.0 + wrap));
    if (nl > 0.0) { vec3 H = normalize(L + V); spc += C * pow(max(dot(N, H), 0.0), gloss) * (gloss + 8.0) / 25.13 * nl; }
  }
  // 은막에 비치는 흑백 무성영화: 자막 카드 → 고양이와 쥐의 추격 만화 → 자막 → 서부극(말 탄 카우보이) → 자막 → 놀이공원
  // 장면 끝마다 아이리스(동그랗게 닫히는 화면)로 넘어간다. 흔들림 · 낟알 · 긁힌 줄 · 가장자리 어둠은 공통.
  float sdSeg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
  float sdBox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
  float sdEll(vec2 p, vec2 r){ return (length(p / r) - 1.0) * min(r.x, r.y); }
  float paint(float img, float d, float col){ return mix(img, col, smoothstep(0.003, -0.001, d)); }
  float titleCard(vec2 p, vec2 uv, float seed){
    float img = 0.05;
    float fr = abs(sdBox(p - vec2(0.895, 0.5), vec2(0.78, 0.40)));
    img = paint(img, fr - 0.006, 0.85);
    img = paint(img, abs(sdBox(p - vec2(0.895, 0.5), vec2(0.74, 0.36))) - 0.002, 0.7);
    for (int i = 0; i < 4; i++) { vec2 c = vec2(i % 2 == 0 ? 0.155 : 1.635, i < 2 ? 0.14 : 0.86); img = paint(img, abs(length(p - c) - 0.03) - 0.004, 0.85); }
    for (int l = 0; l < 3; l++) {   // 글자 줄(가짜 글자: 칸마다 작은 획)
      float y = 0.62 - float(l) * 0.11, half_ = 0.42 - 0.10 * hash(vec2(seed, float(l)));
      if (abs(p.y - y) < 0.028 && abs(p.x - 0.895) < half_) {
        vec2 cell = vec2(floor(p.x * 42.0), float(l)), f = vec2(fract(p.x * 42.0), (p.y - y) / 0.028);
        float on = step(0.22, hash(cell + seed));
        float strokeV = smoothstep(0.16, 0.08, abs(f.x - 0.25 - 0.4 * hash(cell + seed + 3.0))) * step(abs(f.y), 0.8);
        float strokeH = smoothstep(0.18, 0.08, abs(f.y - (hash(cell + seed + 5.0) - 0.5) * 1.2)) * step(abs(f.x - 0.5), 0.38);
        img = mix(img, 0.88, on * max(strokeV, strokeH * step(0.5, hash(cell + seed + 7.0))));
      }
    }
    return img;
  }
  float cartoon(vec2 p, float lt){
    float img = 0.86;
    img = paint(img, sdBox(p - vec2(0.3, 0.42), vec2(0.13, 0.12)), 0.62);                    // 집
    img = paint(img, sdSeg(p, vec2(0.14, 0.54), vec2(0.30, 0.66)) - 0.012, 0.5);
    img = paint(img, sdSeg(p, vec2(0.30, 0.66), vec2(0.46, 0.54)) - 0.012, 0.5);
    for (int i = 0; i < 14; i++) img = paint(img, sdBox(p - vec2(0.62 + float(i) * 0.08, 0.33), vec2(0.008, 0.05)), 0.55);   // 울타리
    img = paint(img, sdBox(p - vec2(0.9, 0.33), vec2(0.9, 0.004)), 0.55);
    img = paint(img, p.y - 0.25, 0.70);                                                       // 땅
    img = paint(img, abs(p.y - 0.25) - 0.003, 0.1);
    float run = lt * 0.16, cx = mod(run, 2.6) - 0.5, mx = cx + 0.42;
    float b = abs(sin(lt * 14.0)) * 0.03, bm = abs(sin(lt * 18.0 + 1.0)) * 0.035;
    // 쥐
    vec2 q = p - vec2(mx, 0.29 + bm);
    img = paint(img, sdEll(q, vec2(0.05, 0.028)), 0.08);
    img = paint(img, length(q - vec2(0.05, 0.02)) - 0.022, 0.08);
    img = paint(img, length(q - vec2(0.038, 0.048)) - 0.015, 0.08);
    img = paint(img, length(q - vec2(0.064, 0.046)) - 0.013, 0.08);
    img = paint(img, sdSeg(q, vec2(-0.05, 0.0), vec2(-0.10, 0.03 + sin(lt * 20.0) * 0.015)) - 0.003, 0.08);
    img = paint(img, length(q - vec2(0.058, 0.026)) - 0.004, 0.9);
    // 고양이
    q = p - vec2(cx, 0.36 + b);
    float lg = sin(lt * 24.0) * 0.05;
    img = paint(img, sdSeg(q, vec2(0.07, -0.03), vec2(0.07 + lg, -0.11 - b)) - 0.012, 0.06);
    img = paint(img, sdSeg(q, vec2(-0.07, -0.03), vec2(-0.07 - lg, -0.11 - b)) - 0.012, 0.06);
    img = paint(img, sdEll(q, vec2(0.12, 0.06)), 0.06);
    img = paint(img, length(q - vec2(0.13, 0.06)) - 0.055, 0.06);
    img = paint(img, sdSeg(q, vec2(0.10, 0.09), vec2(0.095, 0.125)) - 0.020, 0.06);   // 고양이 귀(짧고 뾰족하게)
    img = paint(img, sdSeg(q, vec2(0.165, 0.09), vec2(0.175, 0.125)) - 0.020, 0.06);
    img = paint(img, sdSeg(q, vec2(-0.11, 0.02), vec2(-0.20, 0.10 + sin(lt * 8.0) * 0.03)) - 0.008, 0.06);
    img = paint(img, length(q - vec2(0.155, 0.075)) - 0.012, 0.95);
    img = paint(img, length(q - vec2(0.158, 0.075)) - 0.005, 0.06);
    for (int i = 0; i < 4; i++) img = paint(img, sdSeg(p, vec2(cx - 0.25 - float(i) * 0.03, 0.30 + float(i) * 0.035), vec2(cx - 0.40 - float(i) * 0.05, 0.30 + float(i) * 0.035)) - 0.002, 0.25);   // 속도선
    return img;
  }
  float western(vec2 p, float lt){
    float img = mix(0.78, 0.55, p.y);
    img = paint(img, length(p - vec2(1.40, 0.76)) - 0.08, 0.96);
    img = paint(img, sdBox(p - vec2(0.35, 0.40), vec2(0.20, 0.08)), 0.42);                   // 메사(바위산)
    img = paint(img, sdBox(p - vec2(0.62, 0.37), vec2(0.10, 0.05)), 0.45);
    img = paint(img, sdBox(p - vec2(1.25, 0.39), vec2(0.16, 0.07)), 0.44);
    img = paint(img, p.y - 0.32, 0.62);
    for (int i = 0; i < 2; i++) {   // 선인장
      vec2 c = vec2(i == 0 ? 0.22 : 1.55, 0.32);
      img = paint(img, sdBox(p - c - vec2(0.0, 0.12), vec2(0.022, 0.12)) - 0.006, 0.12);
      img = paint(img, sdBox(p - c - vec2(-0.05, 0.13), vec2(0.012, 0.05)) - 0.006, 0.12);
      img = paint(img, sdBox(p - c - vec2(-0.03, 0.085), vec2(0.03, 0.01)) - 0.004, 0.12);
      img = paint(img, sdBox(p - c - vec2(0.05, 0.17), vec2(0.012, 0.045)) - 0.006, 0.12);
      img = paint(img, sdBox(p - c - vec2(0.03, 0.13), vec2(0.03, 0.01)) - 0.004, 0.12);
    }
    // 말 탄 카우보이(오른쪽 → 왼쪽으로 달린다)
    float hx = 2.0 - mod(lt * 0.14, 2.6), g = lt * 16.0, by = abs(sin(g)) * 0.015;
    vec2 q = p - vec2(hx, 0.40 + by);
    img = paint(img, sdEll(q, vec2(0.10, 0.045)), 0.07);
    img = paint(img, sdSeg(q, vec2(-0.07, 0.02), vec2(-0.12, 0.09)) - 0.022, 0.07);
    img = paint(img, sdEll(q - vec2(-0.15, 0.10), vec2(0.04, 0.02)), 0.07);
    img = paint(img, sdSeg(q, vec2(0.09, 0.01), vec2(0.15, -0.04 + sin(g * 0.5) * 0.02)) - 0.008, 0.07);
    for (int i = 0; i < 4; i++) {
      float ph = g + float(i) * 1.6, lx = (i < 2 ? -0.06 : 0.06) + float(i % 2) * 0.02;
      img = paint(img, sdSeg(q, vec2(lx, -0.02), vec2(lx + sin(ph) * 0.05, -0.10 - by)) - 0.007, 0.07);
    }
    img = paint(img, sdSeg(q, vec2(0.0, 0.04), vec2(0.01, 0.12)) - 0.018, 0.07);              // 사람
    img = paint(img, length(q - vec2(0.01, 0.15)) - 0.018, 0.07);
    img = paint(img, sdBox(q - vec2(0.01, 0.168), vec2(0.04, 0.004)), 0.07);                   // 모자
    img = paint(img, sdBox(q - vec2(0.01, 0.18), vec2(0.018, 0.012)), 0.07);
    img = paint(img, sdSeg(q, vec2(0.0, 0.10), vec2(-0.06, 0.07)) - 0.006, 0.07);
    for (int i = 0; i < 5; i++) { float k = float(i); img = mix(img, 0.75, 0.35 * smoothstep(0.04, 0.0, length(p - vec2(hx + 0.16 + k * 0.05, 0.33 + k * 0.01 + 0.01 * sin(lt * 3.0 + k))) - 0.01 * k)); }   // 흙먼지
    return img;
  }
  float park(vec2 p, float lt){
    float img = mix(0.84, 0.66, p.y);
    vec2 c = vec2(0.55, 0.58); float R = 0.28, a0 = lt * 0.25;
    img = paint(img, sdSeg(p, c, vec2(0.40, 0.22)) - 0.008, 0.15);                              // 대관람차 받침
    img = paint(img, sdSeg(p, c, vec2(0.70, 0.22)) - 0.008, 0.15);
    img = paint(img, abs(length(p - c) - R) - 0.006, 0.12);
    img = paint(img, abs(length(p - c) - R * 0.55) - 0.003, 0.2);
    for (int i = 0; i < 10; i++) {
      float a = a0 + float(i) * 0.6283; vec2 e = c + R * vec2(cos(a), sin(a));
      img = paint(img, sdSeg(p, c, e) - 0.002, 0.2);
      img = paint(img, sdBox(p - e - vec2(0.0, -0.03), vec2(0.022, 0.02)), 0.10);
      img = paint(img, sdSeg(p, e, e - vec2(0.0, 0.012)) - 0.002, 0.1);
    }
    img = paint(img, length(p - c) - 0.02, 0.1);
    float tx = p.x, ty = 0.36 + 0.13 * sin((tx - 0.95) * 7.0) * smoothstep(0.92, 1.0, tx) * smoothstep(1.78, 1.70, tx);   // 롤러코스터
    if (tx > 0.92 && tx < 1.78) {
      img = paint(img, abs(p.y - ty) - 0.005, 0.1);
      if (mod(tx * 30.0, 1.0) < 0.15 && p.y < ty && p.y > 0.22) img = 0.25;
      float cxp = 0.95 + mod(lt * 0.22, 0.8), cyp = 0.36 + 0.13 * sin((cxp - 0.95) * 7.0) * smoothstep(0.92, 1.0, cxp) * smoothstep(1.78, 1.70, cxp);
      img = paint(img, sdBox(p - vec2(cxp, cyp + 0.022), vec2(0.03, 0.016)), 0.06);
    }
    for (int i = 0; i < 3; i++) {   // 줄무늬 천막
      vec2 t0 = vec2(0.15 + float(i) * 0.65, 0.22);
      vec2 q = p - t0;
      float tri = max(abs(q.x) * 1.4 + q.y - 0.16, -q.y);
      img = mix(img, mod(floor(q.x * 40.0), 2.0) < 1.0 ? 0.92 : 0.25, smoothstep(0.003, -0.001, tri));
    }
    img = paint(img, p.y - 0.12 - 0.03 * noise(vec2(p.x * 40.0, 1.0)) - 0.01 * sin(lt * 5.0 + p.x * 30.0), 0.12);   // 구경꾼 머리들
    return img;
  }
  float film(vec2 uv, float tm){
    float fr = floor(tm * 18.0);
    uv += (vec2(hash(vec2(fr, 1.0)), hash(vec2(fr, 2.0))) - 0.5) * 0.004;
    vec2 p = vec2(uv.x * 1.79, uv.y);
    float cyc = mod(tm, 72.0), img, lt, len;
    if (cyc < 4.0) { lt = cyc; len = 4.0; img = titleCard(p, uv, 1.0); }
    else if (cyc < 24.0) { lt = cyc - 4.0; len = 20.0; img = cartoon(p, lt); }
    else if (cyc < 28.0) { lt = cyc - 24.0; len = 4.0; img = titleCard(p, uv, 2.0); }
    else if (cyc < 48.0) { lt = cyc - 28.0; len = 20.0; img = western(p, lt); }
    else if (cyc < 52.0) { lt = cyc - 48.0; len = 4.0; img = titleCard(p, uv, 3.0); }
    else { lt = cyc - 52.0; len = 20.0; img = park(p, lt); }
    float iris = clamp(min(lt, len - lt) * 1.4, 0.0, 1.2);
    img *= smoothstep(iris, iris - 0.01, length(p - vec2(0.895, 0.5)));
    img *= 0.86 + 0.26 * hash(floor(uv * vec2(300.0, 220.0)) + fr);
    if (hash(vec2(fr, 7.0)) > 0.55) img *= 1.0 - 0.55 * smoothstep(0.002, 0.0, abs(uv.x - hash(vec2(fr, 9.0))));
    if (hash(vec2(fr, 11.0)) > 0.8) img *= 1.0 - 0.7 * smoothstep(0.008, 0.0, length(uv - vec2(hash(vec2(fr, 12.0)), hash(vec2(fr, 13.0)))));
    img *= 1.0 - 0.75 * pow(length((uv - 0.5) * vec2(1.0, 1.3)), 2.2);
    return max(img, 0.0);
  }
  void main(){
    vec3 N = normalize(vN), V = normalize(uEye - vW);
    if (dot(N, V) < 0.0) N = -N;
    if (uMode == 12) {   // 영사기 빛줄기(더하기 섞기): 옆에서 볼수록 옅고, 먼지가 떠다닌다
      float soft = pow(abs(dot(N, V)), 2.0);
      float dust = 0.55 + 0.45 * noise(vW.xy * 5.0 + vec2(uFilm * 0.15, uFilm * 0.05)) * noise(vW.zy * 9.0 - uFilm * 0.1);
      o = vec4(uEmit * soft * dust * (0.25 + 0.75 * vTint), 1.0); return;
    }
    vec3 alb = uAlbedo, emit = uEmit; float spec = uSpec, gloss = uGloss, metal = 0.0, alpha = 1.0, wrap = 0.0;
    if (uMode == 8) wrap = 0.6;
    if (uMode == 1) {   // 나뭇결(참나무)
      vec3 q = vL;
      float g = noise(vec2(q.x * 6.0 + q.z * 3.0, q.y * 90.0 + noise(q.xz * 20.0) * 3.0));
      float ray = smoothstep(0.92, 1.0, noise(vec2(q.x * 40.0 + q.z * 40.0, q.y * 6.0)));   // 참나무 무늬결
      alb *= (0.78 + 0.34 * g) * (1.0 + 0.25 * ray);
    }
    if (uMode == 2) { metal = 1.0; alb *= 0.9 + 0.12 * noise(vW.xy * vec2(40.0, 400.0)); }
    if (uMode == 3) alb *= 0.92 + 0.10 * noise(vW.xy * vec2(300.0, 60.0));                  // 롤 종이
    if (uMode == 4) alb *= 0.80 + 0.22 * noise(vec2(vL.x * 30.0, atan(vL.z, vL.y) * 40.0));  // 감긴 롤
    if (uMode == 5) emit = uEmit * vTint;                                                   // 롤 구멍(트래커 위에서 빛난다)
    if (uMode == 6) {   // 나무 마루
      vec2 p = vec2(vW.x * 1.1, vW.z * 6.5); float row = floor(p.y); p.x += hash(vec2(row, 3.0)) * 7.0;
      vec2 c = floor(p), f = fract(p);
      float edge = min(min(f.x, 1.0 - f.x) * 6.0, min(f.y, 1.0 - f.y)), h = hash(c);
      float g = noise(vec2(vW.x * 28.0, vW.z * 190.0 + h * 9.0));
      alb *= (0.65 + 0.55 * h) * (0.8 + 0.3 * g) * mix(0.35, 1.0, smoothstep(0.0, 0.06, edge));
      spec *= smoothstep(0.0, 0.08, edge);
    }
    if (uMode == 7) {   // 벨벳 커튼 주름
      float fx = vW.x * 24.0 + noise(vec2(vW.x * 3.0, vW.y * 0.8)) * 2.0, fold = 0.5 + 0.5 * sin(fx);
      alb *= 0.30 + 0.95 * fold * fold;
      N = normalize(N + vec3(cos(fx) * 0.5, 0.0, 0.0));
    }
    if (uMode == 9) { vec4 t = texture(uTex, vL.xy + 0.5); alpha = t.a; if (alpha < 0.02) discard; metal = 1.0; }
    if (uMode == 11) { alb = vec3(0.0); spec = 0.0; emit = uEmit * film(vL.xy + 0.5, uFilm); }   // 은막
    vec3 diff = vec3(0.0), spc = vec3(0.0);
    diff += uDirC * max(0.0, dot(N, normalize(uDirL)));
    vec3 L = uLampP - vW; float dl = length(L); L /= dl;
    addLight(L, uLampC / (1.0 + dl * dl * 0.35), N, V, gloss, diff, spc, wrap);
    vec3 K = uKeyP - vW; float dk = length(K); K /= dk;
    addLight(K, uKeyC / (1.0 + dk * dk * 1.2), N, V, gloss, diff, spc, wrap);
    for (int i = 0; i < NL; i++) {
      if (i >= uNL) break;
      vec3 Lp = uLP[i].xyz - vW; float d = length(Lp); Lp /= max(d, 1e-4);
      float r = uLP[i].w; addLight(Lp, uLC[i] / (1.0 + d * d / (r * r)), N, V, gloss, diff, spc, wrap);
    }
    vec3 amb = mix(uAmbDn, uAmbUp, N.y * 0.5 + 0.5);
    vec3 specTint = metal > 0.5 ? alb : vec3(1.0);
    vec3 col = alb * (amb + diff) * (metal > 0.5 ? 0.35 : 1.0) + spc * spec * specTint;
    float fr = pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 R = reflect(-V, N);
    vec3 env = mix(vec3(0.004, 0.004, 0.006), vec3(0.03, 0.03, 0.034), smoothstep(-0.2, 0.9, R.y));
    col += env * (0.05 + 0.95 * fr) * spec * specTint;
    if (uMode == 9) emit += alb * 0.03;
    if (uMode == 8) { float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5); col += alb * (0.045 + rim * 0.10) + vec3(0.05, 0.035, 0.02) * rim; }
    float fd = length(vW.xz - vec2(0.4, 0.0));
    col *= exp(-max(0.0, fd - 4.2) * 0.5);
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
    c *= mix(0.45, 1.0, smoothstep(1.05, 0.25, length(q)));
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
    oak: { mode: 1, albedo: [0.34, 0.18, 0.075], spec: 0.40, gloss: 45 },
    oakDark: { mode: 1, albedo: [0.12, 0.055, 0.022], spec: 0.45, gloss: 55 },
    inside: { mode: 0, albedo: [0.025, 0.018, 0.014], spec: 0.05, gloss: 8 },
    ivory: { mode: 0, albedo: [0.80, 0.76, 0.66], spec: 0.5, gloss: 70 },
    ebony: { mode: 0, albedo: [0.018, 0.016, 0.015], spec: 0.7, gloss: 90 },
    felt: { mode: 0, albedo: [0.30, 0.025, 0.035], spec: 0.05, gloss: 6 },
    gold: { mode: 2, albedo: [0.86, 0.62, 0.27], spec: 1.0, gloss: 60 },
    pipe: { mode: 2, albedo: [0.78, 0.74, 0.66], spec: 1.0, gloss: 90 },
    pipeWood: { mode: 1, albedo: [0.44, 0.27, 0.12], spec: 0.3, gloss: 30 },
    iron: { mode: 2, albedo: [0.10, 0.10, 0.11], spec: 0.6, gloss: 30 },
    mouth: { mode: 0, albedo: [0.006, 0.005, 0.004], spec: 0.1, gloss: 10 },
    paper: { mode: 3, albedo: [0.72, 0.66, 0.52], spec: 0.05, gloss: 8 },
    spool: { mode: 4, albedo: [0.66, 0.60, 0.46], spec: 0.08, gloss: 10 },
    hole: { mode: 5, albedo: [0.012, 0.010, 0.008], spec: 0.0, gloss: 4 },
    drumHead: { mode: 0, albedo: [0.72, 0.66, 0.54], spec: 0.15, gloss: 20 },
    shell: { mode: 0, albedo: [0.32, 0.035, 0.035], spec: 0.7, gloss: 70 },
    cymbal: { mode: 2, albedo: [0.88, 0.66, 0.30], spec: 1.0, gloss: 50 },
    floor: { mode: 6, albedo: [0.13, 0.07, 0.035], spec: 0.35, gloss: 40 },
    wall: { mode: 0, albedo: [0.030, 0.020, 0.018], spec: 0.05, gloss: 8 },
    stage: { mode: 1, albedo: [0.07, 0.035, 0.018], spec: 0.3, gloss: 30 },
    curtain: { mode: 7, albedo: [0.28, 0.018, 0.025], spec: 0.25, gloss: 12 },
    black: { mode: 0, albedo: [0.006, 0.006, 0.006], spec: 0.05, gloss: 8 },
    screen: { mode: 11, albedo: [0, 0, 0], spec: 0, gloss: 8 },
    beam: { mode: 12, albedo: [0, 0, 0], spec: 0, gloss: 8 },
    decal: { mode: 9, albedo: [0.92, 0.70, 0.32], spec: 1.0, gloss: 60 },
    cord: { mode: 0, albedo: [0.55, 0.48, 0.36], spec: 0.1, gloss: 10 },
    lampShade: { mode: 0, albedo: [0.10, 0.30, 0.12], spec: 0.8, gloss: 80 },
    tube: { mode: 0, albedo: [0.025, 0.022, 0.020], spec: 0.5, gloss: 40 },
    motor: { mode: 2, albedo: [0.16, 0.24, 0.20], spec: 0.7, gloss: 40 },
    copper: { mode: 2, albedo: [0.80, 0.42, 0.24], spec: 1.0, gloss: 60 },
    leather: { mode: 0, albedo: [0.17, 0.085, 0.045], spec: 0.25, gloss: 18 },
    spruce: { mode: 1, albedo: [0.55, 0.38, 0.18], spec: 0.35, gloss: 40 },
    wire: { mode: 2, albedo: [0.85, 0.80, 0.70], spec: 1.0, gloss: 90 },
    rosewood: { mode: 1, albedo: [0.30, 0.10, 0.05], spec: 0.6, gloss: 60 },
    bulb: { mode: 0, albedo: [0.30, 0.24, 0.16], spec: 1.0, gloss: 120 },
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
      return { vao, count: data.length / 6 };
    };
    // 위치 · 법선 · 세기(7개씩): 롤 구멍 · 영사기 빛줄기
    const upload7 = (data, dynamic) => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      if (dynamic) gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW); else gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
      gl.bindVertexArray(null);
      return { vao, buf, count: dynamic ? 0 : data.length / 7 };
    };
    const triVao = gl.createVertexArray(); gl.bindVertexArray(triVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // ---- 움직이지 않는 것들 ----
    const statics = [];
    const groups = {};
    const push = (mat, data, m) => { const d = m ? xform(data, m) : data; const g = groups[mat] || (groups[mat] = []); for (let i = 0; i < d.length; i++) g.push(d[i]); };
    const B = (mat, sx, sy, sz, x, y, z) => push(mat, box(sx, sy, sz), T(x, y, z));
    const segM0 = (a, b, r) => {
      const y = sub(b, a), L = Math.hypot(...y) || 1e-6, yn = sc(y, 1 / L), ref = Math.abs(yn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const x = nrm([yn[1] * ref[2] - yn[2] * ref[1], yn[2] * ref[0] - yn[0] * ref[2], yn[0] * ref[1] - yn[1] * ref[0]]);
      const z = [x[1] * yn[2] - x[2] * yn[1], x[2] * yn[0] - x[0] * yn[2], x[0] * yn[1] - x[1] * yn[0]];
      return new Float32Array([x[0] * r, x[1] * r, x[2] * r, 0, y[0], y[1], y[2], 0, z[0] * r, z[1] * r, z[2] * r, 0, a[0], a[1], a[2], 1]);
    };
    const PD = PZ1 - PZ0, PZM = (PZ0 + PZ1) / 2;
    // 피아노 몸통
    B("oakDark", PW + 0.02, 0.08, PD + 0.03, 0, 0.04, PZM);                        // 밑받침
    for (const s of [-1, 1]) B("oak", 0.06, PH, PD, s * (PW / 2 - 0.03), PH / 2, PZM);   // 옆판
    B("oak", PW, PH, 0.03, 0, PH / 2, PZ0 + 0.015);                                 // 뒤판
    B("oak", PW - 0.10, 0.56, 0.03, 0, 0.36, PZ1 - 0.04);                           // 아래 앞판
    for (const s of [-1, 1]) {
      B("oakDark", 0.56, 0.38, 0.012, s * 0.34, 0.37, PZ1 - 0.022);                // 아래 앞판 장식 판
      B("oak", 0.50, 0.32, 0.010, s * 0.34, 0.37, PZ1 - 0.014);
    }
    B("oak", PW - 0.10, 0.05, 0.24, 0, 0.675, 0.38);                                // 건반 받침
    for (const s of [-1, 1]) B("oak", 0.08, 0.09, 0.25, s * 0.655, 0.700, 0.375);    // 건반 양옆 볼
    B("oakDark", 1.24, 0.035, 0.02, 0, 0.690, 0.495);                               // 건반 앞 레일
    B("oak", PW - 0.10, 0.11, 0.05, 0, 0.790, 0.305);                               // 건반 뒤 레일(명패 · 스톱 · 버튼)
    B("felt", 1.23, 0.008, 0.012, 0, 0.738, 0.334);                                 // 건반 뒤 빨간 펠트
    // 위 앞판: 가운데 기둥 · 양옆 · 위아래 띠(창 두 개가 뚫린 틀)
    const FZ = 0.285;
    B("oak", 0.24, 0.42, 0.03, 0, 1.06, FZ);
    for (const s of [-1, 1]) B("oak", 0.24, 0.42, 0.03, s * 0.60, 1.06, FZ);
    B("oak", PW - 0.10, 0.07, 0.035, 0, 1.285, FZ);
    B("oak", PW - 0.10, 0.03, 0.035, 0, 0.855, FZ);
    for (const x of WIN_X) {   // 창틀 금테
      B("gold", WIN_W + 0.012, 0.008, 0.008, x, WIN_Y1 + 0.004, FZ + 0.017);
      B("gold", WIN_W + 0.012, 0.008, 0.008, x, WIN_Y0 - 0.004, FZ + 0.017);
      for (const s of [-1, 1]) B("gold", 0.008, WIN_Y1 - WIN_Y0 + 0.016, 0.008, x + s * (WIN_W / 2 + 0.004), (WIN_Y0 + WIN_Y1) / 2, FZ + 0.017);
      for (const s of [-1, 1]) B("inside", 0.02, WIN_Y1 - WIN_Y0, 0.12, x + s * (WIN_W / 2 + 0.01), (WIN_Y0 + WIN_Y1) / 2, 0.22);   // 창 안쪽 옆벽
    }
    B("inside", PW - 0.14, 0.44, 0.01, 0, 1.06, 0.165);                             // 창 안쪽 뒷벽
    for (const s of [-1, 1]) {   // 위 앞판 양옆 둥근 기둥
      push("oak", lathe([[0, 0.024], [0.03, 0.03], [0.05, 0.02], [0.38, 0.02], [0.40, 0.03], [0.43, 0.024]], 14), T(s * 0.725, 0.85, 0.31));
    }
    B("oak", PW + 0.05, 0.035, PD + 0.06, 0, PH + 0.0175, PZM + 0.015);             // 뚜껑
    B("oakDark", PW + 0.09, 0.05, 0.05, 0, PH - 0.02, PZ1 + 0.02);                   // 앞 처마
    // 페달 4개 + 효과 페달 2개
    B("oakDark", 0.62, 0.04, 0.10, 0, 0.02, PZ1 + 0.04);
    // 페달: 피아노 페달 넷(가운데) + 효과 페달 둘(오른쪽). 효과 페달 중 0.30 자리는 큰북 페달이라 따로 그린다(밟으면 내려간다)
    for (const x of [-0.12, -0.04, 0.04, 0.12, 0.38]) B("gold", 0.024, 0.016, 0.12, x, 0.045, PZ1 + 0.09);
    const DRUM_PEDAL = { x: 0.30, y: 0.045, z: PZ1 + 0.03 };
    // 연주자 의자
    B("oakDark", 0.70, 0.045, 0.34, 0.0, 0.475, 0.78);
    B("felt", 0.66, 0.035, 0.30, 0.0, 0.515, 0.78);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B("oakDark", 0.04, 0.46, 0.04, sx * 0.31, 0.23, 0.78 + sz * 0.13);

    // 양옆 가구(같은 틀): 앞이 열린 넓은 상자를 칸막이로 둘로 나눈다. 악기와 기계는 모두 이 안에 들어간다.
    const CD = CZ1 - CZ0, CZM = (CZ0 + CZ1) / 2;
    const chest = (x0, x1, xm, shelfX0, shelfX1) => {
      const W = x1 - x0, XM = (x0 + x1) / 2;
      B("oakDark", W + 0.02, 0.08, CD + 0.03, XM, 0.04, CZM);
      for (const x of [x0 + 0.025, x1 - 0.025]) B("oak", 0.05, CHT, CD, x, CHT / 2, CZM);
      B("oak", W, CHT, 0.03, XM, CHT / 2, CZ0 + 0.015);
      B("inside", W - 0.10, CHT - 0.1, 0.01, XM, CHT / 2, CZ0 + 0.035);
      B("oak", W + 0.05, 0.035, CD + 0.06, XM, CHT + 0.0175, CZM + 0.015);          // 윗판
      B("oakDark", W + 0.09, 0.05, 0.05, XM, CHT - 0.02, CZ1 + 0.02);
      B("oak", 0.04, CHT - 0.16, CD - 0.04, xm, CHT / 2, CZM);                       // 칸막이
      for (const x of [x0 + 0.04, x1 - 0.04, xm]) B("oak", 0.08, CHT - 0.08, 0.045, x, CHT / 2, CZ1);   // 앞 기둥
      B("oak", shelfX1 - shelfX0, 0.03, CD - 0.04, (shelfX0 + shelfX1) / 2, 0.665, CZM);   // 한쪽 칸만 선반
      B("oak", shelfX1 - shelfX0, 0.05, 0.045, (shelfX0 + shelfX1) / 2, 0.665, CZ1);
      B("oak", W, 0.09, 0.045, XM, CHT - 0.065, CZ1);                                // 위 띠(전구)
      B("gold", W - 0.12, 0.006, 0.006, XM, CHT - 0.115, CZ1 + 0.024);
      B("oak", W, 0.08, 0.045, XM, 0.12, CZ1);                                       // 아래 띠
    };
    chest(LX0, LX1, LMID, LX0 + 0.04, LMID);
    chest(RX0, RX1, RMID, RMID, RX1 - 0.04);
    // 피아노와 양옆 가구를 잇는 고무 관 다발(축 늘어진다)
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) {
      const xa = s * (PW / 2 + 0.002), xb = s * (s > 0 ? RX0 : -LX1) - s * 0.002, y = 0.40 + i * 0.035, z = -0.20 + i * 0.045, sag = 0.10 + i * 0.012;
      let prev = [xa, y, z];
      for (let k = 1; k <= 8; k++) { const u = k / 8, p = [xa + (xb - xa) * u, y - Math.sin(u * Math.PI) * sag, z]; push("tube", xform(lathe([[0, 0.0001], [0, 1], [1, 1], [1, 0.0001]], 8), segM0(prev, p, 0.008))); prev = p; }
    }
    // 줄 걸이: 피아노 오른쪽 위에서 앞으로 뻗은 팔
    B("oakDark", 0.035, 0.035, 0.46, 0.72, PH - 0.03, 0.47);
    B("oakDark", 0.06, 0.06, 0.06, 0.72, PH - 0.03, 0.25);
    // 무대: 오케스트라 석 벽 · 무대 바닥 · 은막 · 가림막 · 커튼
    push("floor", [-8, 0, -1.0, 0, 1, 0, 8, 0, -1.0, 0, 1, 0, 8, 0, 8, 0, 1, 0, -8, 0, -1.0, 0, 1, 0, 8, 0, 8, 0, 1, 0, -8, 0, 8, 0, 1, 0]);
    B("stage", 16, 0.95, 0.06, 0, 0.475, -1.0);                                       // 오케스트라 석 앞벽
    B("oakDark", 16, 0.05, 0.12, 0, 0.97, -0.98);                                      // 무대 끝 테
    push("stage", [-8, 0.95, -6, 0, 1, 0, 8, 0.95, -6, 0, 1, 0, 8, 0.95, -1.0, 0, 1, 0, -8, 0.95, -6, 0, 1, 0, 8, 0.95, -1.0, 0, 1, 0, -8, 0.95, -1.0, 0, 1, 0]);
    push("wall", [-8, 0.95, -3.4, 0, 0, 1, 8, 0.95, -3.4, 0, 0, 1, 8, 6, -3.4, 0, 0, 1, -8, 0.95, -3.4, 0, 0, 1, 8, 6, -3.4, 0, 0, 1, -8, 6, -3.4, 0, 0, 1]);
    const SCR = { x: 0.0, y: 2.75, w: 5.0, h: 2.8, z: -3.36 };
    B("black", SCR.w + 0.5, SCR.h + 0.4, 0.04, SCR.x, SCR.y, SCR.z - 0.03);           // 검은 가림막
    for (const s of [-1, 1]) push("curtain", box(1.8, 5.0, 0.25), T(SCR.x + s * (SCR.w / 2 + 1.1), 0.95 + 2.5, -3.1));
    push("curtain", box(SCR.w + 3.6, 0.6, 0.3), T(SCR.x, SCR.y + SCR.h / 2 + 0.55, -3.05));
    for (const [mat, data] of Object.entries(groups)) statics.push({ g: upload(data), mat: MAT[mat] });

    const quad = upload(quadXY());
    const unitBox = upload(roundedBox(1, 1, 1, 0.06, 1));
    const sharpBox = upload(box(1, 1, 1));
    const cylXu = upload(cylX(1, 1, 28));
    // 영사기 빛줄기: 관객석 뒤 영사실 창에서 은막까지 퍼지는 네모뿔대(세기 = 은막 쪽으로 갈수록 1)
    const PROJ = [0.0, 3.8, 10.0];
    const beam = upload7((() => {
      const a = [[-0.05, -0.04], [0.05, -0.04], [0.05, 0.04], [-0.05, 0.04]].map(([x, y]) => [PROJ[0] + x, PROJ[1] + y, PROJ[2]]);
      const b = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [SCR.x + x * SCR.w / 2, SCR.y + y * SCR.h / 2, SCR.z + 0.02]);
      const out = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, n = nrm([(a[i][0] + a[j][0] + b[i][0] + b[j][0]) / 4 - (SCR.x + PROJ[0]) / 2, (a[i][1] + a[j][1] + b[i][1] + b[j][1]) / 4 - (SCR.y + PROJ[1]) / 2, 0]);
        const P = (p, w) => [...p, ...n, w];
        out.push(...P(a[i], 0), ...P(b[i], 1), ...P(b[j], 1), ...P(a[i], 0), ...P(b[j], 1), ...P(a[j], 0));
      }
      return out;
    })(), false);

    // ---- 오르간(왼쪽 가구 오른칸): 바람통 위에 뒤줄 나무 플루트(가운데가 크다), 앞줄 금속 바이올린(양끝이 크다) ----
    const PIPE_Y0 = 0.25, INNER = (LX1 - 0.06) - (LMID + 0.04) - 0.06, PXM = (LMID + LX1) / 2;
    statics.push({ g: unitBox, mat: MAT.oak, model: chain(T(PXM, 0.17, CZM - 0.02), S(INNER + 0.06, 0.16, CD - 0.10)) });       // 바람통(파이프가 꽂힌다)
    statics.push({ g: unitBox, mat: MAT.gold, model: chain(T(PXM, PIPE_Y0 - 0.004, CZM + 0.33 - 0.10), S(INNER + 0.04, 0.006, 0.006)) });
    const flutePipes = [], violinPipes = [];
    for (let k = 0; k < FLUTE_N; k++) {
      const slot = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2);
      const h = 0.30 + 0.60 * Math.pow(2, -k / 9), w = 0.022 + 0.026 * Math.pow(2, -k / 10);
      flutePipes.push({ x: PXM + slot * (INNER / FLUTE_N), z: CZM - 0.12, h, w });
    }
    for (let k = 0; k < VIOLIN_N; k++) {
      const order = k % 2 ? VIOLIN_N - 1 - (k >> 1) : (k >> 1);   // 낮은 음부터 양끝 → 가운데
      const h = 0.24 + 0.62 * Math.pow(2, -k / 12), r = 0.007 + 0.005 * Math.pow(2, -k / 14);
      violinPipes.push({ x: PXM - INNER / 2 + (order + 0.5) * (INNER / VIOLIN_N), z: CZM + 0.07, h, r });
    }
    const violinGeo = violinPipes.map(p => upload(lathe([[0, 0.0012], [0.05, p.r * 0.95], [0.06, p.r], [p.h, p.r], [p.h + 0.002, p.r * 0.85], [p.h + 0.002, 0.0001]], 14)));
    const violinMouth = violinPipes.map(p => upload(xform(quadXY(), chain(T(0, 0.08, p.r + 0.0005), S(p.r * 1.2, p.r * 1.0, 1)))));
    for (const [y, z] of [[PIPE_Y0 + 0.22, CZM - 0.12 + 0.035], [PIPE_Y0 + 0.16, CZM + 0.07 + 0.02]]) statics.push({ g: upload(box(INNER + 0.04, 0.012, 0.008)), mat: MAT.iron, model: T(PXM, y, z) });   // 파이프 받침 쇠막대

    // ---- 왼쪽 가구 왼칸 기계: 아래 = 전기 모터 → 벨트 → 송풍기 플라이휠, 위 = 바람통(가죽 주름) · 압력계 ----
    const MX = (LX0 + LMID) / 2;
    const MOTOR = { x: MX - 0.22, y: 0.30, z: -0.02, r: 0.10, len: 0.28 }, PUL = { x: MX - 0.22, y: 0.30, r: 0.048 };
    const BLOW = { x: MX + 0.17, y: 0.40, z: -0.03, r: 0.21, len: 0.24 }, FLY = { x: MX + 0.17, y: 0.40, r: 0.20 }, WHEEL_Z = 0.145;
    statics.push({ g: cylXu, mat: MAT.motor, model: chain(T(MOTOR.x, MOTOR.y, MOTOR.z), RY(Math.PI / 2), S(MOTOR.len, MOTOR.r, MOTOR.r)) });
    for (let i = 0; i < 6; i++) statics.push({ g: cylXu, mat: MAT.iron, model: chain(T(MOTOR.x, MOTOR.y, MOTOR.z - MOTOR.len / 2 + 0.03 + i * 0.044), RY(Math.PI / 2), S(0.008, MOTOR.r + 0.008, MOTOR.r + 0.008)) });   // 냉각 핀
    statics.push({ g: cylXu, mat: MAT.copper, model: chain(T(MOTOR.x, MOTOR.y, MOTOR.z + MOTOR.len / 2 + 0.008), RY(Math.PI / 2), S(0.016, MOTOR.r * 0.8, MOTOR.r * 0.8)) });
    statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(MOTOR.x, 0.17, MOTOR.z), S(0.22, 0.06, 0.24)) });
    statics.push({ g: cylXu, mat: MAT.iron, model: chain(T(MOTOR.x, MOTOR.y, (MOTOR.z + MOTOR.len / 2 + WHEEL_Z) / 2), RY(Math.PI / 2), S(WHEEL_Z - MOTOR.z - MOTOR.len / 2, 0.012, 0.012)) });
    statics.push({ g: cylXu, mat: MAT.iron, model: chain(T(BLOW.x, BLOW.y, BLOW.z), RY(Math.PI / 2), S(BLOW.len, BLOW.r, BLOW.r)) });
    statics.push({ g: cylXu, mat: MAT.gold, model: chain(T(BLOW.x, BLOW.y, BLOW.z + BLOW.len / 2 + 0.004), RY(Math.PI / 2), S(0.008, BLOW.r * 0.35, BLOW.r * 0.35)) });
    statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(BLOW.x, 0.17, BLOW.z), S(0.30, 0.06, 0.22)) });
    statics.push({ g: unitBox, mat: MAT.oak, model: chain(T(LMID - 0.10, 0.60, CZ0 + 0.11), S(0.11, 0.70, 0.11)) });      // 바람길(나무 관)
    // 전선: 모터에서 뒤판의 배전함으로
    statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(LX0 + 0.16, 0.48, CZ0 + 0.06), S(0.14, 0.18, 0.06)) });
    statics.push({ g: unitBox, mat: MAT.copper, model: chain(T(LX0 + 0.16, 0.52, CZ0 + 0.095), S(0.03, 0.06, 0.01)) });
    { let prev = [MOTOR.x - 0.05, MOTOR.y + MOTOR.r, MOTOR.z - 0.05]; const end = [LX0 + 0.16, 0.40, CZ0 + 0.07];
      for (let k = 1; k <= 6; k++) { const u = k / 6, q = [prev[0] + (end[0] - prev[0]) / (7 - k), MOTOR.y + MOTOR.r + Math.sin(u * Math.PI) * 0.08 + (end[1] - MOTOR.y - MOTOR.r) * u, prev[2] + (end[2] - prev[2]) / (7 - k)]; statics.push({ g: upload(xform(lathe([[0, 0.0001], [0, 1], [1, 1], [1, 0.0001]], 8), segM0(prev, q, 0.007))), mat: MAT.tube }); prev = q; } }
    const wheelData = n => {
      const d = [];
      const ad = (data, m) => { const x = xform(data, m); for (let i = 0; i < x.length; i++) d.push(x[i]); };
      ad(lathe([[-0.5, 0.86], [-0.5, 1.0], [0.5, 1.0], [0.5, 0.86]], 40), RX(Math.PI / 2));
      ad(lathe([[-0.7, 0.0001], [-0.7, 0.16], [0.7, 0.16], [0.7, 0.0001]], 20), RX(Math.PI / 2));
      for (let k = 0; k < n; k++) ad(box(0.74, 0.07, 0.5), chain(RZ(k / n * Math.PI * 2), T(0.5, 0, 0)));
      return d;
    };
    const wheelGeo = upload(wheelData(6));
    const RES = { x: MX, y0: 0.70, w: 0.58, d: CD - 0.20, z: CZM - 0.03 };
    statics.push({ g: unitBox, mat: MAT.oakDark, model: chain(T(RES.x, RES.y0 + 0.015, RES.z), S(RES.w + 0.04, 0.03, RES.d + 0.04)) });
    const GAUGE = { x: LMID - 0.13, y: 1.06, z: CZ1 + 0.03 };
    statics.push({ g: unitBox, mat: MAT.oakDark, model: chain(T(GAUGE.x, GAUGE.y, CZ1 + 0.01), S(0.17, 0.17, 0.02)) });

    // ---- 오른쪽 가구: 왼칸 = 크게 세운 큰북과 심벌, 오른칸 아래 = 기계 현악기(자동 하프 · 만돌린), 위 = 기계 실로폰 ----
    const BX = (RX0 + RMID) / 2;
    const BD = { x: BX + 0.04, y: 0.50, z: 0.0, r: 0.37, d: 0.26 };   // 큰북(앞을 보고 선다). 칸 가운데쯤에 두어 왼쪽 벽에 묻히지 않게
    const CY = { x: BX + 0.22, y: 1.15, z: 0.08, r: 0.22 };          // 심벌(천장에 매단다)
    const drumShell = upload(lathe([[-0.5, 0.0001], [-0.5, 1], [0.5, 1], [0.5, 0.0001]], 40));
    const hoopGeo = upload(lathe([[-0.5, 0.94], [-0.5, 1.04], [0.5, 1.04], [0.5, 0.94]], 40));
    const discGeo = upload(lathe([[0, 0.0001], [0, 1], [0.001, 1], [0.001, 0.0001]], 40));
    const cymGeo = upload(lathe([[0.075, 0.0001], [0.075, 0.10], [0.045, 0.17], [0.026, 0.5], [0.0, 1.0], [-0.008, 1.0], [0.016, 0.5], [0.036, 0.17], [0.066, 0.0001]], 40));   // 가운데가 솟은 접시(위아래 두 겹)
    for (const s of [-1, 1]) statics.push({ g: hoopGeo, mat: MAT.shell, model: chain(T(BD.x, BD.y, BD.z + s * BD.d / 2), RX(Math.PI / 2), S(BD.r, 0.03, BD.r)) });
    statics.push({ g: drumShell, mat: MAT.shell, model: chain(T(BD.x, BD.y, BD.z), RX(Math.PI / 2), S(BD.r * 0.995, BD.d, BD.r * 0.995)) });
    for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; statics.push({ g: unitBox, mat: MAT.gold, model: chain(T(BD.x + Math.cos(a) * (BD.r + 0.014), BD.y + Math.sin(a) * (BD.r + 0.014), BD.z), RZ(a), S(0.014, 0.018, BD.d + 0.02)) }); }   // 조임쇠
    for (const s of [-1, 1]) statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(BD.x + s * 0.22, 0.10, BD.z), RZ(s * 0.5), S(0.025, 0.12, 0.05)) });   // 받침 다리
    statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(CY.x, (CY.y + CHT - 0.11) / 2, CY.z), S(0.007, CHT - 0.11 - CY.y, 0.007)) });
    // 기계 실로폰: 펠트 받침 위에 나무 건반, 아래로 금빛 공명관, 위 가로대에 매달린 공압 망치
    const XY = { x0: RMID + 0.09, x1: RX1 - 0.09, y: 0.86, z: CZM + 0.02 };
    const xyloBars = [];
    for (let k = 0; k < XYLO_N; k++) {
      const x = XY.x0 + (k + 0.5) * (XY.x1 - XY.x0) / XYLO_N, len = 0.26 - k * 0.006;
      xyloBars.push({ x, len, w: (XY.x1 - XY.x0) / XYLO_N * 0.84 });
      statics.push({ g: cylXu, mat: MAT.gold, model: chain(T(x, XY.y - 0.10 - (0.16 - k * 0.005) / 2 + 0.06, XY.z), RZ(Math.PI / 2), S(0.16 - k * 0.005, 0.011, 0.011)) });   // 공명관
    }
    for (const s of [-1, 1]) statics.push({ g: unitBox, mat: MAT.felt, model: chain(T((XY.x0 + XY.x1) / 2, XY.y - 0.016, XY.z + s * 0.07), RZ(-0.04), S(XY.x1 - XY.x0 + 0.02, 0.014, 0.018)) });
    statics.push({ g: unitBox, mat: MAT.oakDark, model: chain(T((XY.x0 + XY.x1) / 2, XY.y - 0.04, XY.z), S(XY.x1 - XY.x0 + 0.06, 0.03, 0.22)) });
    statics.push({ g: unitBox, mat: MAT.iron, model: chain(T((XY.x0 + XY.x1) / 2, XY.y + 0.26, XY.z - 0.10), S(XY.x1 - XY.x0 + 0.04, 0.035, 0.035)) });   // 망치 가로대
    for (const s of [-1, 1]) statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(s > 0 ? XY.x1 + 0.03 : XY.x0 - 0.03, XY.y + 0.12, XY.z - 0.10), S(0.02, 0.30, 0.02)) });
    // 공압 모터 자리(가죽 주머니)와 거기서 뒤판으로 들어가는 관
    const PMOT = [
      { lane: BASS, p: [BD.x + 0.36, 0.17, BD.z + 0.26], s: [0.12, 0.11] },
      { lane: CYM, p: [RMID - 0.12, 0.98, CY.z], s: [0.10, 0.09] },
    ];
    for (const m of PMOT) {
      statics.push({ g: unitBox, mat: MAT.oakDark, model: chain(T(m.p[0], m.p[1] - 0.008, m.p[2]), S(m.s[0] + 0.02, 0.016, m.s[1] + 0.02)) });
      let prev = [m.p[0], m.p[1] - 0.01, m.p[2] - m.s[1] / 2];
      const end = [m.p[0] - 0.04, m.p[1] - 0.06, CZ0 + 0.05];
      for (let k = 1; k <= 5; k++) { const u = k / 5, q = [prev[0] + (end[0] - prev[0]) / (6 - k), m.p[1] - 0.01 - Math.sin(u * Math.PI / 2) * 0.05, prev[2] + (end[2] - prev[2]) / (6 - k)]; statics.push({ g: upload(xform(lathe([[0, 0.0001], [0, 1], [1, 1], [1, 0.0001]], 8), segM0(prev, q, 0.006))), mat: MAT.tube }); prev = q; }
    }
    const BEAT_P = [BD.x + 0.30, 0.20, BD.z + BD.d / 2 + 0.10];
    // 기계 현악기: 세운 울림판 앞에 줄 16개(왼쪽이 낮고 길다), 위는 금빛 조율 핀, 아래는 줄받침.
    // 줄마다 공압 손가락(펠트 피크)이 붙은 가로대가 앞에 있어 음이 오면 줄을 퉁기고, 만돌린처럼 길게 울릴 땐 잘게 떤다.
    const STR = { x0: RMID + 0.10, x1: RX1 - 0.10, yb: 0.17, z: CZM - 0.02 };
    const strings = [];
    for (let k = 0; k < STRING_N; k++) {
      const x = STR.x0 + (k + 0.5) * (STR.x1 - STR.x0) / STRING_N, top = 0.60 - 0.20 * Math.pow(k / (STRING_N - 1), 1.3);
      strings.push({ x, top, r: 0.0022 - k * 0.00007 });
      statics.push({ g: cylXu, mat: MAT.gold, model: chain(T(x, top + 0.012, STR.z + 0.012), RY(Math.PI / 2), S(0.026, 0.0045, 0.0045)) });   // 조율 핀
    }
    statics.push({ g: unitBox, mat: MAT.spruce, model: chain(T((STR.x0 + STR.x1) / 2, 0.39, STR.z - 0.035), S(STR.x1 - STR.x0 + 0.06, 0.46, 0.02)) });   // 울림판
    { // 비스듬한 핀 받침(위쪽 곡선을 따라 짧은 토막들)
      for (let k = 0; k < STRING_N; k++) { const s0 = strings[k]; statics.push({ g: unitBox, mat: MAT.oakDark, model: chain(T(s0.x, s0.top + 0.012, STR.z - 0.012), S((STR.x1 - STR.x0) / STRING_N + 0.002, 0.03, 0.025)) }); }
    }
    statics.push({ g: unitBox, mat: MAT.oakDark, model: chain(T((STR.x0 + STR.x1) / 2, STR.yb - 0.012, STR.z - 0.012), S(STR.x1 - STR.x0 + 0.06, 0.03, 0.03)) });   // 줄받침
    statics.push({ g: unitBox, mat: MAT.ivory, model: chain(T((STR.x0 + STR.x1) / 2, STR.yb + 0.006, STR.z + 0.004), S(STR.x1 - STR.x0, 0.006, 0.008)) });
    const PICK_Y = 0.30;
    statics.push({ g: unitBox, mat: MAT.iron, model: chain(T((STR.x0 + STR.x1) / 2, PICK_Y, STR.z + 0.075), S(STR.x1 - STR.x0 + 0.08, 0.022, 0.022)) });   // 손가락 가로대
    for (const s of [-1, 1]) statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(s > 0 ? STR.x1 + 0.05 : STR.x0 - 0.05, (PICK_Y + 0.12) / 2, STR.z + 0.075), S(0.02, PICK_Y - 0.12, 0.02)) });
    // 가로대 뒤로 가는 관
    for (const s of [-1, 1]) { let prev = [s > 0 ? STR.x1 + 0.05 : STR.x0 - 0.05, PICK_Y, STR.z + 0.06]; const end = [prev[0], PICK_Y - 0.08, CZ0 + 0.05];
      for (let k = 1; k <= 4; k++) { const q = [prev[0], prev[1] + (end[1] - prev[1]) / (5 - k), prev[2] + (end[2] - prev[2]) / (5 - k)]; statics.push({ g: upload(xform(lathe([[0, 0.0001], [0, 1], [1, 1], [1, 0.0001]], 8), segM0(prev, q, 0.006))), mat: MAT.tube }); prev = q; } }
    statics.push({ g: unitBox, mat: MAT.iron, model: chain(T(RMID - 0.08, 0.955, CY.z), S(0.12, 0.02, 0.06)) });   // 심벌 모터 받침(칸막이에 붙는다)

    // ---- 롤 구멍(매 프레임 다시 만든다) ----
    const HOLE_MAX = 4000, holeData = new Float32Array(HOLE_MAX * 6 * 7);
    const holes = upload7(holeData, true);

    // ---- 이름판 금박 글자(피아노 레일 · 사이드 체스트 위 띠) ----
    const mkDecal = (text, w, h, font) => {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const cx = cv.getContext("2d");
      cx.fillStyle = "#fff"; cx.textAlign = "center"; cx.textBaseline = "middle"; cx.font = font;
      cx.fillText(text, w / 2, h * 0.53);
      const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tx;
    };
    const decals = [
      { tex: mkDecal("MobiBard", 1024, 192, "italic 700 120px Georgia, 'Times New Roman', serif"), model: chain(T(0, 1.287, 0.3030), S(0.26, 0.049, 1)) },
    ];

    // 단위 구(법선 = 위치라 어느 방향에서 빛을 받아도 매끈하다)
    const uSphere = upload((() => {
      const out = [], R = 24, C = 36, P = (i, j) => { const th = i / R * Math.PI, ph = j / C * Math.PI * 2; const v = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)]; return [...v, ...v]; };
      for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { const A = P(i, j), B = P(i + 1, j), Cc = P(i + 1, j + 1), D = P(i, j + 1); out.push(...A, ...B, ...Cc, ...A, ...Cc, ...D); }
      return out;
    })());
    const uCyl = upload(lathe([[0, 0.0001], [0, 1], [1, 1], [1, 0.0001]], 16));
    const coatGeo = upload(lathe([[0, 0.0001], [0, 0.135], [0.06, 0.128], [0.16, 0.112], [0.24, 0.098], [0.27, 0.075], [0.285, 0.045], [0.29, 0.0001]], 22));
    const brimGeo = upload(lathe([[0, 0.0001], [0, 0.175], [0.010, 0.178], [0.016, 0.165], [0.016, 0.0001]], 28));
    const crownGeo = upload(lathe([[0, 0.112], [0.05, 0.105], [0.085, 0.088], [0.105, 0.06], [0.115, 0.0001]], 22));
    const bandGeo = upload(lathe([[0, 0.114], [0.022, 0.111]], 22));
    Object.assign(MAT, {
      skin: { mode: 8, albedo: [0.80, 0.56, 0.45], spec: 0.15, gloss: 16 },
      hair: { mode: 8, albedo: [0.82, 0.62, 0.30], spec: 0.35, gloss: 30 },
      hatG: { mode: 8, albedo: [0.035, 0.22, 0.085], spec: 0.25, gloss: 24 },
      coatG: { mode: 8, albedo: [0.030, 0.20, 0.075], spec: 0.20, gloss: 20 },
      leafG: { mode: 8, albedo: [0.10, 0.48, 0.12], spec: 0.20, gloss: 20 },
      feather: { mode: 8, albedo: [0.82, 0.80, 0.74], spec: 0.10, gloss: 10 },
      sleeve: { mode: 8, albedo: [0.74, 0.72, 0.66], spec: 0.08, gloss: 10 },
      glove: { mode: 8, albedo: [0.16, 0.080, 0.035], spec: 0.20, gloss: 18 },
      boot: { mode: 8, albedo: [0.10, 0.050, 0.025], spec: 0.35, gloss: 30 },
      iris: { mode: 0, albedo: [0.02, 0.30, 0.10], spec: 0.9, gloss: 120 },
      irisL: { mode: 0, albedo: [0.20, 0.75, 0.30], spec: 0.5, gloss: 60 },
      white: { mode: 0, albedo: [0.95, 0.95, 0.95], spec: 0.2, gloss: 20 },
      mouthR: { mode: 0, albedo: [0.30, 0.03, 0.04], spec: 0.3, gloss: 30 },
      tongue: { mode: 0, albedo: [0.80, 0.30, 0.30], spec: 0.2, gloss: 20 },
      blush: { mode: 8, albedo: [0.90, 0.42, 0.40], spec: 0.05, gloss: 8 },
      lash: { mode: 0, albedo: [0.10, 0.05, 0.025], spec: 0.1, gloss: 10 },
      kerchief: { mode: 8, albedo: [0.025, 0.025, 0.03], spec: 0.2, gloss: 20 },
      catW: { mode: 8, albedo: [0.82, 0.80, 0.76], spec: 0.25, gloss: 30 },
      catO: { mode: 8, albedo: [0.80, 0.40, 0.10], spec: 0.2, gloss: 20 },
      catB: { mode: 8, albedo: [0.06, 0.05, 0.05], spec: 0.2, gloss: 20 },
      catRed: { mode: 8, albedo: [0.62, 0.04, 0.04], spec: 0.3, gloss: 30 },
      catPink: { mode: 8, albedo: [0.90, 0.50, 0.52], spec: 0.2, gloss: 20 },
    });
    const CHAR_S = 1.15, CHAR_Y = 0.53 - 0.36 * CHAR_S;          // 의자 방석 위에 엉덩이(지역 y 0.36)가 앉는다
    const CHAR_P = [0.0, CHAR_Y, 0.74], CHAR_YAW = 0;             // 피아노 가운데에 앉아 앞(-z)을 본다
    // 두 마디 팔 IK: 어깨 S에서 손 H까지, 팔꿈치가 pole 쪽으로 굽는다
    function twoBone(Sh, Hd, a, b, pole) {
      let d = sub(Hd, Sh), L = Math.hypot(...d);
      const Lc = clamp(L, Math.abs(a - b) + 1e-3, a + b - 1e-3);
      const dir = sc(d, 1 / (L || 1));
      const Hc = add(Sh, sc(dir, Lc));
      const x = (a * a - b * b + Lc * Lc) / (2 * Lc), h = Math.sqrt(Math.max(0, a * a - x * x));
      let p = sub(pole, sc(dir, pole[0] * dir[0] + pole[1] * dir[1] + pole[2] * dir[2]));
      p = nrm(p);
      return { E: add(add(Sh, sc(dir, x)), sc(p, h)), H: Hc };
    }
    // a → b를 잇는 원통(반지름 r) 모델 행렬
    function segM(a, b, r) {
      const y = sub(b, a), L = Math.hypot(...y) || 1e-6, yn = sc(y, 1 / L);
      const ref = Math.abs(yn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const x = nrm([yn[1] * ref[2] - yn[2] * ref[1], yn[2] * ref[0] - yn[0] * ref[2], yn[0] * ref[1] - yn[1] * ref[0]]);
      const z = [x[1] * yn[2] - x[2] * yn[1], x[2] * yn[0] - x[0] * yn[2], x[0] * yn[1] - x[1] * yn[0]];
      return new Float32Array([x[0] * r, x[1] * r, x[2] * r, 0, y[0], y[1], y[2], 0, z[0] * r, z[1] * r, z[2] * r, 0, a[0], a[1], a[2], 1]);
    }

    // 줄: 앞에서부터 심벌(금빛 손잡이) · 큰북(빨강) · 기적(상아, 긴 관악기 음) · 사이렌(검정, 쓰지 않음). 줄마다 높이와 손잡이 색이 다르다
    const CORDS = [
      { z: 0.69, hy: 0.95, mat: "gold" }, { z: 0.59, hy: 0.88, mat: "felt" },
      { z: 0.49, hy: 1.00, mat: "ivory" }, { z: 0.39, hy: 0.92, mat: "ebony" },
    ];
    const CORD_X = 0.70, CORD_TOP = PH - 0.05;
    const STOP_X = i => -0.24 + i * 0.05, STOP_Y = 0.792, STOP_Z = 0.332;
    const POWER = { x: -0.34, y: 0.792, z: 0.334 };   // 전원 손잡이(돌림 스위치)

    // ---- 상태 ----
    let song = buildSong([]);
    let width = 1, height = 1, orbit = { yaw: 0, pitch: 0, zoom: 1 };
    let fb = null;
    const ZERO3 = [0, 0, 0];
    function setNotes(list) { song = buildSong(Array.isArray(list) ? list : []); }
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
        let ms = null; const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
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
    const lastHit = (k, t) => { const st = song.starts[k], i = lowerBound(st, t + 1e-6) - 1; return i >= 0 ? t - st[i] : Infinity; };
    const nextHit = (k, t) => { const st = song.starts[k], i = lowerBound(st, t + 1e-6); return i < st.length ? st[i] - t : Infinity; };
    // 손길(이벤트) 하나의 세기: 0.6초 전부터 다가가 0.35초 머물고 0.7초에 걸쳐 돌아온다
    const smooth = x => x * x * (3 - 2 * x);
    function gesture(t) {
      const ev = song.events, i = lowerBound(song.eventT, t);
      let best = null, bw = 0;
      for (const j of [i - 2, i - 1, i]) {
        const e = ev[j]; if (!e) continue;
        const d = t - e.t, hold = e.hold || 0.35;
        const w = d < -0.6 ? 0 : d < 0 ? smooth(1 + d / 0.6) : d < hold ? 1 : d < hold + 0.7 ? smooth(1 - (d - hold) / 0.7) : 0;
        if (w > bw) { bw = w; best = e; }
      }
      if (!best) return null;
      const d = t - best.t, hold = best.hold || 0.35;
      // 짧은 손길은 한 번 눌렀다 놓고, 긴 손길(hold)은 당긴 채 버티다 놓는다
      const push = best.hold ? (d >= 0 && d < hold ? Math.min(1, d / 0.2, (hold - d) / 0.2) : 0) : (d >= 0 && d < 0.35 ? Math.sin(d / 0.35 * Math.PI) : 0);
      return { e: best, w: bw, push };
    }
    const pullAmt = (k, t) => { const b = lastHit(k, t); return b < 0.04 ? b / 0.04 : b < 0.16 ? 1 - (b - 0.04) / 0.12 : 0; };

    // ---- 연주자 그리기(의자에 앉아 피아노를 보고, 오른손으로 줄을 당기고 왼손으로 효과 키를 친다) ----
    function drawPlayer(t, now, hands, look) {
      const sph = (m, mat, emit) => drawItem(uSphere, m, mat, emit);
      const bob = Math.abs(Math.sin(now * 2.6)) * 0.006;
      const yawB = Math.PI + CHAR_YAW + hands.leanR * 0.25;
      const hipW = CHAR_Y + 0.36 * CHAR_S;
      const rootL = chain(T(CHAR_P[0], CHAR_P[1], CHAR_P[2]), RY(Math.PI + CHAR_YAW), S(CHAR_S, CHAR_S, CHAR_S));
      // 줄을 당길 땐 오른쪽으로 엉덩이를 밀며 몸을 눕히고, 스톱을 젖힐 땐 앞으로 숙인다
      const root = chain(T(CHAR_P[0] + hands.leanR * 0.13, hipW + bob * 0.2, CHAR_P[2]), RZ(-hands.leanR * 0.38), RX(-hands.leanF * 0.32), T(0, -hipW + CHAR_P[1], 0), RY(yawB), S(CHAR_S, CHAR_S, CHAR_S));
      const W = (x, y, z) => tp(root, x, y, z);
      // 다리: 허벅지는 앞으로, 정강이는 바닥으로
      const floorY = -CHAR_Y / CHAR_S;
      for (const s of [-1, 1]) {
        // 오른발은 큰북 페달 위에 올려 두고, 북이 울릴 때 밟는다
        const right = s < 0, pd = right ? hands.pedal : 0, lift = right ? 0.040 - pd * 0.011 : 0;
        const hipJ = [s * 0.058, 0.36, 0.02], knee = right ? [-0.14, 0.345 - pd * 0.008, 0.205] : [s * 0.066, 0.345, 0.215];
        const ankle = right ? [-(DRUM_PEDAL.x - CHAR_P[0]) / CHAR_S, floorY + 0.075 + lift, (CHAR_P[2] - 0.47) / CHAR_S] : [s * 0.07, floorY + 0.075, 0.25];
        drawItem(uCyl, chain(rootL, segM(hipJ, knee, 0.047)), MAT.glove);
        sph(chain(rootL, T(...knee), S(0.047, 0.047, 0.047)), MAT.glove);
        drawItem(uCyl, chain(rootL, segM(knee, ankle, 0.040)), MAT.glove);
        drawItem(uCyl, chain(rootL, segM([ankle[0], floorY + 0.03 + lift, ankle[2]], [ankle[0], floorY + 0.13 + lift, ankle[2]], 0.046)), MAT.boot);
        sph(chain(rootL, T(ankle[0], floorY + 0.035 + lift, ankle[2] + 0.02), RX(-pd * 0.15), S(0.048, 0.035, 0.068)), MAT.boot);
      }
      // 몸통(초록 겉옷) · 금빛 단 · 허리띠 · 네잎클로버 브로치
      const hip = 0.36;
      drawItem(coatGeo, chain(root, T(0, hip, 0)), MAT.coatG);
      drawItem(uCyl, chain(root, T(0, hip, 0), S(0.137, 0.012, 0.137)), MAT.gold);
      drawItem(uCyl, chain(root, T(0, hip + 0.10, 0), S(0.125, 0.022, 0.125)), MAT.glove);
      sph(chain(root, T(0, hip + 0.111, 0.124), S(0.018, 0.016, 0.008)), MAT.gold);
      for (let k = 0; k < 4; k++) sph(chain(root, T(Math.cos(k * Math.PI / 2 + 0.78) * 0.011, hip + 0.235 + Math.sin(k * Math.PI / 2 + 0.78) * 0.011, 0.083), S(0.010, 0.010, 0.004)), MAT.gold);
      // 겉옷 앞섶 금빛 선 · 검은 스카프와 클로버 브로치
      drawItem(uCyl, chain(root, T(0, hip + 0.01, 0.112), RX(-0.08), S(0.006, 0.26, 0.006)), MAT.gold);
      sph(chain(root, T(0, hip + 0.262, 0.03), S(0.062, 0.018, 0.05)), MAT.kerchief);
      sph(chain(root, T(0, hip + 0.245, 0.088), S(0.024, 0.030, 0.012)), MAT.kerchief);
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; sph(chain(root, T(Math.cos(a) * 0.009, hip + 0.252 + Math.sin(a) * 0.009, 0.098), S(0.009, 0.009, 0.004)), MAT.gold); }
      // 목 · 머리
      const headC = [0, hip + 0.29 + 0.135 + bob, 0.005];
      const nod = Math.sin(now * 2.6) * 0.05;
      // 시선: look(세계 좌표) 쪽으로 고개를 돌린다
      const hw = tp(root, 0, headC[1], 0), dl = sub(look, hw);
      const lx = Math.cos(yawB) * dl[0] - Math.sin(yawB) * dl[2], lz = Math.sin(yawB) * dl[0] + Math.cos(yawB) * dl[2];
      const lYaw = clamp(Math.atan2(lx, lz), -0.9, 0.9), lPitch = clamp(-Math.atan2(dl[1], Math.hypot(lx, lz)) * 0.7, -0.45, 0.3);
      const head = chain(root, T(...headC), RY(lYaw), RX(lPitch - 0.04 + nod * 0.5), RZ(Math.sin(now * 1.3) * 0.05));
      drawItem(uCyl, chain(root, T(0, hip + 0.27, 0), S(0.035, 0.06, 0.035)), MAT.skin);
      const R = 0.135;
      sph(chain(head, S(R, R * 0.96, R * 0.98)), MAT.skin);
      // 얼굴: 큰 초록 눈(깜빡임), 활짝 웃는 입, 볼 홍조
      const blink = (now % 3.7) < 0.12 ? 0.12 : 1;
      const onFace = (x, y, push0 = 0) => { const z = Math.sqrt(Math.max(0, R * R * 0.97 - x * x - y * y)) + push0; return [x, y, z]; };
      for (const s of [-1, 1]) {
        const e = onFace(s * 0.047, 0.004, -0.004);
        const eM = chain(head, T(...e), RY(s * 0.33));
        if (blink > 0.5) {
          sph(chain(eM, T(0, -0.001, -0.001), S(0.028, 0.032, 0.010)), MAT.lash);          // 눈 테두리
          sph(chain(eM, S(0.0245, 0.0285, 0.011)), MAT.iris);
          sph(chain(eM, T(0, -0.009, 0.004), S(0.017, 0.015, 0.009)), MAT.irisL, [0.02, 0.10, 0.03]);
          sph(chain(eM, T(0, 0.003, 0.007), S(0.008, 0.009, 0.006)), MAT.lash);             // 눈동자
          sph(chain(eM, T(-0.008, 0.011, 0.011), S(0.008, 0.009, 0.004)), MAT.white, [0.35, 0.35, 0.35]);
          sph(chain(eM, T(0.008, -0.011, 0.010), S(0.004, 0.004, 0.003)), MAT.white, [0.2, 0.2, 0.2]);
          sph(chain(eM, T(s * 0.010, 0.029, 0.004), RZ(-s * 0.30), S(0.029, 0.005, 0.008)), MAT.lash);   // 속눈썹
        } else sph(chain(eM, T(0, -0.004, 0.003), RZ(0), S(0.030, 0.0045, 0.008)), MAT.lash);    // 감은 눈
        const b = onFace(s * 0.078, -0.040, -0.006);
        sph(chain(head, T(...b), RY(s * 0.55), S(0.020, 0.010, 0.006)), MAT.blush);
      }
      const singing = 0.75 + 0.25 * Math.abs(Math.sin(now * 5.2));
      const mo = onFace(0, -0.052, -0.006);
      sph(chain(head, T(...mo), S(0.030, 0.024 * singing, 0.010)), MAT.mouthR);
      sph(chain(head, T(mo[0], mo[1] - 0.010 * singing, mo[2] + 0.004), S(0.018, 0.010, 0.006)), MAT.tongue);
      sph(chain(head, T(mo[0] + 0.013, mo[1] + 0.016 * singing, mo[2] + 0.006), S(0.004, 0.006, 0.003)), MAT.white);   // 덧니
      // 금발: 머리를 덮는 큰 덩어리 + 앞머리 + 어깨까지 내려오는 옆·뒷머리
      sph(chain(head, T(0, 0.025, -0.012), S(R * 1.08, R * 1.02, R * 1.06)), MAT.hair);
      for (let i = -3; i <= 3; i++) {
        const a = i * 0.30;
        sph(chain(head, T(Math.sin(a) * 0.105, 0.090 - Math.abs(i) * 0.008, Math.cos(a) * 0.098 + 0.006), RZ(-i * 0.28), RX(0.45), S(0.034, 0.050, 0.024)), MAT.hair);
      }
      for (const s of [-1, 1]) {
        sph(chain(head, T(s * 0.118, -0.04, 0.0), RZ(s * 0.18), S(0.040, 0.105, 0.050)), MAT.hair);
        sph(chain(head, T(s * 0.105, -0.13, -0.02), RZ(s * 0.35 + Math.sin(now * 1.7 + s) * 0.06), S(0.034, 0.075, 0.040)), MAT.hair);
      }
      sph(chain(head, T(0, -0.06, -0.09), S(0.12, 0.13, 0.07)), MAT.hair);
      sph(chain(head, T(0.03, -0.16, -0.10), RZ(0.3 + Math.sin(now * 1.4) * 0.05), S(0.07, 0.09, 0.05)), MAT.hair);
      // 모자: 비스듬한 챙, 둥근 머리 부분, 금빛 띠, 흰 깃털, 네잎클로버
      const hat = chain(head, T(0.012, 0.105, -0.01), RZ(-0.22), RX(-0.12));
      drawItem(brimGeo, chain(hat, S(1.0, 1, 0.92)), MAT.hatG);
      drawItem(crownGeo, chain(hat, T(0, 0.012, -0.01)), MAT.hatG);
      drawItem(bandGeo, chain(hat, T(0, 0.016, -0.01)), MAT.gold);
      const fth = chain(hat, T(0.085, 0.05, -0.04), RZ(-0.75 + Math.sin(now * 2.1) * 0.06), RX(-0.4));
      sph(chain(fth, T(0, 0.075, 0), S(0.026, 0.085, 0.008)), MAT.feather);
      sph(chain(fth, T(0.03, 0.055, 0.012), RZ(-0.4), S(0.018, 0.06, 0.007)), MAT.feather);
      const cl = chain(hat, T(0.07, 0.04, 0.07), RY(0.6));
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; sph(chain(cl, T(Math.cos(a) * 0.017, Math.sin(a) * 0.017, 0), S(0.017, 0.017, 0.006)), MAT.leafG); }
      sph(chain(cl, S(0.008, 0.008, 0.008)), MAT.hatG);
      // 팔
      const arms = [
        { s: -1, hand: hands.right, pole: [0.9, -1, 0.3] },
        { s: 1, hand: hands.left, pole: [-0.9, -1, 0.3] },
      ];
      for (const A of arms) {
        const Sh = W(A.s * 0.112, hip + 0.245, 0);
        const { E, H } = twoBone(Sh, A.hand, 0.165 * CHAR_S, 0.165 * CHAR_S, A.pole);
        const k = CHAR_S;
        sph(chain(T(...Sh), S(0.050 * k, 0.052 * k, 0.050 * k)), MAT.sleeve);
        sph(chain(T(...Sh), T(0, 0.02 * k, 0), S(0.046 * k, 0.03 * k, 0.046 * k)), MAT.coatG);
        drawItem(uCyl, segM(Sh, E, 0.040 * k), MAT.sleeve);
        sph(chain(T(...E), S(0.038 * k, 0.038 * k, 0.038 * k)), MAT.sleeve);
        const cuffA = add(E, sc(sub(H, E), 0.72));
        drawItem(uCyl, segM(E, add(cuffA, sc(sub(H, cuffA), 0.3)), 0.036 * k), MAT.sleeve);
        drawItem(uCyl, segM(cuffA, H, 0.040 * k), MAT.glove);
        sph(chain(T(...H), S(0.040 * k, 0.038 * k, 0.040 * k)), MAT.glove);
      }
    }

    // 영사기 빛: 셔터가 도는 깜빡임 + 장면 밝기의 느린 변화
    const hash1 = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    function projLevel(now) {
      const fr = Math.floor(now * 18);
      return (0.86 + 0.14 * hash1(fr)) * (0.85 + 0.15 * Math.sin(now * 0.37) * Math.sin(now * 0.13 + 1.0));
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
      gl.drawArrays(gl.TRIANGLES, g.first || 0, g.count);
    }
    const postPass = (prog, target, w, h, setup) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, w, h);
      gl.useProgram(prog.p); setup(prog.u);
      gl.bindVertexArray(triVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const bindTex = (unit, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); };
    const flRgb = k => PC_GLOW[(song.flute.base + k) % 12], vlRgb = k => PC_GLOW[(song.violin.base + k) % 12];

    // 전원: 켜면 2초에 걸쳐 돌기 시작하고, 끄면 3초에 걸쳐 멈춘다(돌아간 각도는 그 속도를 적분한 값)
    function powerLevel(t) { const on = song.powerOn, off = song.powerOff; if (!(t >= on)) return 0; return Math.min(1, (t - on) / 2) * (1 - clamp((t - off) / 3, 0, 1)); }
    function spinAngle(t, A) {
      const on = song.powerOn, off = song.powerOff; if (!(t >= on)) return 0;
      const up = d => (d < 2 ? d * d / 4 : d - 1);
      if (t < off) return A * up(t - on);
      const s0 = up(off - on), d = t - off;
      return A * (s0 + (d < 3 ? d - d * d / 6 : 1.5));
    }
    function render(time, playing, now, realDt) {
      if (!fb) setupFbo(width, height);
      const dbgT = typeof window !== "undefined" ? window.__fotoDebugTime : null;
      const t = typeof dbgT === "number" ? dbgT : time;

      // ---- 카메라: 오른쪽 앞에서 연주자 어깨 너머로, 아주 느리게 흔들린다 ----
      const aspect = width / height;
      const drift = Math.sin(now * 0.09) * 0.04;
      const dc = typeof window !== "undefined" ? window.__fotoDebugCam : null;
      // 좌우 시점은 정면(yaw 0) 기준 좌우 대칭 ±1.4까지
      const yaw = clamp((dc ? dc.yaw : 0.18) - (orbit.yaw || 0), -1.4, 1.4) + drift;
      const pitch = (dc ? dc.pitch : 0.20) + clamp(orbit.pitch || 0, -0.3, 0.9) * 0.7;
      const dist = (dc ? dc.dist : 5.0) * clamp(orbit.zoom || 1, 0.4, 2.0) * (aspect < 0.8 ? 1.0 : 1);
      const target = dc && dc.t ? dc.t : [0.0, 1.05, 0.0];
      const eye = [target[0] + Math.sin(yaw) * Math.cos(pitch) * dist, Math.max(0.2, target[1] + Math.sin(pitch) * dist), target[2] + Math.cos(yaw) * Math.cos(pitch) * dist];
      const vfov = 2 * Math.atan(Math.tan(24 * Math.PI / 180) / Math.min(1, aspect / 1.2));
      const vp = mul(perspective(clamp(vfov, 0.5, 1.6), aspect, 0.03, 60), lookAt(eye, target, [0, 1, 0]));

      // ---- 지금 울리는 정도 ----
      const keyLv = new Float32Array(PIANO_L);
      for (let k = 0; k < PIANO_L; k++) keyLv[k] = laneLevel(song.lanes[k], song.starts[k], t, 0.06);
      const flLv = song.flute.lanes.map((L, k) => laneLevel(L, song.flute.starts[k], t));
      const vlLv = song.violin.lanes.map((L, k) => laneLevel(L, song.violin.starts[k], t));
      const hit = k => { const b = lastHit(k, t); return b < 0.12 ? 1 - b / 0.12 : 0; };
      const xyQ = song.xylo.lanes.map((L, k) => { const st = song.xylo.starts[k], i = lowerBound(st, t + 1e-6) - 1; if (i < 0) return { q: 0, g: 0 }; const b = t - st[i]; return { q: b < 0.03 ? b / 0.03 : b < 0.12 ? 1 - (b - 0.03) / 0.09 : 0, g: b < 0.6 ? Math.exp(-b * 6) : 0 }; });
      let xyHit = 0; for (const x of xyQ) xyHit = Math.max(xyHit, x.g);
      const strLv = song.strings.lanes.map((L, k) => laneLevel(L, song.strings.starts[k], t, 0.35));
      const strPick = song.strings.lanes.map((L, k) => {
        const st = song.strings.starts[k], i = lowerBound(st, t + 1e-6) - 1; if (i < 0) return 0;
        const b = t - st[i], h = L[i];
        const flick = b < 0.03 ? b / 0.03 : b < 0.10 ? 1 - (b - 0.03) / 0.07 : 0;
        const trem = t <= h.end && b > 0.25 ? 0.35 + 0.35 * Math.sin(b * 70) : 0;   // 길게 울리면 잘게 떤다
        return Math.max(flick, trem);
      });
      let strHit = 0; for (const l of strLv) strHit = Math.max(strHit, l);
      const bassH = hit(BASS);
      const cymAge = lastHit(CYM, t), cymFlash = cymAge < 0.25 ? 1 - cymAge / 0.25 : 0;
      // 빛: 울리는 파이프 · 눌린 건반 위 · 심벌 번쩍임
      const lightList = [];
      flLv.forEach((l, k) => { if (l > 0.02) lightList.push({ l, p: [flutePipes[k].x, PIPE_Y0 + 0.08, flutePipes[k].z + 0.12], c: flRgb(k), r: 0.30 }); });
      vlLv.forEach((l, k) => { if (l > 0.02) lightList.push({ l, p: [violinPipes[k].x, PIPE_Y0 + 0.09, violinPipes[k].z + 0.10], c: vlRgb(k), r: 0.28 }); });
      {
        let sx = 0, sw = 0, cr = 0, cg = 0, cb = 0;
        for (let k = 0; k < PIANO_L; k++) if (keyLv[k] > 0.02) { const c = PC_GLOW[(k + 21) % 12], w = keyLv[k]; sx += KEYS[k].x * w; sw += w; cr += c[0] * w; cg += c[1] * w; cb += c[2] * w; }
        if (sw > 0) lightList.push({ l: Math.min(1, sw * 0.35), p: [sx / sw, KEY_Y + 0.08, 0.45], c: [cr / sw, cg / sw, cb / sw], r: 0.30, keep: true });
      }
      for (const p of [[(LX0 + LMID) / 2, 0.58, 0.20], [(LX0 + LMID) / 2, 1.20, 0.22], [(LMID + LX1) / 2, 1.0, 0.25], [(RX0 + RMID) / 2, 0.80, 0.30], [(RMID + RX1) / 2, 0.55, 0.24], [(RMID + RX1) / 2, 1.20, 0.24]]) lightList.push({ l: 0.30, p, c: [1.0, 0.72, 0.40], r: 0.45, keep: true });   // 체스트 속 작업등
      strLv.forEach((l, k) => { if (l > 0.05) lightList.push({ l: l * 0.7, p: [strings[k].x, 0.36, STR.z + 0.10], c: PC_GLOW[(song.strings.base + k) % 12], r: 0.22 }); });
      if (cymFlash > 0.02) lightList.push({ l: cymFlash * 1.6, p: [CY.x, CY.y - 0.05, CY.z + 0.12], c: [1.0, 0.75, 0.35], r: 0.35, keep: true });
      lightList.sort((a, b) => (b.keep ? 9 : 0) + b.l - (a.keep ? 9 : 0) - a.l);
      const nLights = Math.min(NL, lightList.length);
      lp.fill(0); lc.fill(0);
      for (let i = 0; i < nLights; i++) {
        const L = lightList[i], I = L.l * 1.2;
        lp.set([...L.p, L.r], i * 4); lc.set([L.c[0] * I, L.c[1] * I, L.c[2] * I], i * 3);
      }

      // ---- 롤 ----
      const total = Math.max(0, song.last - song.first) * ROLL_V + 0.8;
      const played = clamp((t - song.first) * ROLL_V + 0.4, 0, total);
      const rTop = Math.sqrt(SPOOL_R0 * SPOOL_R0 + (total - played) * PAPER_T / Math.PI);
      const rBot = Math.sqrt(SPOOL_R0 * SPOOL_R0 + played * PAPER_T / Math.PI);
      const visLo = SPOOL_BOT + rBot, visHi = SPOOL_TOP - rTop;
      let nv = 0;
      const putQuad = (x0, x1, y0, y1, z, tint) => {
        if (nv + 6 > HOLE_MAX * 6) return;
        const v = [[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]];
        for (const [x, y] of v) { const o = nv * 7; holeData[o] = x; holeData[o + 1] = y; holeData[o + 2] = z; holeData[o + 3] = 0; holeData[o + 4] = 0; holeData[o + 5] = 1; holeData[o + 6] = tint; nv++; }
      };
      const HW = 0.0017;
      const tLo = t + (visLo - TRK_Y) / ROLL_V, tHi = t + (visHi - TRK_Y) / ROLL_V;
      const holeLanes = (L, st, k, wx) => {
        const x = wx + rollX(k);
        for (let i = Math.max(0, lowerBound(st, tLo - 4)); i < L.length; i++) {
          const h = L[i];
          if (h.start > tHi) break;
          if (h.end < tLo) continue;
          const y0 = Math.max(visLo, TRK_Y + (h.start - t) * ROLL_V), y1 = Math.min(visHi, TRK_Y + (h.end - t) * ROLL_V);
          if (y1 <= y0) continue;
          // 트래커 바 위를 지나는 부분만 빛난다(긴 음은 구멍을 세 토막으로 나눠 그린다)
          const g0 = TRK_Y - 0.005, g1 = TRK_Y + 0.005;
          if (y1 <= g0 || y0 >= g1) { putQuad(x - HW, x + HW, y0, y1, ROLL_Z + 0.0004, 0); continue; }
          if (y0 < g0) putQuad(x - HW, x + HW, y0, g0, ROLL_Z + 0.0004, 0);
          putQuad(x - HW, x + HW, Math.max(y0, g0), Math.min(y1, g1), ROLL_Z + 0.0004, 1);
          if (y1 > g1) putQuad(x - HW, x + HW, g1, y1, ROLL_Z + 0.0004, 0);
        }
      };
      for (let k = PIANO_L; k < LANES; k++) holeLanes(song.lanes[k], song.starts[k], k, WIN_X[0]);
      for (let w = 0; w < 2; w++) for (let k = 0; k < PIANO_L; k++) holeLanes(song.rolls[w][k], song.rollStarts[w][k], k, WIN_X[w]);

      // ---- 손 · 시선: 소리 구성이 바뀔 때만 스톱을 젖히거나 줄을 당긴다 ----
      const restR = [0.16, 0.60, 0.60], restL = [-0.16, 0.60, 0.60];   // 평소엔 무릎 위에 손을 올려 둔다
      let right = restR, left = restL, leanR = 0, leanF = 0, lookW = 0, lookAt2 = null, cordPull = [0, 0, 0, 0];
      const g = gesture(t);
      if (g) {
        if (g.e.kind === "cord") {
          const c = CORDS[g.e.idx], pull = g.push * (g.e.hold ? 0.08 : 0.06);
          cordPull[g.e.idx] = pull;
          right = add(restR, sc(sub([CORD_X, c.hy - pull + 0.01, c.z], restR), g.w));
          leanR = g.w; lookW = g.w * 0.8; lookAt2 = [CORD_X, c.hy, c.z];
        } else if (g.e.kind === "power") {
          const tip = [POWER.x + 0.02, POWER.y + 0.01, POWER.z + 0.03];
          left = add(restL, sc(sub(tip, restL), g.w));
          leanF = g.w * 1.1; lookW = g.w * 0.9; lookAt2 = tip;
        } else {
          const tip = [STOP_X(g.e.idx), STOP_Y + 0.03 - g.push * 0.03, STOP_Z + 0.01];
          left = add(restL, sc(sub(tip, restL), g.w));
          leanF = g.w; lookW = g.w * 0.9; lookAt2 = tip;
        }
      }
      const screenP = [0.2 + Math.sin(now * 0.21) * 0.6, 2.4 + Math.sin(now * 0.33) * 0.15, -3.3];
      const lookP = lookAt2 ? add(screenP, sc(sub(lookAt2, screenP), lookW)) : screenP;

      // ---- 장면 ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb ? (fb.ms || fb.scene) : null);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.useProgram(mesh.p); lastUniform = null; gl.vertexAttrib1f(2, 0);
      const U = mesh.u;
      gl.uniformMatrix4fv(U("uVP"), false, vp);
      gl.uniform3fv(U("uEye"), eye);
      gl.uniform4fv(U("uLP[0]"), lp); gl.uniform3fv(U("uLC[0]"), lc); gl.uniform1i(U("uNL"), nLights);
      // 은막 빛(뒤에서 깜빡이는 흰빛) · 피아노 위 작은 등(따뜻한 빛) · 은은한 채움 빛
      const proj = projLevel(now);
      gl.uniform3f(U("uLampP"), SCR.x, SCR.y - 0.2, SCR.z + 0.6); gl.uniform3f(U("uLampC"), 2.6 * proj, 2.6 * proj, 2.8 * proj);
      gl.uniform3f(U("uKeyP"), -0.25, PH + 0.20, 0.42); gl.uniform3f(U("uKeyC"), 0.62, 0.44, 0.23);
      gl.uniform3fv(U("uDirL"), nrm([0.6, 0.5, 0.8])); gl.uniform3f(U("uDirC"), 0.030, 0.026, 0.024);
      gl.uniform3f(U("uAmbUp"), 0.026, 0.024, 0.026); gl.uniform3f(U("uAmbDn"), 0.008, 0.006, 0.005);
      const filmT = typeof window !== "undefined" && typeof window.__fotoDebugFilm === "number" ? window.__fotoDebugFilm : now;
      gl.uniform1f(U("uFilm"), filmT);
      for (const s of statics) drawItem(s.g, s.model || I4(), s.mat);
      // 은막
      drawItem(quad, chain(T(SCR.x, SCR.y, SCR.z), S(SCR.w, SCR.h, 1)), MAT.screen, [1.25 * proj, 1.22 * proj, 1.15 * proj]);
      // 건반: 롤 구멍이 트래커 위에 있는 동안 저절로 눌린다
      for (let k = 0; k < PIANO_L; k++) {
        const K = KEYS[k], l = keyLv[k], c = PC_GLOW[(k + 21) % 12];
        const emit = l > 0.02 ? [c[0] * l * 0.35, c[1] * l * 0.35, c[2] * l * 0.35] : null;
        if (!K.black) drawItem(unitBox, chain(T(K.x, KEY_Y, KEY_Z0), RX(l * 0.055), T(0, -0.011, KEY_L / 2), S(KEY_W * 0.93, 0.022, KEY_L)), MAT.ivory, emit);
        else drawItem(unitBox, chain(T(K.x, KEY_Y, KEY_Z0), RX(l * 0.06), T(0, 0.006, 0.0475), S(0.0128, 0.016, 0.095)), MAT.ebony, emit);
      }
      // 전원 손잡이: 돌림 스위치(꺼짐 = 왼쪽으로 누움, 켜짐 = 위로 섬)와 빨간 표시등
      {
        const ev = g && g.e.kind === "power" ? g : null;
        const isOn = t >= song.powerOn && t < song.powerOff;
        let ang = isOn ? 0 : 1.2;
        if (ev && t >= ev.e.t && t < ev.e.t + 0.35) { const u = (t - ev.e.t) / 0.35; ang = ev.e.idx ? 1.2 * (1 - u) : 1.2 * u; }
        drawItem(cylXu, chain(T(POWER.x, POWER.y, POWER.z - 0.002), RY(Math.PI / 2), S(0.008, 0.030, 0.030)), MAT.gold);
        drawItem(unitBox, chain(T(POWER.x, POWER.y, POWER.z + 0.010), RZ(ang), S(0.012, 0.050, 0.018)), MAT.ebony);
        const pw = powerLevel(t);
        drawItem(uSphere, chain(T(POWER.x - 0.045, POWER.y + 0.022, POWER.z + 0.004), S(0.008, 0.008, 0.008)), MAT.bulb, [2.6 * pw + 0.02, 0.3 * pw + 0.01, 0.15 * pw]);
      }
      // 스톱(마개) 다섯 개: 플루트 · 바이올린 · 실로폰 · 만돌린 · 트레몰로 — 그 소리가 쓰이는 동안 아래로 젖혀진다
      {
        const on = [inSpan(song.act.flute, t), inSpan(song.act.violin, t), inSpan(song.act.xylo, t), inSpan(song.act.mando, t), inSpan(song.act.flute, t) && inSpan(song.act.violin, t)];
        const cols = [MAT.ivory, MAT.felt, MAT.ivory, MAT.felt, MAT.ivory];
        on.forEach((v, i) => drawItem(unitBox, chain(T(STOP_X(i), STOP_Y, STOP_Z), RX(v ? 0.35 : -0.25), S(0.032, 0.05, 0.012)), cols[i], v ? [0.10, 0.07, 0.03] : null));
        // 효과 단추 네 개: 큰북 · 심벌 · 현악기 · 실로폰
        [bassH, cymFlash, strHit, xyHit].forEach((h, i) => {
          drawItem(cylXu, chain(T(0.06 + i * 0.055, 0.792, 0.331 - h * 0.004), RY(Math.PI / 2), S(0.010, 0.013, 0.013)), MAT.gold, null);
          drawItem(cylXu, chain(T(0.06 + i * 0.055, 0.792, 0.338 - h * 0.004), RY(Math.PI / 2), S(0.006, 0.010, 0.010)), MAT.ivory, h > 0.02 ? [0.9 * h, 0.55 * h, 0.2 * h] : null);
        });
      }

      // 스풀 창: 롤 종이 · 위아래 스풀 · 트래커 바
      WIN_X.forEach((x, w) => {
        const rt = rTop, rb = rBot, spin = played;
        drawItem(quad, chain(T(x, (SPOOL_BOT + SPOOL_TOP) / 2, ROLL_Z - 0.0005), S(ROLL_W, SPOOL_TOP - SPOOL_BOT, 1)), MAT.paper);
        drawItem(cylXu, chain(T(x, SPOOL_TOP, ROLL_Z - rt + 0.0003), RX(-spin / rt), S(ROLL_W + 0.002, rt, rt)), MAT.spool);
        drawItem(cylXu, chain(T(x, SPOOL_BOT, ROLL_Z - rb + 0.0003), RX(-spin / rb), S(ROLL_W + 0.002, rb, rb)), MAT.spool);
        for (const y of [SPOOL_TOP, SPOOL_BOT]) for (const s of [-1, 1]) {
          drawItem(cylXu, chain(T(x + s * (ROLL_W / 2 + 0.004), y, ROLL_Z - 0.03), S(0.006, 0.036, 0.036)), MAT.gold);
          drawItem(cylXu, chain(T(x + s * (ROLL_W / 2 + 0.015), y, ROLL_Z - 0.03), S(0.018, 0.006, 0.006)), MAT.iron);
        }
        drawItem(unitBox, chain(T(x, TRK_Y, ROLL_Z - 0.009), S(ROLL_W + 0.035, 0.014, 0.014)), MAT.gold);
        for (const s of [-1, 1]) drawItem(unitBox, chain(T(x, TRK_Y + s * 0.0085, ROLL_Z + 0.002), S(ROLL_W + 0.02, 0.0028, 0.003)), MAT.gold);   // 읽는 줄을 알려 주는 금빛 누름대
        for (const s of [-1, 1]) drawItem(unitBox, chain(T(x + s * (ROLL_W / 2 + 0.016), TRK_Y, ROLL_Z - 0.004), S(0.006, 0.02, 0.01)), MAT.iron);
      });
      if (nv) {
        gl.bindBuffer(gl.ARRAY_BUFFER, holes.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, holeData, 0, nv * 7);
        drawItem({ vao: holes.vao, count: nv }, I4(), MAT.hole, [1.8, 1.1, 0.45]);
      }

      // 파이프: 뒤줄 나무 플루트(네모난 나무관), 앞줄 금속 바이올린
      flutePipes.forEach((p, k) => {
        const c = flRgb(k), l = flLv[k];
        drawItem(unitBox, chain(T(p.x, PIPE_Y0 + p.h / 2, p.z), S(p.w, p.h, p.w)), MAT.pipeWood, l > 0.01 ? [c[0] * l * 0.35, c[1] * l * 0.35, c[2] * l * 0.35] : null);
        drawItem(quad, chain(T(p.x, PIPE_Y0 + 0.06, p.z + p.w / 2 + 0.0006), S(p.w * 0.7, p.w * 0.45, 1)), MAT.mouth, l > 0.01 ? [c[0] * l * 6, c[1] * l * 6, c[2] * l * 6] : null);
      });
      violinPipes.forEach((p, k) => {
        const c = vlRgb(k), l = vlLv[k], m = chain(T(p.x + (l > 0.01 ? Math.sin(now * 90 + k) * 0.0003 * l : 0), PIPE_Y0, p.z));
        drawItem(violinGeo[k], m, MAT.pipe, l > 0.01 ? [c[0] * l * 0.45, c[1] * l * 0.45, c[2] * l * 0.45] : null);
        drawItem(violinMouth[k], m, MAT.mouth, l > 0.01 ? [c[0] * l * 6, c[1] * l * 6, c[2] * l * 6] : null);
      });

      // 공압 모터(가죽 주머니): 칠 때 바람이 빠지며 확 오므라든다
      const pmot = lane => { const b = lastHit(lane, t); return b < 0.03 ? b / 0.03 : b < 0.15 ? 1 - (b - 0.03) / 0.12 : 0; };
      for (const m of PMOT) {
        const q = pmot(m.lane), h = 0.055 - q * 0.030;
        drawItem(unitBox, chain(T(m.p[0], m.p[1] + h / 2, m.p[2]), S(m.s[0] * (1 - q * 0.06), h, m.s[1] * (1 - q * 0.06))), MAT.leather);
        for (let i = 1; i <= 2; i++) drawItem(unitBox, chain(T(m.p[0], m.p[1] + h * i / 3, m.p[2]), S(m.s[0] + 0.006, 0.004, m.s[1] + 0.006)), MAT.oakDark);   // 주름
        drawItem(unitBox, chain(T(m.p[0], m.p[1] + h + 0.006, m.p[2]), S(m.s[0] + 0.01, 0.012, m.s[1] + 0.01)), MAT.oak);
      }
      // 큰북: 앞 북면 · 채(공압 모터 위판에 붙은 쇠막대가 채를 당긴다)
      for (const s of [-1, 1]) drawItem(discGeo, chain(T(BD.x, BD.y, BD.z + s * (BD.d / 2 + 0.001)), RX(Math.PI / 2), S(BD.r, 1, BD.r)), MAT.drumHead, s > 0 && bassH > 0 ? [0.20 * bassH, 0.13 * bassH, 0.05 * bassH] : null);
      {
        const hitP = [BD.x + 0.12, BD.y - 0.02, BD.z + BD.d / 2 + 0.042], restP = [BD.x + 0.17, BD.y + 0.02, BD.z + BD.d / 2 + 0.20];
        const head = add(restP, sc(sub(hitP, restP), bassH));
        drawItem(uCyl, segM(BEAT_P, head, 0.007), MAT.oakDark);
        drawItem(uSphere, chain(T(...head), S(0.042, 0.042, 0.042)), MAT.felt);
        const m = PMOT[0], top = [m.p[0], m.p[1] + 0.06 - pmot(BASS) * 0.03, m.p[2]];
        drawItem(uCyl, segM(top, add(BEAT_P, sc(sub(head, BEAT_P), 0.3)), 0.004), MAT.iron);
      }
      // 심벌: 줄에 매달려 맞으면 흔들리고 번쩍인다. 옆의 공압 모터가 쇠망치를 휘두른다
      {
        const sw = cymAge < 2.0 ? Math.sin(cymAge * 14) * Math.exp(-cymAge * 2.2) * 0.35 : 0;
        drawItem(cymGeo, chain(T(CY.x, CY.y, CY.z), RX(sw + 0.25), RZ(sw * 0.4), S(CY.r, CY.r, CY.r)), MAT.cymbal, cymFlash > 0.02 ? [0.8 * cymFlash, 0.55 * cymFlash, 0.18 * cymFlash] : null);
        const m = PMOT.find(q => q.lane === CYM), piv = [m.p[0], m.p[1] + 0.07, m.p[2]], q = pmot(CYM);
        const a = 1.25 - q * 0.55;   // 세운 막대가 심벌 쪽(-x)으로 눕는다
        const tipC = [piv[0] - Math.sin(a) * 0.20, piv[1] + Math.cos(a) * 0.20, piv[2]];
        drawItem(uCyl, segM(piv, tipC, 0.006), MAT.iron);
        drawItem(uSphere, chain(T(...tipC), S(0.02, 0.02, 0.02)), MAT.iron);
      }
      // 기계 현악기: 음이 오면 그 줄의 손가락이 퉁기고(시작 때 크게, 길게 울리면 잘게 떤다), 줄이 떨리며 빛난다
      strings.forEach((s0, k) => {
        const lv = strLv[k], c = PC_GLOW[(song.strings.base + k) % 12], pk = strPick[k];
        const amp = lv * 0.0035, mid = (s0.top + STR.yb) / 2;
        const off = Math.sin(now * (70 + k * 9)) * amp;
        drawItem(uCyl, segM([s0.x, STR.yb, STR.z], [s0.x + off, mid, STR.z], s0.r), MAT.wire, lv > 0.02 ? [c[0] * lv * 1.6, c[1] * lv * 1.6, c[2] * lv * 1.6] : null);
        drawItem(uCyl, segM([s0.x + off, mid, STR.z], [s0.x, s0.top, STR.z], s0.r), MAT.wire, lv > 0.02 ? [c[0] * lv * 1.6, c[1] * lv * 1.6, c[2] * lv * 1.6] : null);
        const piv = [s0.x, PICK_Y, STR.z + 0.075], a = 0.15 - pk * 0.9;   // 손가락이 줄 쪽으로 휘두른다
        const tip = [s0.x + Math.sin(a) * 0.012, PICK_Y + 0.004, STR.z + 0.075 - Math.cos(a) * 0.066];
        drawItem(uCyl, segM(piv, tip, 0.0028), MAT.iron);
        drawItem(unitBox, chain(T(...tip), S(0.008, 0.016, 0.006)), MAT.felt);
      });
      // 기계 실로폰: 망치가 내려와 나무 건반을 치면 건반이 빛나며 떨린다
      xyloBars.forEach((bar, k) => {
        const { q, g: gl_ } = xyQ[k], c = PC_GLOW[(song.xylo.base + k) % 12];
        drawItem(unitBox, chain(T(bar.x, XY.y + Math.sin(now * 80 + k) * 0.0008 * gl_, XY.z), S(bar.w, 0.018, bar.len)), MAT.rosewood, gl_ > 0.02 ? [c[0] * gl_ * 0.9, c[1] * gl_ * 0.9, c[2] * gl_ * 0.9] : null);
        const piv = [bar.x, XY.y + 0.245, XY.z - 0.10], restB = [bar.x, XY.y + 0.075, XY.z - 0.02], hitB = [bar.x, XY.y + 0.026, XY.z];
        const ball = add(restB, sc(sub(hitB, restB), q));
        drawItem(uCyl, segM(piv, ball, 0.0028), MAT.iron);
        drawItem(uSphere, chain(T(...ball), S(0.011, 0.011, 0.011)), MAT.ivory);
      });
      // 왼쪽 체스트 기계: 모터가 돌면 벨트로 송풍기 플라이휠이 돌고, 바람통이 오르내리며 압력계 바늘이 흔들린다
      {
        const pw = powerLevel(t), running = pw > 0.02;
        const spin = spinAngle(t, 26);   // 곡 시간 기준이라 재생을 멈추면 같이 멈춘다
        const hum = running ? Math.sin(now * 120) * 0.0006 * pw : 0;
        drawItem(wheelGeo, chain(T(PUL.x + hum, PUL.y, WHEEL_Z), RZ(-spin), S(PUL.r, PUL.r, 0.03)), MAT.gold);
        drawItem(wheelGeo, chain(T(FLY.x, FLY.y, WHEEL_Z), RZ(-spin * PUL.r / FLY.r), S(FLY.r, FLY.r, 0.035)), MAT.iron);
        // 벨트: 두 바퀴의 바깥 접선
        const dx = FLY.x - PUL.x, dy = FLY.y - PUL.y, D = Math.hypot(dx, dy), ph = Math.atan2(dy, dx), be = Math.acos((PUL.r - FLY.r) / D);
        for (const sg of [-1, 1]) {
          const a = ph + sg * be;
          const p1 = [PUL.x + Math.cos(a) * PUL.r, PUL.y + Math.sin(a) * PUL.r, WHEEL_Z], p2 = [FLY.x + Math.cos(a) * FLY.r, FLY.y + Math.sin(a) * FLY.r, WHEEL_Z];
          drawItem(uCyl, segM(p1, p2, 0.007), MAT.leather);
        }
        // 오르간이 바람을 많이 쓸수록 바람통이 내려앉고, 쉴 때는 다시 부푼다
        let load = 0; for (const l of flLv) load += l; for (const l of vlLv) load += l;
        load = Math.min(1, load / 5);
        const h = 0.16 + pw * (0.14 - load * 0.12) + Math.sin(now * 1.4) * 0.008 * pw;
        drawItem(unitBox, chain(T(RES.x, RES.y0 + 0.03 + h / 2, RES.z), S(RES.w - 0.02, h, RES.d - 0.02)), MAT.leather);
        for (let i = 1; i <= 4; i++) drawItem(unitBox, chain(T(RES.x, RES.y0 + 0.03 + h * i / 5, RES.z), S(RES.w + 0.004, 0.006, RES.d + 0.004)), MAT.oakDark);
        const topY = RES.y0 + 0.03 + h;
        drawItem(unitBox, chain(T(RES.x, topY + 0.015, RES.z), S(RES.w + 0.04, 0.03, RES.d + 0.04)), MAT.oak);
        for (const s of [-1, 1]) {   // 누름 용수철
          const y0 = topY + 0.03, y1 = CHT - 0.11;
          for (let i = 0; i < 7; i++) drawItem(cylXu, chain(T(RES.x + s * 0.18, y0 + (y1 - y0) * (i + 0.5) / 7, RES.z), RZ(Math.PI / 2 + (i % 2 ? 0.25 : -0.25)), S(0.006, 0.03, 0.03)), MAT.iron);
        }
        // 압력계: 흰 판 · 금테 · 바늘
        drawItem(cylXu, chain(T(GAUGE.x, GAUGE.y, GAUGE.z), RY(Math.PI / 2), S(0.012, 0.072, 0.072)), MAT.gold);
        drawItem(cylXu, chain(T(GAUGE.x, GAUGE.y, GAUGE.z + 0.004), RY(Math.PI / 2), S(0.008, 0.062, 0.062)), MAT.ivory, [0.05, 0.045, 0.035]);
        for (let i = 0; i <= 8; i++) { const a = 2.4 - i * 0.6; drawItem(unitBox, chain(T(GAUGE.x + Math.cos(a) * 0.05, GAUGE.y + Math.sin(a) * 0.05, GAUGE.z + 0.009), RZ(a), S(0.012, 0.0025, 0.002)), MAT.ebony); }
        const needle = 2.4 - pw * (1.2 + (1 - load) * 2.6 + Math.sin(now * 9) * 0.04);
        drawItem(unitBox, chain(T(GAUGE.x, GAUGE.y, GAUGE.z + 0.011), RZ(needle), T(0.024, 0, 0), S(0.05, 0.003, 0.002)), MAT.felt);
      }
      // 전구: 왼쪽 체스트 위 띠 = 스톱 다섯 개, 오른쪽 = 큰북 · 작은북 · 심벌 · 탬버린
      {
        const stopOn = [inSpan(song.act.flute, t), inSpan(song.act.violin, t), inSpan(song.act.xylo, t), inSpan(song.act.mando, t), inSpan(song.act.flute, t) && inSpan(song.act.violin, t)];
        const bulb = (x, y, on) => {
          drawItem(cylXu, chain(T(x, y, CZ1 + 0.028), RY(Math.PI / 2), S(0.012, 0.016, 0.016)), MAT.gold);
          drawItem(uSphere, chain(T(x, y, CZ1 + 0.038), S(0.013, 0.013, 0.013)), MAT.bulb, on > 0.02 ? [2.4 * on, 1.4 * on, 0.45 * on] : [0.02, 0.012, 0.004]);
        };
        const pw = powerLevel(t);
        bulb(LX0 + 0.20, CHT - 0.065, pw);   // 전원 표시등
        stopOn.forEach((v, i) => bulb((LX0 + LX1) / 2 + (i - 2) * 0.18, CHT - 0.065, v ? pw : 0));
        [bassH, cymFlash, strHit, xyHit].forEach((v, i) => bulb((RX0 + RX1) / 2 + (i - 1.5) * 0.24, CHT - 0.065, v));
        bulb(RX1 - 0.20, CHT - 0.065, pw);
      }

      // 줄 · 손잡이(당기면 내려온다)
      CORDS.forEach((c, i) => {
        const hy = c.hy - cordPull[i];
        drawItem(uCyl, segM([CORD_X, CORD_TOP, c.z], [CORD_X, hy + 0.02, c.z], 0.0025), MAT.cord);
        drawItem(cylXu, chain(T(CORD_X, CORD_TOP + 0.01, c.z), S(0.012, 0.014, 0.014)), MAT.gold);
        drawItem(uSphere, chain(T(CORD_X, hy, c.z), S(0.013, 0.034, 0.013)), MAT[c.mat]);
      });

      // 연주자
      drawPlayer(t, now, { right, left, leanR, leanF, pedal: pmot(BASS) }, lookP);
      // 큰북 페달: 뒤끝을 축으로 앞이 내려간다
      drawItem(unitBox, chain(T(DRUM_PEDAL.x, DRUM_PEDAL.y, DRUM_PEDAL.z), RX(pmot(BASS) * 0.14), T(0, 0, 0.06), S(0.026, 0.016, 0.12)), MAT.gold);

      // 이름판 금박 글자
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      for (const d of decals) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, d.tex); gl.uniform1i(U("uTex"), 0); drawItem(quad, d.model, MAT.decal); }
      // 영사기 빛줄기(더하기)
      gl.blendFunc(gl.ONE, gl.ONE);
      drawItem(beam, I4(), MAT.beam, [0.030 * proj, 0.030 * proj, 0.034 * proj]);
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
        postPass(bright, L[0].a, L[0].w, L[0].h, u => { bindTex(0, fb.sceneTex, u("uSrc")); gl.uniform2f(u("uTexel"), 1 / width, 1 / height); gl.uniform1f(u("uThr"), fb.hdr ? 0.85 : 0.6); });
        for (let i = 0; i < L.length; i++) {
          if (i > 0) postPass(down, L[i].a, L[i].w, L[i].h, u => { bindTex(0, L[i - 1].ta, u("uSrc")); gl.uniform2f(u("uTexel"), 1 / L[i - 1].w, 1 / L[i - 1].h); });
          postPass(blur, L[i].b, L[i].w, L[i].h, u => { bindTex(0, L[i].ta, u("uSrc")); gl.uniform2f(u("uDir"), 1 / L[i].w, 0); });
          postPass(blur, L[i].a, L[i].w, L[i].h, u => { bindTex(0, L[i].tb, u("uSrc")); gl.uniform2f(u("uDir"), 0, 1 / L[i].h); });
        }
        postPass(comp, null, width, height, u => {
          bindTex(0, fb.sceneTex, u("uScene")); bindTex(1, L[0].ta, u("uB1")); bindTex(2, L[1].ta, u("uB2")); bindTex(3, L[2].ta, u("uB3"));
          gl.uniform2f(u("uRes"), width, height); gl.uniform1f(u("uTime"), now); gl.uniform1f(u("uBloom"), 0.7);
        });
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    }

    return { setNotes, layout, render, get stats() { return { holes: song.lanes.reduce((a, L) => a + L.length, 0), flute: song.flute.base, violin: song.violin.base }; } };
  }

  window.MobiTheaterFoto = Object.freeze({ create, _buildSong: buildSong });
})();
