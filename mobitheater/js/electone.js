// 모비시어터 엘렉톤: 무대 위 야마하 엘렉톤(STAGEA 풍) 연주.
// 악기: 위 건반 49개(C–C) · 아래 건반 49개(C–C) · 페달 건반 20개(C–G), 익스프레션 페달(오른발, 위쪽 좌우에 풋스위치),
//   2nd 익스프레션 페달(왼쪽), 니 레버(오른 무릎), 가운데 LCD, 레지스트레이션 메모리 버튼(M · 1–16 · D), 리듬 버튼.
// 연주 규칙(엘렉톤 연주자들이 실제로 하는 방식을 따른다):
//  - 파트 나누기: 음높이가 가장 높은 파트 → 위 건반(오른손), 가장 낮은 파트 → 페달(왼발, 한 번에 한 음),
//    나머지 → 아래 건반(왼손). 북 · 심벌은 리듬 유닛이 맡는다(직접 치지 않는다).
//  - 리듬: 곡 시작 전에 왼손으로 [SYNCHRO START]를 눌러 대기시키고, 첫 음과 함께 리듬이 출발한다.
//    구간이 바뀌기 한 박 전에는 오른발 끝을 왼쪽으로 틀어 왼쪽 풋스위치(필인)를, 리듬이 끝나기 두 마디 전에는 같은 스위치로 엔딩을 건다.
//  - 레지스트레이션 시프트: 4마디마다 소리 구성(쓰는 건반 · 리듬 유무 · 음 밀도 · 주된 악기)을 보고, 바뀌면
//    오른발 끝을 오른쪽으로 틀어 오른쪽 풋스위치를 찬다 → 레지스트레이션 번호가 다음으로 넘어가고 무대 조명 색도 바뀐다.
//  - 익스프레션 페달: 곡의 세기(지금 울리는 음의 양)를 따라 오른발로 밟았다 뗐다 한다.
//  - 니 레버: 아래 건반에 긴 화음(2박 이상)이 이어지는 동안 오른 무릎으로 밀어 서스테인을 건다.
// 렌더러(renderer.js)가 같은 WebGL2 컨텍스트를 넘겨 만들고, "electone" 방식일 때 이쪽으로 그린다.
// 좌표: 미터 단위. x = 오른쪽 +, y = 위(바닥 0), z = 연주자 쪽(+). 악기 몸통 앞면 가운데 아래가 x = 0, z ≈ 0.3.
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
  const EW = 1.14, EH = 1.02, EZ0 = -0.30, EZ1 = 0.30;            // 몸통 가로 · 높이(악보대 제외) · 뒤 · 앞
  const KEY_W = 0.0235, KEY_X0 = -29 * KEY_W / 2;                // 49건반 = 흰건반 29개
  const LOW = { y: 0.80, z0: 0.34, len: 0.15 }, UP = { y: 0.905, z0: 0.20, len: 0.14 };   // 아래 · 위 건반(윗면 높이 · 뒤끝 · 길이)
  const PED_N = 20, PED_W = 0.050, PED_X0 = -0.40, PED_Z0 = 0.10, PED_LEN = 0.50;         // 페달 건반(흰 12개, 앞쪽이 연주자). 양옆 판 안쪽(±0.50) 사이에 들어간다
  const EXP = { x: 0.16, y: 0.185, z: 0.21 }, EXP2 = { x: -0.02, y: 0.185, z: 0.21 };   // 익스프레션 · 2nd 익스프레션: 축 상자 윗모서리 경첩에서 페달 건반 뒤쪽 위로 뻗는다(오른발을 뻗기 편한 자리)
  // 악기 전체 크기 배율: 위의 치수는 실제 악기 기준이고, 무대에서 캐릭터와 어울리게 몸통 · 의자를 통째로 키운다
  const IS = 1.2;
  const UP_N = 49, LOW_N = 49;
  const PC_GLOW = [[1.00, 0.36, 0.02], [0.92, 0.05, 0.08], [0.80, 0.02, 0.30], [0.56, 0.03, 0.66], [0.34, 0.06, 0.88], [0.08, 0.16, 0.95],
    [0.02, 0.42, 0.86], [0.02, 0.62, 0.52], [0.10, 0.70, 0.12], [0.50, 0.70, 0.02], [0.92, 0.62, 0.02], [1.00, 0.48, 0.02]];
  const VOICE = ["PIANO", "CLARINET", "FLUTE", "HARP", "LUTE", "MANDOLIN", "STRINGS", "XYLOPHONE", "MUSIC BOX", "GUITAR", "HARMONICA", "CHOIR", "DRUMS", "CYMBAL", "SYNTH"];
  // 레지스트레이션마다 바뀌는 무대 조명 색(앞 = 빛줄기, 뒤 = 커튼)
  const PALETTE = [
    [[0.30, 0.45, 1.00], [0.80, 0.25, 0.90]], [[1.00, 0.45, 0.15], [1.00, 0.80, 0.30]], [[0.20, 0.95, 0.70], [0.25, 0.45, 1.00]],
    [[1.00, 0.25, 0.45], [0.55, 0.20, 1.00]], [[0.95, 0.90, 0.80], [0.40, 0.60, 1.00]], [[0.55, 1.00, 0.25], [1.00, 0.85, 0.20]],
  ];

  // 49건반 · 페달 20건반의 x와 흰 · 검은 건반(맨 아래 C부터)
  const isBlack = pc => [1, 3, 6, 8, 10].includes(pc);
  const MANUAL_KEYS = (() => { const o = []; let wi = 0; for (let i = 0; i < 49; i++) { const b = isBlack(i % 12); if (b) o.push({ black: true, x: KEY_X0 + wi * KEY_W }); else { o.push({ black: false, x: KEY_X0 + (wi + 0.5) * KEY_W }); wi++; } } return o; })();
  const PED_KEYS = (() => { const o = []; let wi = 0; for (let i = 0; i < PED_N; i++) { const b = isBlack(i % 12); if (b) o.push({ black: true, x: PED_X0 + wi * PED_W }); else { o.push({ black: false, x: PED_X0 + (wi + 0.5) * PED_W }); wi++; } } return o; })();

  // ---- 곡 → 세 건반 · 리듬 · 레지스트레이션 ----
  function mergeLanes(L, gap) {
    L.sort((a, b) => a.start - b.start);
    const out = [];
    for (const h of L) { const p = out[out.length - 1]; if (p && h.start <= p.end) { p.end = Math.max(p.end, h.end); continue; } out.push({ start: h.start, end: h.end }); }
    for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.min(out[i].end, out[i + 1].start - gap);
    L.length = 0; for (const h of out) if (h.end > h.start + 0.01) L.push(h);
    return L;
  }
  function lowerBound(arr, v) { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m] < v) a = m + 1; else b = m; } return a; }
  function estimateBeat(raw) {
    const on = [...new Set(raw.filter(n => Number.isFinite(n.start)).map(n => Math.round(n.start * 100) / 100))].sort((a, b) => a - b);
    const gaps = []; for (let i = 1; i < on.length; i++) { const g = on[i] - on[i - 1]; if (g > 0.08 && g < 2) gaps.push(g); }
    if (!gaps.length) return 0.5;
    gaps.sort((a, b) => a - b); let b = gaps[gaps.length >> 1];
    while (b < 0.35) b *= 2; while (b > 1.2) b /= 2;
    return b;
  }
  // 건반(N개, C에서 시작)에 맞게: 음들이 가장 많이 들어가는 C 시작 창을 잡고, 밖의 음은 옥타브로 접는다
  function fitRange(list, N) {
    let base = 36;
    if (list.length) {
      let best = -1;
      for (let b = 12; b <= 108 - N; b += 12) { let s = 0; for (const n of list) if (n.midi >= b && n.midi < b + N) s++; if (s > best) { best = s; base = b; } }
    }
    const lanes = Array.from({ length: N }, () => []);
    for (const n of list) { let m = n.midi; while (m < base) m += 12; while (m >= base + N) m -= 12; lanes[m - base].push({ start: n.start, end: n.end, vel: n.vel }); }
    return { base, lanes };
  }
  function buildSong(raw) {
    const drums = [], parts = new Map();
    for (const n of raw) {
      if (!Number.isFinite(n.start) || !Number.isFinite(n.midi)) continue;
      const p = n.preset | 0, start = n.start, end = Math.max(start + 0.05, Number.isFinite(n.end) ? n.end : start + 0.2);
      const vv = Number.isFinite(n.vol) ? n.vol : n.volume, vel = Number.isFinite(vv) ? clamp(vv / (vv > 15 ? 127 : 15), 0.2, 1) : 0.8;
      if (p === 12 || p === 13 || n.drum) { drums.push(start); continue; }
      const k = n.part | 0, q = parts.get(k) || { notes: [], sum: 0, presets: new Map() };
      q.notes.push({ midi: Math.round(n.midi), start, end, vel, preset: p, part: k }); q.sum += n.midi; q.presets.set(p, (q.presets.get(p) || 0) + 1);
      parts.set(k, q);
    }
    drums.sort((a, b) => a - b);
    // 파트 나누기
    const ids = [...parts.keys()].sort((a, b) => parts.get(b).sum / parts.get(b).notes.length - parts.get(a).sum / parts.get(a).notes.length);
    const up = [], low = [], ped = [];
    const role = new Map();
    if (ids.length === 1) {
      for (const n of parts.get(ids[0]).notes) (n.midi >= 60 ? up : n.midi >= 48 ? low : ped).push(n);
    } else if (ids.length >= 2) {
      const lowest = ids[ids.length - 1], lowAvg = parts.get(lowest).sum / parts.get(lowest).notes.length;
      ids.forEach((id, i) => {
        let r = i === 0 ? "up" : i === ids.length - 1 ? (ids.length >= 3 || lowAvg < 52 ? "ped" : "low") : "low";
        role.set(id, r);
        for (const n of parts.get(id).notes) (r === "up" ? up : r === "low" ? low : ped).push(n);
      });
    }
    // 페달은 한 번에 한 음: 겹치면 앞 음을 끊고, 화음이면 가장 낮은 음만
    ped.sort((a, b) => a.start - b.start || a.midi - b.midi);
    const pedMono = [];
    for (const n of ped) { const p = pedMono[pedMono.length - 1]; if (p && Math.abs(n.start - p.start) < 0.03) continue; if (p && n.start < p.end) p.end = Math.max(p.start + 0.05, n.start - 0.02); pedMono.push({ ...n }); }
    const U = fitRange(up, UP_N), Lw = fitRange(low, LOW_N), P = fitRange(pedMono, PED_N);
    for (const R of [U, Lw, P]) for (const L of R.lanes) mergeLanes(L, 0.025);
    const st = L => Float64Array.from(L.map(h => h.start));
    const topPreset = list => { const m = new Map(); for (const n of list) m.set(n.preset, (m.get(n.preset) || 0) + (n.end - n.start)); let b = -1, bv = -1; for (const [k, v] of m) if (v > bv) { bv = v; b = k; } return b; };
    let first = Infinity, last = 0;
    for (const L of [up, low, pedMono]) for (const n of L) { first = Math.min(first, n.start); last = Math.max(last, n.end); }
    if (drums.length) { first = Math.min(first, drums[0]); last = Math.max(last, drums[drums.length - 1]); }
    if (!Number.isFinite(first)) { first = 0; last = 0; }
    const beat = estimateBeat(raw), bar = beat * 4;
    const song = {
      up: U, low: Lw, ped: P, upSt: U.lanes.map(st), lowSt: Lw.lanes.map(st), pedSt: P.lanes.map(st),
      upNotes: up, lowNotes: low, pedNotes: pedMono, drums: Float64Array.from(drums), first, last, beat, bar,
      voice: { up: topPreset(up), low: topPreset(low), ped: topPreset(pedMono) },
    };
    // 리듬 이름: 한 박에 북이 몇 번 치는지로
    const dpb = drums.length && drums[drums.length - 1] > drums[0] ? drums.length / ((drums[drums.length - 1] - drums[0]) / beat) : 0;
    song.rhythmName = !drums.length ? "" : dpb < 1.3 ? "BALLAD" : dpb < 2.6 ? "8 BEAT" : "16 BEAT";
    song.rhythmOn = drums.length ? drums[0] : Infinity; song.rhythmOff = drums.length ? drums[drums.length - 1] + beat : -Infinity;
    buildControls(song);
    buildExpression(song);
    return song;
  }
  // 리듬 · 레지스트레이션 · 니 레버 동작 목록
  function buildControls(song) {
    const ev = [], { bar, beat, first, last } = song;
    const active = (list, a, b) => list.some(n => n.start < b && n.end > a);
    const count = (list, a, b) => list.reduce((s, n) => s + (n.start >= a && n.start < b ? 1 : 0), 0);
    const W = bar * 4;   // 4마디 단위로 본다
    const sig = a => {
      const b = a + W, d = song.drums, hasD = d.length && lowerBound(d, b) > lowerBound(d, a);
      const n = count(song.upNotes, a, b) + count(song.lowNotes, a, b) + count(song.pedNotes, a, b), dens = n / W;
      const top = l => { const m = new Map(); for (const x of l) if (x.start >= a && x.start < b) m.set(x.preset, (m.get(x.preset) || 0) + 1); let k = -1, v = 0; for (const [p, c] of m) if (c > v) { v = c; k = p; } return k; };
      const ps = new Set(); for (const l of [song.upNotes, song.lowNotes, song.pedNotes]) for (const x of l) if (x.start < b && x.end > a) ps.add(x.part);
      return [[...ps].sort((p, q) => p - q).join("+"), active(song.upNotes, a, b) | 0, active(song.lowNotes, a, b) | 0, active(song.pedNotes, a, b) | 0, hasD | 0, dens < 2 ? 0 : dens < 5 ? 1 : 2, top(song.upNotes), top(song.lowNotes)].join(",");
    };
    // 레지스트레이션: 첫 구간이 1번, 구성이 바뀔 때마다 오른쪽 풋스위치로 다음 번호
    const regs = [{ t: -Infinity, n: 1 }];
    if (song.last > song.first) {
      let prev = sig(first), n = 1;
      for (let a = first + W; a < last - bar; a += W) {
        const s = sig(a);
        if (s !== prev) { n = n % 16 + 1; regs.push({ t: a - 0.10, n }); ev.push({ t: a - 0.10, kind: "regShift" }); prev = s; }
      }
    }
    song.regs = regs; song.regT = Float64Array.from(regs.map(r => r.t));
    // 리듬: 시작 전 싱크로 스타트(왼손), 구간 바뀌기 한 박 전 필인, 끝나기 두 마디 전 엔딩(왼쪽 풋스위치)
    const fills = [];
    if (song.drums.length) {
      // 리듬이 곡 첫머리부터면 대기시킬 틈이 없으니 [START]를 바로 누르고, 아니면 [SYNCHRO START]로 대기시킨다
      const early = song.rhythmOn - 1.2 < 0.1;
      ev.push({ t: early ? 0.1 : song.rhythmOn - 1.2, kind: "synchro", btn: early ? "start" : "synchro" });
      for (const r of regs.slice(1)) if (r.t > song.rhythmOn + bar && r.t < song.rhythmOff - bar * 2) { ev.push({ t: r.t + 0.1 - beat, kind: "fill" }); fills.push(r.t + 0.1 - beat); }
      const endT = song.rhythmOff - bar * 2;
      if (endT > song.rhythmOn + bar) { ev.push({ t: endT, kind: "ending" }); song.endingT = endT; }
    }
    song.fillT = Float64Array.from(fills);
    ev.sort((a, b) => a.t - b.t);
    song.events = ev;
    // 니 레버(서스테인): 아래 건반에 2박 이상 긴 음이 울리는 동안
    const knee = [];
    for (const n of song.lowNotes) if (n.end - n.start >= beat * 2) knee.push({ start: n.start - 0.05, end: n.end });
    mergeLanes(knee, -0.3);
    song.knee = knee;
  }
  // 익스프레션: 0.1초 칸마다 울리는 음의 양(세기 × 개수)을 1.5초 창으로 부드럽게 해서 0.35~1로
  function buildExpression(song) {
    const dt = 0.1, n = Math.max(1, Math.ceil((song.last - song.first + 4) / dt)), e = new Float32Array(n), t0 = song.first - 2;
    for (const L of [song.upNotes, song.lowNotes, song.pedNotes]) for (const x of L) {
      const a = Math.max(0, Math.floor((x.start - t0) / dt)), b = Math.min(n - 1, Math.floor((x.end - t0) / dt));
      for (let i = a; i <= b; i++) e[i] += x.vel;
    }
    const sm = new Float32Array(n), R = 7;
    for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) { s += e[j]; c++; } sm[i] = s / c; }
    const sorted = Array.from(sm).sort((a, b) => a - b), hi = sorted[Math.floor(sorted.length * 0.9)] || 1;
    for (let i = 0; i < n; i++) sm[i] = 0.35 + 0.65 * Math.min(1, sm[i] / (hi || 1));
    song.expr = { t0, dt, v: sm };
  }
  function laneLevel(L, st, t, rel = 0.06) {
    const i = lowerBound(st, t + 1e-6) - 1; let lv = 0;
    for (let j = i; j >= 0 && j >= i - 2; j--) {
      const h = L[j]; if (t < h.start) continue;
      if (t <= h.end) lv = Math.max(lv, Math.min(1, (t - h.start) / 0.015)); else lv = Math.max(lv, Math.exp(-(t - h.end) / rel));
    }
    return lv;
  }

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
    if (uMode == 6) {   // 무대 바닥(검은 판자, 광택)
      vec2 p = vec2(vW.x * 0.8, vW.z * 4.0); float row = floor(p.y); p.x += hash(vec2(row, 3.0)) * 7.0;
      vec2 f = fract(p); float edge = min(min(f.x, 1.0 - f.x) * 6.0, min(f.y, 1.0 - f.y));
      alb *= (0.8 + 0.3 * hash(floor(p))) * mix(0.4, 1.0, smoothstep(0.0, 0.05, edge));
    }
    if (uMode == 7) {   // 벨벳 커튼 주름
      float fx = vW.x * 24.0 + noise(vec2(vW.x * 3.0, vW.y * 0.8)) * 2.0, fold = 0.5 + 0.5 * sin(fx);
      alb *= 0.30 + 0.95 * fold * fold;
      N = normalize(N + vec3(cos(fx) * 0.5, 0.0, 0.0));
    }
    if (uMode == 9) { vec4 t = texture(uTex, vL.xy + 0.5); alpha = t.a; if (alpha < 0.02) discard; metal = 1.0; }
    if (uMode == 10) { vec3 tx = texture(uTex, vL.xy + 0.5).rgb; alb = vec3(0.0); emit = pow(tx, vec3(2.2)) * uEmit; }   // LCD 화면
    if (uMode == 13) { float g = step(0.5, fract(vL.x * 60.0)) * step(0.5, fract(vL.y * 60.0)); alb *= 0.55 + 0.45 * g; }   // 스피커 그물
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
    float fd = length(vW.xz);
    col *= exp(-max(0.0, fd - 5.0) * 0.5);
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
    body: { mode: 0, albedo: [0.012, 0.012, 0.014], spec: 1.0, gloss: 110 },      // 검은 광택 몸통
    bodySide: { mode: 0, albedo: [0.05, 0.05, 0.055], spec: 0.8, gloss: 70 },
    panel: { mode: 2, albedo: [0.62, 0.64, 0.68], spec: 0.8, gloss: 50 },         // 은색 조작판
    ivory: { mode: 0, albedo: [0.82, 0.80, 0.76], spec: 0.6, gloss: 80 },
    ebony: { mode: 0, albedo: [0.015, 0.015, 0.016], spec: 0.8, gloss: 100 },
    felt: { mode: 0, albedo: [0.30, 0.025, 0.035], spec: 0.05, gloss: 6 },
    chrome: { mode: 2, albedo: [0.85, 0.86, 0.88], spec: 1.0, gloss: 120 },
    gold: { mode: 2, albedo: [0.86, 0.62, 0.27], spec: 1.0, gloss: 60 },
    rubber: { mode: 0, albedo: [0.03, 0.03, 0.03], spec: 0.3, gloss: 20 },
    grille: { mode: 13, albedo: [0.06, 0.06, 0.07], spec: 0.3, gloss: 20 },
    lcd: { mode: 10, albedo: [0, 0, 0], spec: 0.6, gloss: 120 },
    led: { mode: 0, albedo: [0.10, 0.10, 0.10], spec: 0.8, gloss: 90 },
    floor: { mode: 6, albedo: [0.035, 0.03, 0.03], spec: 0.9, gloss: 90 },
    curtain: { mode: 7, albedo: [0.30, 0.30, 0.34], spec: 0.25, gloss: 12 },
    wall: { mode: 0, albedo: [0.02, 0.02, 0.025], spec: 0.05, gloss: 8 },
    truss: { mode: 2, albedo: [0.18, 0.18, 0.20], spec: 0.7, gloss: 40 },
    beam: { mode: 12, albedo: [0, 0, 0], spec: 0, gloss: 8 },
    bench: { mode: 0, albedo: [0.02, 0.02, 0.022], spec: 0.6, gloss: 60 },
    cushion: { mode: 0, albedo: [0.05, 0.05, 0.06], spec: 0.2, gloss: 10 },
    decal: { mode: 9, albedo: [0.86, 0.87, 0.90], spec: 1.0, gloss: 60 },
    acrylic: { mode: 0, albedo: [0.04, 0.045, 0.05], spec: 1.0, gloss: 140 },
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
    const upload7 = data => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
      gl.bindVertexArray(null);
      return { vao, count: data.length / 7 };
    };
    const triVao = gl.createVertexArray(); gl.bindVertexArray(triVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // ---- 움직이지 않는 것들 ----
    const statics = [], groups = {};
    const push = (mat, data, m) => { const d = m ? xform(data, m) : data; const g = groups[mat] || (groups[mat] = []); for (let i = 0; i < d.length; i++) g.push(d[i]); };
    const INS = S(IS, IS, IS), sp = p => [p[0] * IS, p[1] * IS, p[2] * IS];   // 악기 · 의자는 원점 기준으로 IS배
    const B = (mat, sx, sy, sz, x, y, z) => push(mat, roundedBox(sx, sy, sz, Math.min(0.01, sx * 0.3, sy * 0.3, sz * 0.3), 1), chain(INS, T(x, y, z)));
    const ED = EZ1 - EZ0, EZM = (EZ0 + EZ1) / 2;
    // 몸통: 양옆 옆판(스피커 그물), 아래 건반 받침, 무릎 공간, 뒤판
    for (const s of [-1, 1]) {
      B("body", 0.07, 0.88, ED + 0.12, s * (EW / 2 - 0.035), 0.44, EZM + 0.04);
      push("grille", box(0.004, 0.50, ED - 0.02), chain(INS, T(s * (EW / 2 + 0.0005), 0.42, EZM + 0.04)));
    }
    B("body", EW, 0.85, 0.04, 0, 0.425, EZ0 + 0.02);
    B("body", EW - 0.14, 0.06, 0.34, 0, 0.745, 0.20);                          // 아래 건반 받침(무릎 위)
    B("bodySide", EW - 0.14, 0.03, 0.05, 0, 0.755, LOW.z0 + LOW.len + 0.012);   // 아래 건반 앞 턱
    B("felt", 0.70, 0.006, 0.010, 0, LOW.y + 0.008, LOW.z0 - 0.002);
    for (const s of [-1, 1]) B("body", 0.08, 0.08, 0.38, s * 0.42, 0.79, 0.21);   // 아래 건반 양옆 볼
    // 위 건반 단: 아래 건반 뒤쪽에 한 칸 높게. 앞면이 레지스트레이션 버튼 줄
    B("body", 0.86, 0.10, 0.20, 0, 0.85, 0.16);
    B("panel", 0.82, 0.04, 0.004, 0, 0.865, 0.262);                             // 레지스트레이션 버튼 판
    B("felt", 0.70, 0.006, 0.010, 0, UP.y + 0.008, UP.z0 - 0.002);
    for (const s of [-1, 1]) B("body", 0.08, 0.10, 0.20, s * 0.42, 0.90, 0.17);
    // 위 조작판: 비스듬히 선 판 + 가운데 LCD + 양쪽 버튼 무리
    const PANEL = { y: 1.00, z: 0.06, tilt: -0.35 };
    push("body", roundedBox(EW - 0.04, 0.22, 0.06, 0.012, 1), chain(INS, T(0, PANEL.y, PANEL.z), RX(PANEL.tilt)));
    push("panel", box(EW - 0.12, 0.17, 0.004), chain(INS, T(0, PANEL.y, PANEL.z), RX(PANEL.tilt), T(0, 0, 0.031)));
    B("body", EW, 0.06, 0.28, 0, EH - 0.03, -0.12);                              // 윗판
    // 악보대(검은 아크릴)
    push("acrylic", box(0.82, 0.30, 0.008), chain(INS, T(0, EH + 0.16, -0.06), RX(-0.22)));
    B("chrome", 0.80, 0.012, 0.03, 0, EH + 0.02, -0.03);
    // 페달 건반 틀 · 익스프레션 받침
    // 페달부: 몸통 아래 뒤쪽 축 상자에서 페달이 앞으로 나오고, 양옆 판에서 뻗은 옆 틀이 페달부 양옆을 감싼다(바닥 판 · 앞 턱 없이 페달만)
    const PZF = PED_Z0 + PED_LEN + 0.03;                                            // 앞 턱 위치
    for (const s of [-1, 1]) B("body", 0.035, 0.07, PZF - EZ1 + 0.10, s * 0.4825, 0.035, (EZ1 + PZF) / 2 - 0.05);   // 옆 틀(몸통 옆판에 이어진다)
    B("body", 0.965, 0.17, 0.10, 0, 0.085, PED_Z0 - 0.04);                            // 뒤 축 상자: 페달이 이 안의 축에 걸린다
    B("bodySide", 0.66, 0.012, 0.004, PED_X0 + PED_W * 6, 0.072, PED_Z0 + 0.0105);    // 페달이 나오는 틈(어두운 띠)
    // 익스프레션 페달 경첩: 축 상자 윗모서리에 붙은 작은 쇠 경첩에서 페달이 앞으로 뻗는다(받침판 없이)
    for (const P of [EXP, EXP2]) for (const s of [-1, 1]) B("chrome", 0.012, 0.022, 0.03, P.x + s * 0.05, EXP.y - 0.008, P.z - 0.10);
    // 니 레버 받침(아래 건반 받침 밑)
    B("chrome", 0.04, 0.02, 0.04, 0.30, 0.71, 0.36);
    // 의자
    B("bench", 0.80, 0.05, 0.36, 0, 0.53, 0.84);
    B("cushion", 0.76, 0.04, 0.32, 0, 0.57, 0.84);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B("bench", 0.04, 0.52, 0.04, sx * 0.35, 0.26, 0.84 + sz * 0.14);
    // 무대: 바닥 · 뒤 커튼 · 위 조명 트러스
    push("floor", [-9, 0, -4, 0, 1, 0, 9, 0, -4, 0, 1, 0, 9, 0, 9, 0, 1, 0, -9, 0, -4, 0, 1, 0, 9, 0, 9, 0, 1, 0, -9, 0, 9, 0, 1, 0]);
    push("curtain", box(14, 5.5, 0.2), T(0, 2.75, -3.2));
    push("wall", [-9, 0, -3.4, 0, 0, 1, 9, 0, -3.4, 0, 0, 1, 9, 7, -3.4, 0, 0, 1, -9, 0, -3.4, 0, 0, 1, 9, 7, -3.4, 0, 0, 1, -9, 7, -3.4, 0, 0, 1]);
    push("truss", box(8, 0.08, 0.08), T(0, 3.4, -1.4));
    push("truss", box(8, 0.08, 0.08), T(0, 3.4, 1.2));
    for (const [mat, data] of Object.entries(groups)) statics.push({ g: upload(data), mat: MAT[mat] });

    const quad = upload(quadXY());
    const unitBox = upload(roundedBox(1, 1, 1, 0.08, 1));
    const sharpBox = upload(box(1, 1, 1));
    const cylXu = upload(cylX(1, 1, 24));
    // 무대 조명: 트러스에 매단 등 6개, 각자 바닥의 연주자 쪽으로 퍼지는 원뿔 빛줄기
    const SPOTS = [-2.6, -1.6, -0.6, 0.6, 1.6, 2.6].map((x, i) => ({ x, y: 3.32, z: i % 2 ? 1.2 : -1.4, ph: i * 1.3 }));
    const coneGeo = upload7((() => {
      const out = [], n = 18;
      for (let i = 0; i < n; i++) {
        const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
        const P = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];
        const N0 = [Math.cos(a0), 0.3, Math.sin(a0)], N1 = [Math.cos(a1), 0.3, Math.sin(a1)];
        const v = (p, nn, w) => [...p, ...nrm(nn), w];
        out.push(...v(P(a0, 0.05, 0), N0, 0), ...v(P(a0, 1, -1), N0, 1), ...v(P(a1, 1, -1), N1, 1), ...v(P(a0, 0.05, 0), N0, 0), ...v(P(a1, 1, -1), N1, 1), ...v(P(a1, 0.05, 0), N1, 0));
      }
      return out;
    })());

    // ---- LCD: 캔버스에 그려 텍스처로 올린다(글자가 바뀔 때만 다시 그린다) ----
    const lcdCv = document.createElement("canvas"); lcdCv.width = 512; lcdCv.height = 192;
    const lcdCx = lcdCv.getContext("2d");
    const lcdTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, lcdTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    let lcdKey = "";
    function drawLcd(s) {
      const key = JSON.stringify(s); if (key === lcdKey) return; lcdKey = key;
      const c = lcdCx, W = 512, H = 192;
      const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0b2d6e"); g.addColorStop(1, "#06173d");
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      c.fillStyle = s.flash ? "#ffe27a" : "#9fd0ff"; c.font = "700 20px Arial, sans-serif"; c.textBaseline = "top";
      c.fillText(s.flash ? "REGIST. SHIFT ▶" : "REGISTRATION", 16, 12);
      c.fillStyle = "#ffffff"; c.font = "700 58px Arial, sans-serif"; c.fillText(String(s.reg).padStart(2, "0"), 16, 36);
      c.font = "600 17px Arial, sans-serif";
      const rows = [["UPPER", s.up, "#ff9bd2"], ["LOWER", s.low, "#9bffcf"], ["PEDAL", s.ped, "#ffd99b"]];
      rows.forEach(([k, v, col], i) => { c.fillStyle = col; c.fillText(k, 130, 16 + i * 26); c.fillStyle = "#ffffff"; c.fillText(v || "—", 210, 16 + i * 26); });
      c.fillStyle = "#1d4fa8"; c.fillRect(0, 108, W, 2);
      c.fillStyle = "#9fd0ff"; c.font = "600 17px Arial, sans-serif"; c.fillText("RHYTHM", 16, 120);
      c.fillStyle = "#ffffff"; c.font = "700 22px Arial, sans-serif"; c.fillText(s.rhythm || "OFF", 16, 144);
      c.fillStyle = "#9fd0ff"; c.font = "600 17px Arial, sans-serif"; c.fillText("TEMPO", 200, 120); c.fillText("BAR · BEAT", 330, 120);
      c.fillStyle = "#ffffff"; c.font = "700 22px Arial, sans-serif"; c.fillText("♩=" + s.tempo, 200, 144); c.fillText(s.barBeat, 330, 144);
      if (s.section) { c.fillStyle = "#ffe27a"; c.font = "700 16px Arial, sans-serif"; c.fillText(s.section, 400, 16); }
      gl.bindTexture(gl.TEXTURE_2D, lcdTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, lcdCv);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }
    // 이름 글자(악보대 아래 띠)
    const mkDecal = (text, w, h, font) => {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const cx = cv.getContext("2d"); cx.fillStyle = "#fff"; cx.textAlign = "center"; cx.textBaseline = "middle"; cx.font = font; cx.fillText(text, w / 2, h * 0.53);
      const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tx;
    };
    const decals = [{ tex: mkDecal("MobiBard", 1024, 160, "600 104px 'Helvetica Neue', Arial, sans-serif"), model: chain(INS, T(0, 0.752, LOW.z0 + LOW.len + 0.0376), S(0.16, 0.025, 1)) }];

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
    const CHAR_S = 1.38, CHAR_Y = 0.59 * IS - 0.36 * CHAR_S;       // 엘렉톤 의자는 높아서 캐릭터를 조금 크게 둔다(손이 건반에, 발이 페달에 닿게)
    const CHAR_P = [0.0, CHAR_Y, 0.86];                               // 의자 앞쪽에 걸터앉는다(위 건반에 손, 페달에 발이 닿는 거리)
    const toLocal = w => [-(w[0] - CHAR_P[0]) / CHAR_S, (w[1] - CHAR_P[1]) / CHAR_S, -(w[2] - CHAR_P[2]) / CHAR_S];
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

    // 버튼 자리(조작판 위의 점을 세계 좌표로)
    const panelPt = (u, v) => tp(chain(INS, T(0, PANEL.y, PANEL.z), RX(PANEL.tilt)), u, v, 0.034);
    const BTN = {
      synchro: panelPt(-0.42, -0.04), start: panelPt(-0.36, -0.04), intro: panelPt(-0.42, 0.03), fill: panelPt(-0.36, 0.03),
      voices: [["UPPER 1", -0.24], ["UPPER 2", -0.19], ["LEAD", -0.14], ["LOWER 1", 0.14], ["LOWER 2", 0.19], ["PEDAL", 0.24], ["RHYTHM", 0.36]].map(([k, u], i) => ({ k, p: panelPt(u, 0.035), i })),
      sliders: [-0.24, -0.19, -0.14, 0.14, 0.19, 0.24, 0.36].map(u => panelPt(u, -0.035)),
    };
    const REG_BTN = i => [-0.36 + i * (0.72 / 17), 0.865, 0.265];   // M · 1–16 · D

    // ---- 상태 ----
    let song = buildSong([]);
    let width = 1, height = 1, orbit = { yaw: 0, pitch: 0, zoom: 1 };
    let fb = null;
    const ZERO3 = [0, 0, 0];
    function setNotes(list) { song = buildSong(Array.isArray(list) ? list : []); lcdKey = ""; }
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
    const smooth = x => x * x * (3 - 2 * x);
    // 동작(이벤트) 하나의 세기: 0.4초 전부터 다가가 0.25초 누르고 0.5초에 걸쳐 돌아온다
    function gestureOf(kinds, t) {
      let best = null, bw = 0;
      for (const e of song.events) {
        if (!kinds.includes(e.kind)) continue;
        const d = t - e.t; if (d < -0.4 || d > 0.75) continue;
        const w = d < 0 ? smooth(1 + d / 0.4) : d < 0.25 ? 1 : smooth(1 - (d - 0.25) / 0.5);
        if (w > bw) { bw = w; best = e; }
      }
      if (!best) return null;
      const d = t - best.t;
      return { e: best, w: bw, push: d >= 0 && d < 0.25 ? Math.sin(d / 0.25 * Math.PI) : 0 };
    }
    const regAt = t => song.regs[Math.max(0, lowerBound(song.regT, t + 1e-6) - 1)];
    const exprAt = t => { const E = song.expr, i = (t - E.t0) / E.dt; if (!(i >= 0)) return 0.35; const a = Math.min(E.v.length - 1, Math.floor(i)), b = Math.min(E.v.length - 1, a + 1), f = i - Math.floor(i); return E.v[a] * (1 - f) + E.v[b] * f; };
    // 손이 갈 x: 지금(조금 앞을 내다보며) 눌린 건반들의 가운데. 없으면 가장 가까운 음 쪽에 머문다
    function handX(R, St, keys, t, fallback) {
      let sx = 0, sw = 0;
      R.lanes.forEach((L, k) => {
        const st = St[k]; let i = lowerBound(st, t + 0.12) - 1;
        for (let j = i; j >= 0 && j >= i - 2; j--) { const h = L[j]; if (h.end >= t - 0.05 && h.start <= t + 0.12) { const w = h.start > t ? 0.6 : 1; sx += keys[k].x * w; sw += w; break; } }
      });
      if (sw) return sx / sw;
      let best = Infinity, bx = fallback;
      R.lanes.forEach((L, k) => { const st = St[k]; const i = lowerBound(st, t); for (const j of [i - 1, i]) { const h = L[j]; if (!h) continue; const d = Math.min(Math.abs(h.start - t), Math.abs(h.end - t)); if (d < best && d < 2.0) { best = d; bx = keys[k].x; } } });
      return bx;
    }

    // ---- 연주자 그리기: 의자에 앉아 두 손은 위 · 아래 건반, 왼발은 페달 건반, 오른발은 익스프레션 페달 ----
    function drawPlayer(t, now, P, look) {
      const sph = (m, mat, emit) => drawItem(uSphere, m, mat, emit);
      const bob = Math.abs(Math.sin(now * 2.2)) * 0.004;
      const yawB = Math.PI;
      const hipW = CHAR_Y + 0.36 * CHAR_S;
      const rootL = chain(T(CHAR_P[0], CHAR_P[1], CHAR_P[2]), RY(Math.PI), S(CHAR_S, CHAR_S, CHAR_S));
      // 몸은 엉덩이를 축으로 건반 쪽으로 숙이고, 손이 가는 쪽으로 살짝 기운다
      const root = chain(T(CHAR_P[0] + P.sway * 0.04, hipW + bob, CHAR_P[2]), RZ(-P.sway * 0.10), RX(-0.16 - P.leanF * 0.12), T(0, -hipW + CHAR_P[1], 0), RY(yawB + P.sway * 0.08), S(CHAR_S, CHAR_S, CHAR_S));
      const W = (x, y, z) => tp(root, x, y, z);
      // 다리: 엉덩이 → 발목을 두 마디 IK로, 무릎은 앞위로
      const legs = [{ s: 1, foot: P.leftFoot }, { s: -1, foot: P.rightFoot }];
      for (const Lg of legs) {
        const hipJ = [Lg.s * 0.058, 0.36, 0.02], ank = toLocal(Lg.foot.ankle);
        const { E: knee, H: ankle } = twoBone(hipJ, ank, 0.215, 0.245, [Lg.s * 0.15, 0.6, 1]);
        drawItem(uCyl, chain(rootL, segM(hipJ, knee, 0.047)), MAT.glove);
        sph(chain(rootL, T(...knee), S(0.047, 0.047, 0.047)), MAT.glove);
        drawItem(uCyl, chain(rootL, segM(knee, ankle, 0.040)), MAT.glove);
        const bootM = chain(rootL, T(...ankle), RX(-Lg.foot.pitch / 1), S(1, 1, 1));
        drawItem(uCyl, chain(bootM, segM([0, -0.04, 0], [0, 0.05, 0], 0.046)), MAT.boot);
        sph(chain(bootM, T(0, -0.04, 0.03), S(0.046, 0.033, 0.072)), MAT.boot);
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
      // 팔 · 손: 손바닥 아래로 손가락 몇 개가 눌린 건반에 닿는다
      const arms = [
        { s: -1, hand: P.right, pole: [0.9, -1, 0.2], fingers: P.rightFingers },
        { s: 1, hand: P.left, pole: [-0.9, -1, 0.2], fingers: P.leftFingers },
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
        sph(chain(T(...H), S(0.044 * k, 0.036 * k, 0.046 * k)), MAT.glove);   // 둥근 손(손가락은 그리지 않는다)
      }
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
    const drawI = (g, m, mat, emit) => drawItem(g, chain(INS, m), mat, emit);   // 악기 몸 · 건반 · 페달 · 버튼(IS배)
    const keyEmit = (l, pc, k = 0.45) => (l > 0.02 ? [PC_GLOW[pc][0] * l * k, PC_GLOW[pc][1] * l * k, PC_GLOW[pc][2] * l * k] : null);

    function render(time, playing, now, realDt) {
      if (!fb) setupFbo(width, height);
      const dbgT = typeof window !== "undefined" ? window.__elecDebugTime : null;
      const t = typeof dbgT === "number" ? dbgT : time;

      // ---- 카메라: 연주자 오른쪽 뒤에서 건반 · 발이 함께 보이게 ----
      const aspect = width / height;
      const drift = Math.sin(now * 0.08) * 0.05;
      const dc = typeof window !== "undefined" ? window.__elecDebugCam : null;
      // 좌우 시점은 정면(yaw 0) 기준 좌우 대칭 ±1.6까지
      const yaw = clamp((dc ? dc.yaw : 0.78) - (orbit.yaw || 0), -1.6, 1.6) + drift;
      const pitch = (dc ? dc.pitch : 0.30) + clamp(orbit.pitch || 0, -0.3, 0.9) * 0.7;
      const dist = (dc ? dc.dist : 2.85) * clamp(orbit.zoom || 1, 0.4, 2.0);
      const target = dc && dc.t ? dc.t : [0.0, 0.92, 0.42];
      const eye = [target[0] + Math.sin(yaw) * Math.cos(pitch) * dist, Math.max(0.2, target[1] + Math.sin(pitch) * dist), target[2] + Math.cos(yaw) * Math.cos(pitch) * dist];
      const vfov = 2 * Math.atan(Math.tan(24 * Math.PI / 180) / Math.min(1, aspect / 1.2));
      const vp = mul(perspective(clamp(vfov, 0.5, 1.6), aspect, 0.03, 60), lookAt(eye, target, [0, 1, 0]));

      // ---- 지금 울리는 건반 ----
      const upLv = song.up.lanes.map((L, k) => laneLevel(L, song.upSt[k], t));
      const lowLv = song.low.lanes.map((L, k) => laneLevel(L, song.lowSt[k], t));
      const pedLv = song.ped.lanes.map((L, k) => laneLevel(L, song.pedSt[k], t, 0.05));
      const reg = regAt(t), pal = PALETTE[(reg.n - 1) % PALETTE.length];
      const regFlash = (() => { const d = t - reg.t; return d >= 0 && d < 0.6 ? 1 - d / 0.6 : 0; })();
      const rhythmRun = t >= song.rhythmOn && t < song.rhythmOff + 0.2;
      const di = lowerBound(song.drums, t + 1e-6) - 1, drumAge = di >= 0 ? t - song.drums[di] : 9, pulse = drumAge < 0.25 ? 1 - drumAge / 0.25 : 0;
      const exprV = exprAt(t);
      const kneeOn = song.knee.some(h => t >= h.start && t <= h.end);

      // ---- 손 · 발 ----
      const gx = (R, St, keys, fb_) => { let s = 0; for (const d of [0, 0.04, 0.08]) s += handX(R, St, keys, t - d, fb_); return s / 3; };
      const rx = gx(song.up, song.upSt, MANUAL_KEYS, 0.12), lx = gx(song.low, song.lowSt, MANUAL_KEYS, -0.12);
      const anyOn = lv => lv.reduce((a, b) => Math.max(a, b), 0);
      let right = sp([rx, UP.y + 0.040 - anyOn(upLv) * 0.010, UP.z0 + 0.075]);
      let left = sp([lx, LOW.y + 0.040 - anyOn(lowLv) * 0.010, LOW.z0 + 0.085]);
      const fingersOf = (lv, keys, y, z0, len, H) => {
        const out = [];
        lv.forEach((l, k) => { if (l > 0.5 && out.length < 5) { const K = keys[k]; out.push(sp([K.x, y + (K.black ? 0.012 : 0) - 0.004, z0 + (K.black ? len * 0.35 : len * 0.62)])); } });
        return out.filter(f => Math.abs(f[0] - H[0]) < 0.16 * IS);
      };
      // 왼손 동작: 싱크로 스타트
      let leanF = 0;
      const gS = gestureOf(["synchro"], t);
      if (gS) { const tip = add(BTN[gS.e.btn], [0, 0.03 - gS.push * 0.02, 0.025]); left = add(left, sc(sub(tip, left), gS.w)); leanF = gS.w; }
      const rightFingers = gS && gS.w > 0.5 ? [] : fingersOf(upLv, MANUAL_KEYS, UP.y, UP.z0, UP.len, right);
      const leftFingers = gS && gS.w > 0.3 ? [] : fingersOf(lowLv, MANUAL_KEYS, LOW.y, LOW.z0, LOW.len, left);
      // 왼발: 페달 건반(흰 건반은 앞쪽, 검은 건반은 뒤쪽을 밟는다)
      let pk = -1, pl = 0; pedLv.forEach((l, k) => { if (l > pl) { pl = l; pk = k; } });
      if (pk < 0) { // 쉬는 동안은 가장 가까운 페달 음 위에
        let best = Infinity; song.ped.lanes.forEach((L, k) => { const i = lowerBound(song.pedSt[k], t); for (const j of [i - 1, i]) { const h = L[j]; if (h) { const d = Math.min(Math.abs(h.start - t), Math.abs(h.end - t)); if (d < best) { best = d; pk = k; } } } });
        if (pk < 0) pk = 7;
      }
      const PK = PED_KEYS[pk];
      const leftFoot = { ankle: sp([PK.x, (PK.black ? 0.14 : 0.115) - pl * 0.012, PK.black ? PED_Z0 + 0.30 : PED_Z0 + 0.42]), pitch: 0.15 };
      // 오른발: 익스프레션 페달(밟은 만큼 앞으로 기운다) + 풋스위치(발끝을 좌우로 튼다)
      const gR = gestureOf(["regShift"], t), gL = gestureOf(["fill", "ending"], t);
      const toe = (gR ? gR.w : 0) - (gL ? gL.w : 0);
      const exprAng = 0.05 + exprV * 0.30;
      const rightFoot = { ankle: sp([EXP.x + toe * 0.05, EXP.y + 0.06 + (1 - exprV) * 0.02, EXP.z + 0.21]), pitch: exprAng };
      const sway = clamp((rx + lx) * 0.6, -1, 1);
      // 시선: 평소엔 위 건반 오른손, 버튼을 누를 땐 그쪽, 레지스트레이션을 바꿀 땐 LCD
      let lookP = sp([rx * 0.6, UP.y, UP.z0]);
      if (gS) lookP = add(lookP, sc(sub(BTN[gS.e.btn], lookP), gS.w));
      if (regFlash > 0) lookP = add(lookP, sc(sub(panelPt(0, 0), lookP), regFlash * 0.7));

      // ---- 빛 ----
      const lightList = [];
      const spotCol = (i, k = 1) => { const c = pal[i % 2]; return [c[0] * k, c[1] * k, c[2] * k]; };
      SPOTS.forEach((s0, i) => lightList.push({ l: 0.6 + pulse * 0.5 * (rhythmRun ? 1 : 0), p: [s0.x * 0.6, 1.6, s0.z * 0.5], c: spotCol(i), r: 1.6, keep: true }));
      { let sx = 0, sw = 0, cr = 0, cg = 0, cb = 0;
        const acc = (lv, keys, base) => lv.forEach((l, k) => { if (l > 0.02) { const c = PC_GLOW[(base + k) % 12]; sx += keys[k].x * l; sw += l; cr += c[0] * l; cg += c[1] * l; cb += c[2] * l; } });
        acc(upLv, MANUAL_KEYS, song.up.base); acc(lowLv, MANUAL_KEYS, song.low.base);
        if (sw) lightList.push({ l: Math.min(1, sw * 0.25), p: sp([sx / sw, 0.98, 0.45]), c: [cr / sw, cg / sw, cb / sw], r: 0.4, keep: true }); }
      const nLights = Math.min(NL, lightList.length);
      lp.fill(0); lc.fill(0);
      for (let i = 0; i < nLights; i++) { const L = lightList[i], I = L.l; lp.set([...L.p, L.r], i * 4); lc.set([L.c[0] * I, L.c[1] * I, L.c[2] * I], i * 3); }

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
      // 연주자를 비추는 핀 조명(위 앞) · 뒤에서 머리카락을 비추는 역광
      gl.uniform3f(U("uLampP"), 0.6, 3.0, 2.2); gl.uniform3f(U("uLampC"), 1.45, 1.35, 1.25);
      gl.uniform3f(U("uKeyP"), -0.2, 2.4, -1.0); gl.uniform3f(U("uKeyC"), pal[1][0] * 1.4, pal[1][1] * 1.4, pal[1][2] * 1.4);
      gl.uniform3fv(U("uDirL"), nrm([0.3, 0.6, 0.8])); gl.uniform3f(U("uDirC"), 0.04, 0.04, 0.05);
      gl.uniform3f(U("uAmbUp"), 0.03, 0.03, 0.04); gl.uniform3f(U("uAmbDn"), 0.01, 0.01, 0.012);
      gl.uniform1f(U("uFilm"), now);
      for (const s of statics) drawItem(s.g, s.model || I4(), s.mat);
      // 커튼에 비친 색 빛(레지스트레이션마다 바뀐다)
      for (let i = 0; i < 5; i++) {
        const c = spotCol(i, 0.10 + pulse * 0.05);
        drawItem(quad, chain(T(-3.2 + i * 1.6 + Math.sin(now * 0.3 + i) * 0.3, 2.0, -3.08), S(1.6, 3.6, 1)), MAT.wall, c);
      }

      // 건반: 위 · 아래 49개, 눌리면 살짝 내려가며 빛난다
      // 손이 덮고 있는 건반(손 가운데에서 한 뼘 안)만 눌려 내려가고, 손이 닿지 않은 채 울리는 건반은 빛만 낸다
      const SPAN = 0.10;
      const drawManual = (lv, base, Y, Z0, LEN, hx, handOn) => {
        MANUAL_KEYS.forEach((K, k) => {
          const l = lv[k], e = keyEmit(l, (base + k) % 12), d = handOn && Math.abs(K.x - hx) < SPAN ? l : 0;
          if (!K.black) drawI(unitBox, chain(T(K.x, Y, Z0), RX(d * 0.05), T(0, -0.011, LEN / 2), S(KEY_W * 0.93, 0.022, LEN)), MAT.ivory, e);
          else drawI(unitBox, chain(T(K.x, Y, Z0), RX(d * 0.055), T(0, 0.006, LEN * 0.32), S(0.0128, 0.016, LEN * 0.64)), MAT.ebony, e);
        });
      };
      drawManual(lowLv, song.low.base, LOW.y, LOW.z0, LOW.len, left[0] / IS, !(gS && gS.w > 0.3));
      drawManual(upLv, song.up.base, UP.y, UP.z0, UP.len, right[0] / IS, true);
      // 페달: 뒤 축에 걸린 긴 지렛대(흰 자리) 사이로 뒤쪽에 솟은 짧은 페달(검은 자리). 밟으면 앞이 내려가고, 발판 금속이 빛난다
      PED_KEYS.forEach((K, k) => {
        const l = pedLv[k], e = keyEmit(l, (song.ped.base + k) % 12, 0.7);
        if (!K.black) {
          const m = chain(T(K.x, 0.062, PED_Z0 - 0.03), RX(k === pk ? l * 0.035 : 0));   // 왼발이 올라간 페달만 내려가고, 나머지는 빛만
          drawI(unitBox, chain(m, T(0, -0.010, (PED_LEN + 0.03) / 2), S(PED_W * 0.70, 0.024, PED_LEN + 0.03)), MAT.body);
          drawI(unitBox, chain(m, T(0, 0.0035, PED_LEN * 0.66), S(PED_W * 0.62, 0.004, PED_LEN * 0.55)), MAT.rubber, e);    // 앞쪽 고무 발판
        } else {
          const m = chain(T(K.x, 0.062, PED_Z0 - 0.03), RX(k === pk ? l * 0.05 : 0));
          drawI(unitBox, chain(m, T(0, 0.016, 0.14), S(0.024, 0.048, 0.20)), MAT.ebony);
          drawI(unitBox, chain(m, T(0, 0.041, 0.15), S(0.022, 0.004, 0.16)), MAT.rubber, e);
        }
      });
      // 익스프레션 페달(오른쪽): 앞으로 밟을수록 기운다. 위쪽 좌우 풋스위치
      {
        const m = chain(T(EXP.x, EXP.y, EXP.z - 0.10), RX(exprAng), T(0, 0.012, 0.14));
        drawI(unitBox, chain(m, S(0.11, 0.024, 0.30)), MAT.rubber);
        drawI(unitBox, chain(m, T(0, 0.013, 0), S(0.09, 0.004, 0.27)), MAT.chrome);
        for (const s of [-1, 1]) {
          const pr = s < 0 ? (gL ? gL.push : 0) : (gR ? gR.push : 0);
          drawI(unitBox, chain(m, T(s * 0.062 - s * pr * 0.005, 0.02, 0.10), S(0.014, 0.03, 0.05)), MAT.chrome, pr > 0.1 ? [0.5 * pr, 0.6 * pr, 0.9 * pr] : null);
        }
        // 2nd 익스프레션(왼쪽, 가만히)
        drawI(unitBox, chain(T(EXP2.x, EXP2.y, EXP2.z - 0.10), RX(0.12), T(0, 0.012, 0.13), S(0.09, 0.024, 0.26)), MAT.rubber);
        // 니 레버: 서스테인을 걸 땐 오른쪽으로 밀린다
        drawI(unitBox, chain(T(0.30, 0.70, 0.36), RZ(kneeOn ? -0.35 : 0), T(0, -0.06, 0), S(0.025, 0.12, 0.02)), MAT.chrome);
        drawI(unitBox, chain(T(0.30, 0.70, 0.36), RZ(kneeOn ? -0.35 : 0), T(0, -0.12, 0.015), S(0.05, 0.04, 0.03)), MAT.rubber);
      }
      // LCD
      {
        const sinceStart = t - song.first;
        const barN = sinceStart >= 0 ? Math.floor(sinceStart / song.bar) + 1 : 0, beatN = sinceStart >= 0 ? Math.floor((sinceStart % song.bar) / song.beat) + 1 : 0;
        const filling = song.fillT.length && (() => { const i = lowerBound(song.fillT, t + 1e-6) - 1; return i >= 0 && t - song.fillT[i] < song.beat; })();
        drawLcd({
          reg: reg.n, flash: regFlash > 0.3, up: VOICE[song.voice.up] || "", low: VOICE[song.voice.low] || "", ped: song.voice.ped >= 0 ? (song.voice.ped === 6 ? "CONTRA BASS" : "ELEC. BASS") : "",
          rhythm: song.rhythmName ? song.rhythmName + (rhythmRun ? "" : t < song.rhythmOn ? " (SYNC)" : "") : "", tempo: Math.round(60 / song.beat),
          barBeat: String(barN).padStart(3, "0") + "-" + beatN, section: filling ? "FILL IN" : song.endingT && t > song.endingT && t < song.rhythmOff ? "ENDING" : "",
        });
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, lcdTex); gl.uniform1i(U("uTex"), 0);
        drawI(quad, chain(T(0, PANEL.y, PANEL.z), RX(PANEL.tilt), T(0, 0.005, 0.0335), S(0.22, 0.10, 1)), MAT.lcd, [1.1, 1.1, 1.1]);
      }
      // 조작판 버튼: 리듬 네 개 · 소리 구획 LED · 볼륨 슬라이더 · 레지스트레이션 버튼 줄
      {
        const panelBtn = (p, on, col, sz = 0.016) => {
          const m = chain(T(p[0] / IS, p[1] / IS, p[2] / IS), RX(PANEL.tilt));   // p는 이미 IS배 세계 좌표 → drawI가 다시 곱하므로 되돌린다
          drawI(unitBox, chain(m, S(sz * 1.6, sz, 0.008)), MAT.ebony);
          drawI(unitBox, chain(m, T(0, sz * 0.75, 0.002), S(sz * 0.9, 0.003, 0.006)), MAT.led, on > 0.02 ? [col[0] * on * 3, col[1] * on * 3, col[2] * on * 3] : null);
        };
        const blink = t < song.rhythmOn && t > song.rhythmOn - 3 ? (Math.sin(now * 12) > 0 ? 1 : 0.15) : 0;
        panelBtn(BTN.synchro, song.drums.length ? (t < song.rhythmOn ? blink : 0) : 0, [1.0, 0.6, 0.1]);
        panelBtn(BTN.start, rhythmRun ? 0.6 + pulse * 0.4 : 0, [0.2, 1.0, 0.3]);
        panelBtn(BTN.intro, song.endingT && t > song.endingT && t < song.rhythmOff ? 1 : 0, [1.0, 0.3, 0.2]);
        const fillOn = song.fillT.length && (() => { const i = lowerBound(song.fillT, t + 1e-6) - 1; return i >= 0 && t - song.fillT[i] < song.beat ? 1 : 0; })();
        panelBtn(BTN.fill, fillOn, [1.0, 0.9, 0.2]);
        const secOn = [anyOn(upLv), anyOn(upLv) * 0.6, 0, anyOn(lowLv), anyOn(lowLv) * 0.6, anyOn(pedLv), rhythmRun ? 0.5 + pulse * 0.5 : 0];
        const secCol = [[1, 0.5, 0.8], [1, 0.5, 0.8], [1, 0.8, 0.4], [0.5, 1, 0.8], [0.5, 1, 0.8], [1, 0.85, 0.5], [0.5, 0.8, 1]];
        BTN.voices.forEach((v, i) => panelBtn(v.p, Math.max(0.15, secOn[i]), secCol[i], 0.014));
        BTN.sliders.forEach((p, i) => {
          const m = chain(T(p[0] / IS, p[1] / IS, p[2] / IS), RX(PANEL.tilt));   // p는 이미 IS배 세계 좌표 → drawI가 다시 곱하므로 되돌린다
          drawI(unitBox, chain(m, S(0.004, 0.04, 0.004)), MAT.ebony);
          const lvl = i === 6 ? 0.6 : 0.3 + 0.5 * exprV * (secOn[i] > 0.1 ? 1 : 0.6);
          drawI(unitBox, chain(m, T(0, -0.02 + lvl * 0.04, 0.004), S(0.012, 0.008, 0.008)), MAT.chrome);
        });
        for (let i = 0; i < 18; i++) {   // M · 1–16 · D: 지금 레지스트레이션 번호가 켜진다
          const on = i >= 1 && i <= 16 && i === reg.n ? 1 : 0, p = REG_BTN(i);
          drawI(unitBox, chain(T(...p), S(0.026, 0.016, 0.008)), i === 0 || i === 17 ? MAT.felt : MAT.ebony, on ? [0.4 + regFlash, 0.8 + regFlash, 1.6 + regFlash] : null);
        }
      }

      // 연주자
      drawPlayer(t, now, { right, left, rightFingers, leftFingers, leftFoot, rightFoot, leanF, sway }, lookP);

      // 이름 글자
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      for (const d of decals) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, d.tex); gl.uniform1i(U("uTex"), 0); drawItem(quad, d.model, MAT.decal); }
      // 무대 빛줄기(더하기): 천천히 흔들리고 북이 울리면 밝아진다
      gl.blendFunc(gl.ONE, gl.ONE);
      SPOTS.forEach((s0, i) => {
        const aim = [s0.x * 0.25 + Math.sin(now * 0.35 + s0.ph) * 0.5, 0, 0.6 + Math.cos(now * 0.27 + s0.ph) * 0.4];
        const d = sub(aim, [s0.x, s0.y, s0.z]), L = Math.hypot(...d), yAx = sc(d, -1 / L);
        const ref = Math.abs(yAx[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        const xAx = nrm([yAx[1] * ref[2] - yAx[2] * ref[1], yAx[2] * ref[0] - yAx[0] * ref[2], yAx[0] * ref[1] - yAx[1] * ref[0]]);
        const zAx = [xAx[1] * yAx[2] - xAx[2] * yAx[1], xAx[2] * yAx[0] - xAx[0] * yAx[2], xAx[0] * yAx[1] - xAx[1] * yAx[0]];
        const R = 0.55;
        const m = new Float32Array([xAx[0] * R, xAx[1] * R, xAx[2] * R, 0, yAx[0] * L, yAx[1] * L, yAx[2] * L, 0, zAx[0] * R, zAx[1] * R, zAx[2] * R, 0, s0.x, s0.y, s0.z, 1]);
        const k = 0.028 * (1 + (rhythmRun ? pulse * 0.8 : 0));
        drawItem(coneGeo, m, MAT.beam, spotCol(i, k));
      });
      gl.disable(gl.BLEND); gl.depthMask(true);
      // 등기구(빛줄기 위에 그려 머리가 보이게)
      SPOTS.forEach((s0, i) => drawItem(cylXu, chain(T(s0.x, s0.y, s0.z), RZ(Math.PI / 2), S(0.14, 0.09, 0.09)), MAT.truss, spotCol(i, 0.8)));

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

    return { setNotes, layout, render, get stats() { return { reg: song.regs.length, events: song.events.length }; } };
  }

  window.MobiTheaterElectone = Object.freeze({ create, _buildSong: buildSong });
})();
