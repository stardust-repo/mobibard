// 모비시어터 1인칭 기타리스트: 무대 위에서 일렉 기타를 메고 선 연주자의 눈으로 곡을 본다.
// - 곡의 음(타악기 제외)을 표준 조율(E A D G B E, 22프렛)로 옮겨, 한 순간에 줄마다 한 음씩 · 한 손 폭(4프렛) 안에서 고른다.
// - 운지: 곡 전체를 비터비로 풀어 손 위치(검지가 놓인 프렛)를 덜 옮기게 하고, 손가락은 '한 프렛에 한 손가락' 규칙으로
//   검지~새끼를 배정한다(같은 프렛 여러 줄은 낮은 줄부터 차례로, 모자라면 검지 바레).
// - 왼손 손끝은 IK로 프렛 바로 뒤 그 줄 위를 누르고, 엄지는 넥 뒤에 둔다. 오른손은 피크로 그 순간 그 줄을 지나간다
//   (화음은 낮은 줄 → 높은 줄 다운 스트로크, 이어지는 음은 다운 · 업을 번갈아). 소리 나는 줄은 떨리며 빛난다.
// - 고개는 넥 쪽을 보다가, 마우스로 고개를 들면 어둑한 관중석(움직이는 실루엣 · 휴대폰 불빛)이 보인다.
// 렌더러(renderer.js)가 같은 WebGL2 컨텍스트를 넘겨 만들고, "guitarist" 방식일 때 이쪽으로 그린다.
// 좌표: 미터. 세상: x = 연주자 오른쪽, y = 위(무대 바닥 0), z = 연주자 뒤쪽(+, 관객은 -z).
// 기타 자리(B): x = 줄 방향(브리지 새들 0 → 헤드 +), y = 앞판 · 지판에서 바깥(관객 쪽), z = 1번 줄(가는 줄, 바닥 쪽) 방향.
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
  const hash1 = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

  // ---- 기타 치수(펜더 스트랫 기준) ----
  const SCALE = 0.648, FRETS = 22;
  const OPEN = [40, 45, 50, 55, 59, 64];                    // 6번 줄(굵은 E) → 1번 줄(가는 E). 줄 번호 s = 0(6번) … 5(1번)
  const GAUGE = [0.00066, 0.00058, 0.00046, 0.00034, 0.00021, 0.00017];   // 줄 반지름
  const LOWEST = OPEN[0], HIGHEST = OPEN[5] + FRETS;
  const fretX = k => SCALE * Math.pow(2, -k / 12);          // k번 프렛 쇠의 자리(브리지에서 잰 거리). k = 0이면 너트
  const NECK_END = 0.235;                                    // 넥이 몸통에 끼워진 곳
  const neckW = x => 0.043 + 0.014 * clamp((SCALE - x) / (SCALE - NECK_END), 0, 1.2);
  const gapAt = x => 0.0105 + (0.0071 - 0.0105) * clamp(x / SCALE, 0, 1);
  const strZ = (s, x) => (s - 2.5) * gapAt(x);
  const FB_Y = 0.0100, FRET_TOP = 0.0114, STR_Y = 0.0128;   // 지판 윗면 · 프렛 쇠 꼭대기 · 줄 높이
  const NECK_BACK = -0.019;                                  // 넥 뒷면(가운데)
  // 손가락이 누르는 곳: 프렛 쇠 바로 뒤(너트 쪽)
  const pressX = f => (f <= 0 ? SCALE + 0.01 : fretX(f) + 0.24 * (fretX(f - 1) - fretX(f)));
  const PICK_X = 0.112;                                      // 피크가 줄을 치는 곳(넥 픽업과 가운데 픽업 사이)

  const PERCUSSION = new Set([12, 13]);
  const PC_GLOW = [[1.00, 0.36, 0.02], [0.92, 0.05, 0.08], [0.80, 0.02, 0.30], [0.56, 0.03, 0.66], [0.34, 0.06, 0.88], [0.08, 0.16, 0.95],
    [0.02, 0.34, 0.88], [0.00, 0.50, 0.52], [0.03, 0.56, 0.22], [0.60, 0.50, 0.02], [0.96, 0.56, 0.02], [1.00, 0.24, 0.02]];
  const glowRgb = m => PC_GLOW[((m % 12) + 12) % 12];

  // ---- 운지: 한 순간의 음들 → 줄 · 프렛 후보(보이싱) ----
  // notes: 높은 음부터. 줄마다 한 음, 누르는 프렛 폭은 4칸(검지~새끼 + 한 칸 벌림)까지. 고를 수 없는 음은 뺀다(값을 매긴다).
  function voicings(notes) {
    const out = [], n = notes.length;
    const dropCost = i => (i === 0 ? 9 : i === n - 1 ? 4 : 1.6);
    const pos = new Array(n);
    let guard = 0;
    const rec = (i, used, minF, maxF, cost) => {
      if (guard++ > 30000) return;
      if (i === n) {
        const placed = pos.filter(Boolean);
        if (!placed.length) return;
        let c = cost;
        // 높은 음이 더 굵은 줄에 오면(줄 순서 엇갈림) 조금 불편하다
        for (let a = 0; a < placed.length; a++) for (let b = a + 1; b < placed.length; b++) if (placed[a].s < placed[b].s) c += 0.35;
        const fr = placed.filter(p => p.f > 0);
        if (fr.length) {
          const span = maxF - minF;
          if (span > 3) c += 1.4 * (span - 3);
          c += 0.018 * (minF + maxF);
        }
        out.push({ pos: placed.map(p => ({ ...p })), cost: c, minF, maxF, fretted: fr.length });
        return;
      }
      const note = notes[i];
      for (let s = 5; s >= 0; s--) {
        if (used & (1 << s)) continue;
        const f = note.midi - OPEN[s];
        if (f < 0 || f > FRETS) continue;
        const nMin = f > 0 ? Math.min(minF, f) : minF, nMax = f > 0 ? Math.max(maxF, f) : maxF;
        if (f > 0 && nMax - nMin > 4) continue;
        pos[i] = { n: note, s, f };
        rec(i + 1, used | (1 << s), nMin, nMax, cost + (f > 0 ? 0.15 : 0));
      }
      pos[i] = null;
      rec(i + 1, used, minF, maxF, cost + dropCost(i));
    };
    rec(0, 0, Infinity, -Infinity, 0);
    out.sort((a, b) => a.cost - b.cost);
    return out.slice(0, 14);
  }
  // 손 위치 p(검지가 맡는 프렛)에서 누르는 음들에 손가락(1 검지 … 4 새끼)을 준다.
  // 프렛 순서, 같은 프렛이면 굵은 줄부터 차례로 다음 손가락. 넷으로 모자라면 검지가 p 프렛을 바레한다.
  function fingerFor(pos, p) {
    const fr = pos.filter(q => q.f > 0).sort((a, b) => a.f - b.f || a.s - b.s);
    if (!fr.length) return { fing: [], barre: null, cost: 0 };
    const greedy = (list, start) => {
      const fing = []; let prev = start, cost = 0;
      for (const q of list) {
        const nf = q.f - p + 1;
        if (nf < 1 || nf > 5) return null;
        const g = Math.max(Math.min(nf, 4), prev + 1);
        if (g > 4) return null;
        cost += (g - Math.min(nf, 4)) * 0.6 + (nf === 5 ? 1.5 : 0) + (g === 4 ? 0.15 : 0);
        fing.push(g); prev = g;
      }
      return { fing, cost };
    };
    const plain = greedy(fr, 0);
    if (plain) return { fing: fr.map((q, i) => ({ q, finger: plain.fing[i] })), barre: null, cost: plain.cost };
    const atP = fr.filter(q => q.f === p);
    if (atP.length >= 2) {
      const rest = fr.filter(q => q.f !== p), g = greedy(rest, 1);
      if (g) return { fing: [...atP.map(q => ({ q, finger: 1 })), ...rest.map((q, i) => ({ q, finger: g.fing[i] }))], barre: atP.map(q => q.s), cost: g.cost + 0.8 };
    }
    return null;
  }

  function buildPlan(rawNotes) {
    const notes = [];
    for (const n of rawNotes) {
      if (n.drum || PERCUSSION.has(n.preset | 0)) continue;   // 드럼 파트는 기타로 치지 않는다(소리는 그대로)
      let m = Math.round(n.midi);
      while (m < LOWEST) m += 12;
      while (m > HIGHEST) m -= 12;
      notes.push({ midi: m, start: n.start, end: Math.max(n.start + 0.06, n.end), part: n.part | 0, vel: clamp((Number(n.vol ?? n.volume) || 10) / 15, 0.2, 1) });
    }
    notes.sort((a, b) => a.start - b.start || b.midi - a.midi);
    // 같은 순간(30ms 안)의 음을 한 덩어리로. 여섯 줄이므로 가장 높은 음 · 가장 낮은 음을 살리고 사이에서 고르게 6개까지.
    const clusters = [];
    for (let i = 0; i < notes.length;) {
      const t = notes[i].start, by = new Map();
      while (i < notes.length && notes[i].start - t <= 0.03) {
        const n = notes[i++], prev = by.get(n.midi);
        if (!prev) by.set(n.midi, { ...n }); else { prev.end = Math.max(prev.end, n.end); prev.vel = Math.max(prev.vel, n.vel); }
      }
      let cl = [...by.values()].sort((a, b) => b.midi - a.midi);
      if (cl.length > 6) {
        const keep = [cl[0], cl[cl.length - 1]], mid = cl.slice(1, -1);
        for (let k = 0; k < 4; k++) keep.push(mid[Math.round(k * (mid.length - 1) / 3)]);
        cl = [...new Set(keep)].sort((a, b) => b.midi - a.midi);
      }
      clusters.push({ t, notes: cl });
    }
    // 덩어리마다 (보이싱, 손 위치) 상태를 만들고 곡 전체를 비터비로 푼다.
    const states = clusters.map(c => {
      const list = [];
      for (const v of voicings(c.notes)) {
        if (!v.fretted) { list.push({ v, p: null, fing: { fing: [], barre: null, cost: 0 }, cost: v.cost }); continue; }
        let lo = Math.max(1, v.maxF - 3), hi = v.minF;
        if (lo > hi) lo = hi;
        for (let p = lo; p <= hi; p++) {
          const fg = fingerFor(v.pos, p);
          if (fg) list.push({ v, p, fing: fg, cost: v.cost + fg.cost + 0.012 * p });
        }
      }
      return list;
    });
    // 개방현만 쓰는 상태는 앞 손 위치를 그대로 이어받는다(앞 덩어리의 손 위치마다 하나씩).
    let prevP = [3];
    const expanded = states.map(list => {
      const out = [];
      for (const st of list) {
        if (st.p != null) out.push(st);
        else for (const p of prevP) out.push({ ...st, p, inherit: true });
      }
      prevP = [...new Set(out.map(s => s.p))].slice(0, 10);
      return out;
    });
    const trans = (a, b, gap) => {
      const dp = Math.abs(b.p - a.p);
      let c = dp * 0.32 + (dp > 0 ? 0.7 : 0);
      const v = dp / Math.max(0.05, gap);
      if (v > 22) c += (v - 22) * 0.06;
      return c;
    };
    let cost = expanded.length ? expanded[0].map(s => s.cost + Math.abs(s.p - 3) * 0.05) : [];
    const back = [];
    for (let i = 1; i < expanded.length; i++) {
      const gap = clusters[i].t - clusters[i - 1].t, nc = [], bk = [];
      for (const b of expanded[i]) {
        let best = Infinity, arg = 0;
        expanded[i - 1].forEach((a, ai) => { const v = cost[ai] + trans(a, b, gap); if (v < best) { best = v; arg = ai; } });
        nc.push(best + b.cost); bk.push(arg);
      }
      cost = nc; back.push(bk);
    }
    const pick = new Array(expanded.length);
    if (expanded.length) {
      let arg = cost.indexOf(Math.min(...cost));
      for (let i = expanded.length - 1; i >= 0; i--) { pick[i] = arg; if (i > 0) arg = back[i - 1][arg]; }
    }

    // ---- 시간표: 손 위치, 손가락 누름, 줄 울림, 피크 스트로크 ----
    const poses = [{ t: -1e9, moveStart: -1e9, moveEnd: -1e9, p: 3 }];
    const fingers = [null, [], [], [], []];
    const strings = [[], [], [], [], [], []];
    const strokes = [];
    const onsets = [];
    let total = 0, played = 0, curP = 3, lastT = -1e9, held = [];
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i], st = expanded[i][pick[i]], t = c.t;
      total += c.notes.length;
      if (!st) continue;
      played += st.v.pos.length;
      onsets.push([t, st.v.pos.length, st.v.pos.reduce((m, q) => Math.max(m, q.n.vel), 0)]);
      // 손 옮기기: 앞 음이 끝나 갈 때 떠나 다음 음 직전에 닿는다
      let moveStart = t, moveEnd = t;
      if (st.p !== curP) {
        const gap = t - lastT, lead = clamp(0.06 + Math.abs(st.p - curP) * 0.025, 0.07, Math.min(0.3, Math.max(0.07, gap * 0.6)));
        moveStart = Math.max(lastT + 0.01, t - lead);
        moveEnd = Math.max(moveStart + 0.04, t - 0.025);
        poses.push({ t, moveStart, moveEnd, p: st.p });
      }
      const usedStr = new Set(st.v.pos.map(q => q.s));
      const usedFing = new Set(st.fing.fing.map(o => o.finger));
      // 누르고 있던 음: 손이 옮겨 가거나, 손가락 · 줄을 새 음이 쓰면 놓는다
      held = held.filter(h => h.end > t);
      for (const h of held) {
        if (st.p !== curP) h.end = Math.max(h.start + 0.03, Math.min(h.end, moveStart + 0.02));
        else if (usedFing.has(h.finger)) h.end = Math.max(h.start + 0.03, Math.min(h.end, t - 0.04));
        else if (usedStr.has(h.s)) h.end = Math.max(h.start + 0.03, Math.min(h.end, t - 0.015));
      }
      for (const s of usedStr) { const L = strings[s], last = L[L.length - 1]; if (last && last.end > t) last.end = t; }
      // 새 누름
      const fingOf = new Map(st.fing.fing.map(o => [o.q, o]));
      for (const q of st.v.pos) {
        strings[q.s].push({ start: t, end: q.n.end, f: q.f, midi: q.n.midi, part: q.n.part, vel: q.n.vel });
        const fo = fingOf.get(q);
        if (!fo) continue;
        const list = fingers[fo.finger], prev = list[list.length - 1];
        if (prev && prev.start === t && fo.finger === 1 && st.fing.barre) continue;   // 바레는 한 번만
        if (prev && prev.end > t - 0.04) prev.end = Math.max(prev.start + 0.03, t - 0.04);
        const isBarre = fo.finger === 1 && st.fing.barre && st.fing.barre.includes(q.s);
        const ev = { start: t, end: q.n.end, s: isBarre ? Math.min(...st.fing.barre) : q.s, f: q.f, finger: fo.finger, barre: isBarre ? st.fing.barre.slice() : null, app: 0.08 };
        list.push(ev); held.push(ev);
      }
      // 피크: 덩어리 하나가 한 스트로크. 앞 스트로크와 가까우면 다운 · 업을 번갈아, 아니면 다운
      const ss = [...usedStr].sort((a, b) => a - b);
      const prevS = strokes[strokes.length - 1];
      let dir = 1;
      if (prevS && t - prevS.t < 0.42) dir = -prevS.dir;
      if (ss.length >= 4 && (!prevS || t - prevS.t > 0.2)) dir = 1;
      strokes.push({ t, dir, strings: dir > 0 ? ss : ss.slice().reverse() });
      curP = st.p; lastT = t;
    }
    // 손가락마다 다음 누름 전에 들었다 내리는 시간
    for (let f = 1; f <= 4; f++) fingers[f].forEach((s, j) => {
      const prevEnd = j > 0 ? fingers[f][j - 1].end : -1e9;
      s.app = clamp((s.start - 0.02) - (prevEnd + 0.05), 0.025, 0.09);
    });
    return { poses, fingers, strings, strokes, onsets, swings: crowdSwings(onsets), stats: { total, played, dropped: total - played } };
  }

  // ---- 도형 ----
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
  // 원기둥(축 +y, 높이 h, 반지름 r), 윗면 · 아랫면 포함
  function cylinder(r, h, seg = 16) {
    const out = [];
    for (let j = 0; j < seg; j++) {
      const a0 = j / seg * Math.PI * 2, a1 = (j + 1) / seg * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      out.push(r * c0, 0, r * s0, c0, 0, s0, r * c1, 0, r * s1, c1, 0, s1, r * c1, h, r * s1, c1, 0, s1);
      out.push(r * c0, 0, r * s0, c0, 0, s0, r * c1, h, r * s1, c1, 0, s1, r * c0, h, r * s0, c0, 0, s0);
      out.push(0, h, 0, 0, 1, 0, r * c1, h, r * s1, 0, 1, 0, r * c0, h, r * s0, 0, 1, 0);
      out.push(0, 0, 0, 0, -1, 0, r * c0, 0, r * s0, 0, -1, 0, r * c1, 0, r * s1, 0, -1, 0);
    }
    return out;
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
  const polyArea = P => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  function triangulate(P) {
    const idx = P.map((_, i) => i), tris = [], sgn = Math.sign(polyArea(P)) || 1;
    const crs = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let guard = 0;
    while (idx.length > 3 && guard++ < 20000) {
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
  function capPoly(P, y, up) {
    const out = [], ny = up ? 1 : -1;
    for (const t of triangulate(P)) for (const i of t) out.push(P[i][0], y, P[i][1], 0, ny, 0);
    return out;
  }
  function wallPoly(P, y0, y1, outward, bevel = 0) {
    const sgn = Math.sign(polyArea(P)) || 1, n = P.length, out = [];
    const en = P.map((p, i) => { const q = P[(i + 1) % n]; const e = nrm([q[0] - p[0], 0, q[1] - p[1]]); const s = outward ? 1 : -1; return [e[2] * sgn * s, e[0] * -sgn * s]; });
    const vn = (i, e) => { const a = en[(i + n - 1) % n], b = en[i % n]; const c = a[0] * b[0] + a[1] * b[1]; if (c < 0.82) return en[e]; const m = [a[0] + b[0], a[1] + b[1]]; const l = Math.hypot(m[0], m[1]) || 1; return [m[0] / l, m[1] / l]; };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, p = P[i], q = P[j], na = vn(i, i), nb = vn(j, i);
      const A = [p[0], y0, p[1], na[0], 0, na[1]], B = [q[0], y0, q[1], nb[0], 0, nb[1]], C = [q[0], y1, q[1], nb[0], bevel, nb[1]], E = [p[0], y1, p[1], na[0], bevel, na[1]];
      out.push(...A, ...B, ...C, ...A, ...C, ...E);
    }
    return out;
  }
  // 둥근 모서리 판(윗면 가장자리를 조금 깎은 몸통)
  function roundSlab(P, y0, y1, r) {
    const inner = offsetPoly(P, r);
    const out = [...capPoly(inner, y1, true), ...capPoly(P, y0, false), ...wallPoly(P, y0, y1 - r, true)];
    // 윗 가장자리 둥글림: 바깥 벽 끝에서 안쪽 윗면까지 3단
    const steps = 3, sgn = Math.sign(polyArea(P)) || 1, n = P.length;
    const ring = k => { const a = k / steps * Math.PI / 2, off = r * (1 - Math.cos(a)), y = y1 - r + r * Math.sin(a); return { pts: offsetPoly(P, off), y, a }; };
    for (let k = 0; k < steps; k++) {
      const A = ring(k), B = ring(k + 1);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const e = nrm([P[j][0] - P[i][0], 0, P[j][1] - P[i][1]]), on = [e[2] * sgn, e[0] * -sgn];
        const nA = nrm([on[0] * Math.cos(A.a), Math.sin(A.a), on[1] * Math.cos(A.a)]), nB = nrm([on[0] * Math.cos(B.a), Math.sin(B.a), on[1] * Math.cos(B.a)]);
        const a0 = A.pts[i], a1 = A.pts[j], b0 = B.pts[i], b1 = B.pts[j];
        out.push(a0[0], A.y, a0[1], ...nA, a1[0], A.y, a1[1], ...nA, b1[0], B.y, b1[1], ...nB, a0[0], A.y, a0[1], ...nA, b1[0], B.y, b1[1], ...nB, b0[0], B.y, b0[1], ...nB);
      }
    }
    return out;
  }
  function spline(ctrl, per = 8, closed = true) {
    const pts = [], n = ctrl.length;
    const g = i => ctrl[closed ? (i + n) % n : clamp(i, 0, n - 1)];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2);
      for (let s = 0; s < per; s++) {
        const t = s / per, t2 = t * t, t3 = t2 * t;
        pts.push([0, 1].map(c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
      }
    }
    if (!closed) pts.push(ctrl[n - 1]);
    return pts;
  }

  // ---- 이어진 피부 표면(링을 잇는 튜브) · 손 치수(1인칭 피아니스트와 같은 손) ----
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
  // 손(오른손 기준, 손목 중심이 원점, -z가 손가락 방향, +y가 손등)
  const FING = [
    null,
    { k: [-0.027, 0.002, -0.096], L: [0.041, 0.025, 0.020], r: [0.0088, 0.0079, 0.0071, 0.0063] },
    { k: [-0.006, 0.003, -0.101], L: [0.046, 0.028, 0.021], r: [0.0090, 0.0081, 0.0073, 0.0065] },
    { k: [0.014, 0.002, -0.097], L: [0.043, 0.026, 0.020], r: [0.0085, 0.0077, 0.0069, 0.0062] },
    { k: [0.031, -0.002, -0.087], L: [0.034, 0.020, 0.018], r: [0.0075, 0.0068, 0.0062, 0.0056] },
  ];
  const THUMB = { c: [-0.014, -0.011, -0.012], mcp: [-0.036, -0.012, -0.049], up: nrm([-0.55, 0.83, -0.05]), L: [0.030, 0.026], r: [0.0118, 0.0110, 0.0099, 0.0087, 0.0079] };
  const PALM = [[0.010, 0.0265, 0.0172, 0.0], [-0.006, 0.0285, 0.0165, 0.0], [-0.021, 0.0320, 0.0150, 0], [-0.036, 0.0360, 0.0150, 0], [-0.051, 0.0392, 0.0148, 0], [-0.066, 0.0412, 0.0143, 0.03], [-0.080, 0.0420, 0.0137, 0.08], [-0.091, 0.0415, 0.0129, 0.14], [-0.100, 0.0402, 0.0120, 0.18],
    [-0.1065, 0.0370, 0.0103, 0.2], [-0.1105, 0.0305, 0.0080, 0.2], [-0.1130, 0.0190, 0.0050, 0.2], [-0.1138, 0.0020, 0.0008, 0.2], [-0.1139, 0.0001, 0.0001, 0.2]];
  const FOREARM = 0.26;

  // 평면 IK(1인칭 피아니스트와 같은 풀이): a = 손허리손가락 관절, b = 첫마디 관절, 끝마디 = b × k
  function solvePlanar(L, k, d, h, st, aMin = 0.05, bMax = 1.75, aMax = 1.35) {
    const l1 = L[0], l2 = L.length === 3 ? L[1] + L[2] * 0.92 : L[1];
    const r = Math.min(Math.hypot(d, h), l1 + l2 - 1e-4), phi = Math.atan2(-h, d);
    const cb = clamp((r * r - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1);
    let b = clamp(Math.acos(cb) / (L.length === 3 ? 1 + k * 0.5 : 1), 0.04, bMax);
    let a = clamp(phi - Math.atan2(l2 * Math.sin(Math.acos(cb)), l1 + l2 * cb), aMin, aMax);
    if (st[2]) { a = st[0]; b = st[1]; }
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
    st[0] = a; st[1] = b; st[2] = 1;
    return L.length === 3 ? [a, a + b, a + b + k * b] : [a, a + b];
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
  uniform vec3 uSpotP; uniform vec3 uSpotD; uniform vec3 uSpotC; uniform vec2 uSpotCone;
  uniform vec3 uBackP; uniform vec3 uBackD; uniform vec3 uBackC; uniform vec2 uBackCone;
  uniform vec3 uDirL; uniform vec3 uDirC; uniform vec3 uAmbUp; uniform vec3 uAmbDn;
  uniform vec3 uFogC; uniform float uFogD;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void addLight(vec3 L, vec3 C, vec3 N, vec3 V, float wrap, float gloss, inout vec3 diff, inout vec3 spc){
    float nl = dot(N, L);
    diff += C * max(0.0, (nl + wrap) / (1.0 + wrap));
    if (nl > 0.0) { vec3 H = normalize(L + V); spc += C * pow(max(dot(N, H), 0.0), gloss) * (gloss + 8.0) / 25.13 * nl; }
  }
  void main(){
    vec3 N = normalize(vN), V = normalize(uEye - vW);
    if (dot(N, V) < 0.0) N = -N;
    vec3 alb = uAlbedo, emit = uEmit; float spec = uSpec, gloss = uGloss, wrap = 0.0, metal = 0.0;
    if (uMode == 1) { wrap = 0.55; alb = mix(alb, alb * vec3(1.16, 0.74, 0.68), clamp(vTint, 0.0, 1.0)); }
    if (uMode == 5) metal = 1.0;
    // 선버스트 칠: 가운데 호박색에서 가장자리 짙은 갈색 · 검정으로
    if (uMode == 2) {
      vec2 q = vec2((vL.x - 0.085) / 1.22, vL.z);
      float r = length(q) / 0.15;
      alb = mix(vec3(0.62, 0.34, 0.05), vec3(0.30, 0.07, 0.015), smoothstep(0.35, 0.80, r));
      alb = mix(alb, vec3(0.012, 0.006, 0.004), smoothstep(0.78, 1.05, r));
      if (vL.y < -0.004) alb = mix(alb, vec3(0.03, 0.012, 0.006), 0.6);
    }
    // 나뭇결(지판 로즈우드 · 넥 메이플)
    if (uMode == 3) { float g = hash(vec2(floor(vL.z * 900.0), floor(vL.x * 18.0))); alb *= 0.75 + 0.45 * g; }
    if (uMode == 10) alb *= 0.8 + 0.4 * hash(vec2(floor(vW.x * 5.0), floor(vW.z * 1.3)));
    vec3 diff = vec3(0.0), spc = vec3(0.0);
    {
      vec3 Ld = normalize(uDirL); vec3 dc = uDirC;
      if (uMode == 11) dc *= exp(-max(0.0, -vW.z - 3.0) * 0.16);   // 관객석: 무대에서 멀수록 어둡다
      diff += dc * max(0.0, (dot(N, Ld) + wrap) / (1.0 + wrap));
    }
    vec3 Ls = uSpotP - vW; float ds = length(Ls); Ls /= ds;
    addLight(Ls, uSpotC * smoothstep(uSpotCone.y, uSpotCone.x, dot(-Ls, uSpotD)) / (1.0 + ds * ds * 0.12), N, V, wrap, gloss, diff, spc);
    vec3 Lb = uBackP - vW; float db = length(Lb); Lb /= db;
    addLight(Lb, uBackC * smoothstep(uBackCone.y, uBackCone.x, dot(-Lb, uBackD)) / (1.0 + db * db * 0.15), N, V, wrap, gloss, diff, spc);
    vec3 kt = vec3(0.0);
    for (int i = 0; i < NL; i++) {
      if (i >= uNL) break;
      vec3 L = uLP[i].xyz - vW; float d = length(L); L /= max(d, 1e-4);
      float r = uLP[i].w; vec3 C = uLC[i] / (1.0 + d * d / (r * r));
      addLight(L, C, N, V, wrap, gloss, diff, spc);
      if (uMode == 1) kt += C * (max(0.0, -dot(N, L)) * 0.35 + pow(max(0.0, dot(V, -L)), 3.0) * 0.45);
    }
    vec3 amb = mix(uAmbDn, uAmbUp, N.y * 0.5 + 0.5);
    vec3 specTint = metal > 0.5 ? alb : vec3(1.0);
    vec3 col = alb * (amb + diff) * (metal > 0.5 ? 0.3 : 1.0) + spc * spec * specTint;
    float fr = pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 R = reflect(-V, N);
    vec3 env = mix(vec3(0.004, 0.003, 0.006), vec3(0.05, 0.04, 0.06), smoothstep(-0.2, 0.9, R.y));
    col += env * (0.04 + 0.96 * fr) * spec * specTint;
    if (uMode == 1) {
      float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
      col += kt * alb * vec3(1.0, 0.40, 0.26) * (0.12 + vTint * 0.75);
      col += (amb + diff) * rim * vec3(0.05, 0.04, 0.04);
    }
    if (uMode == 6) col += alb * (amb + diff) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * 2.0;
    // 관객 실루엣: 뒤쪽 조명이 어깨 · 머리 윤곽만 살짝 비춘다
    if (uMode == 11) { float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0); col += rim * vec3(0.020, 0.016, 0.034) * (0.4 + 0.6 * smoothstep(-0.3, 0.8, N.y)); }
    // 뒷벽: 아래쪽이 은은하게 밝은 연무
    if (uMode == 12) { float g = smoothstep(9.0, -1.0, vW.y); emit += vec3(0.020, 0.012, 0.040) * g + vec3(0.006, 0.004, 0.010); }
    col += emit;
    float fd = length(vW - uEye);
    col = mix(uFogC, col, exp(-max(0.0, fd - 2.5) * uFogD));
    o = vec4(col, 1.0);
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
    c *= mix(0.45, 1.0, smoothstep(1.0, 0.25, length(q)));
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
    sunburst: { mode: 2, albedo: [0.5, 0.3, 0.1], spec: 1.0, gloss: 240 },
    maple: { mode: 3, albedo: [0.62, 0.42, 0.20], spec: 0.55, gloss: 70 },
    rosewood: { mode: 3, albedo: [0.075, 0.038, 0.022], spec: 0.25, gloss: 30 },
    guard: { mode: 0, albedo: [0.70, 0.67, 0.60], spec: 0.55, gloss: 90 },
    cream: { mode: 0, albedo: [0.78, 0.74, 0.62], spec: 0.45, gloss: 60 },
    pearl: { mode: 0, albedo: [0.80, 0.78, 0.72], spec: 0.7, gloss: 120 },
    chrome: { mode: 5, albedo: [0.80, 0.80, 0.83], spec: 1.0, gloss: 160 },
    fret: { mode: 5, albedo: [0.78, 0.76, 0.70], spec: 1.0, gloss: 120 },
    string: { mode: 5, albedo: [0.72, 0.70, 0.66], spec: 1.0, gloss: 90 },
    wound: { mode: 5, albedo: [0.62, 0.52, 0.38], spec: 1.0, gloss: 60 },
    pick: { mode: 0, albedo: [0.80, 0.30, 0.06], spec: 0.6, gloss: 80 },
    black: { mode: 0, albedo: [0.012, 0.012, 0.014], spec: 0.5, gloss: 60 },
    rubber: { mode: 0, albedo: [0.02, 0.02, 0.022], spec: 0.15, gloss: 12 },
    strap: { mode: 6, albedo: [0.012, 0.010, 0.010], spec: 0.1, gloss: 10 },
    floor: { mode: 10, albedo: [0.028, 0.024, 0.022], spec: 0.25, gloss: 30 },
    stage: { mode: 0, albedo: [0.010, 0.010, 0.012], spec: 0.2, gloss: 20 },
    crowdFloor: { mode: 0, albedo: [0.012, 0.011, 0.012], spec: 0.05, gloss: 8 },
    wall: { mode: 12, albedo: [0.004, 0.004, 0.006], spec: 0.0, gloss: 4 },
    crowd: { mode: 11, albedo: [0.020, 0.018, 0.019], spec: 0.08, gloss: 8 },
    pedalR: { mode: 0, albedo: [0.45, 0.05, 0.04], spec: 0.6, gloss: 60 },
    pedalB: { mode: 0, albedo: [0.05, 0.12, 0.42], spec: 0.6, gloss: 60 },
    pedalY: { mode: 0, albedo: [0.62, 0.48, 0.05], spec: 0.6, gloss: 60 },
    glow: { mode: 0, albedo: [0, 0, 0], spec: 0, gloss: 4 },
    skin: { mode: 1, albedo: [0.52, 0.33, 0.25], spec: 0.16, gloss: 20 },
    nail: { mode: 1, albedo: [0.80, 0.60, 0.56], spec: 0.55, gloss: 80 },
    sleeve: { mode: 6, albedo: [0.016, 0.016, 0.020], spec: 0.05, gloss: 10 },
    jeans: { mode: 6, albedo: [0.020, 0.028, 0.050], spec: 0.05, gloss: 10 },
  };

  // ---- 기타 자리(세상 좌표) ----
  // 브리지 새들을 오른쪽 허리 앞에 두고, 넥은 왼쪽 위 · 조금 앞으로. 앞판은 관객 쪽을 보되 연주자가 내려다볼 수 있게 위로 조금 젖힌다.
  const G_O = [0.135, 0.985, -0.165];
  const G_U = nrm([-1, 0.34, -0.30]);
  const G_N = (() => { const n0 = (typeof window !== "undefined" && window.__gN0) || [0.05, 0.85, -0.75]; return nrm(sub(n0, sc(G_U, dot(n0, G_U)))); })();
  const G_V = cross(G_N, G_U);
  const GM = basis(G_O, G_U, G_N, sc(G_V, -1));
  const toW = (x, y, z) => tp(GM, x, y, z);
  const toWd = (x, y, z) => td(GM, x, y, z);
  const toB = w => { const d = sub(w, G_O); return [dot(d, G_U), dot(d, G_N), -dot(d, G_V)]; };
  // 높은 프렛으로 갈수록 기타를 몸 쪽으로 당겨(넥이 가슴 쪽으로 돈다) 앞판을 연주자 쪽으로 젖힌다.
  // 몸통 뒷면이 배에 닿는 곳을 축으로 돌리고, 위 상수(G_O · G_U · G_N · G_V · GM)를 그 자리에서 고쳐 쓴다.
  const G_BASE = { O: G_O.slice(), U: G_U.slice(), N: G_N.slice(), V: G_V.slice() };
  const G_PIVOT = tp(GM, 0.02, -0.045, 0);
  const rotAxis = (v, k, a) => { const c = Math.cos(a), s = Math.sin(a), kv = dot(k, v), x = cross(k, v); return [v[0] * c + x[0] * s + k[0] * kv * (1 - c), v[1] * c + x[1] * s + k[1] * kv * (1 - c), v[2] * c + x[2] * s + k[2] * kv * (1 - c)]; };
  // 앞판이 연주자(+z) 쪽으로 젖혀지는 돌림 방향
  const G_TILT_SIGN = rotAxis(G_BASE.N, G_BASE.U, 0.1)[2] > G_BASE.N[2] ? 1 : -1;
  const G_TILT = { yaw: 0.17, roll: 0.24 };
  function setGuitarTilt(h) {
    const yaw = G_TILT.yaw * h, roll = G_TILT.roll * h * G_TILT_SIGN;
    const R = v => rotAxis(rotAxis(v, G_BASE.U, roll), [0, 1, 0], yaw);
    const o = add(G_PIVOT, R(sub(G_BASE.O, G_PIVOT))), u = R(G_BASE.U), n = R(G_BASE.N), v = R(G_BASE.V);
    for (let i = 0; i < 3; i++) { G_O[i] = o[i]; G_U[i] = u[i]; G_N[i] = n[i]; G_V[i] = v[i]; }
    GM.set(basis(G_O, G_U, G_N, sc(G_V, -1)));
  }
  // 몸
  const SHOULDER = [[-0.185, 1.405, 0.07], [0.185, 1.405, 0.07]];
  const ELBOW = [[-0.30, 1.10, -0.02], [0.33, 1.13, 0.05]];
  // 높은 프렛에서 왼팔꿈치는 옆 · 앞으로 벌어져 팔이 둥글게 말린다
  const ELBOW_HIGH = [-0.40, 1.07, -0.15];

  // 관객 응원봉을 휘두를 때: 음마다가 아니라 일정한 박마다 한 번.
  // 음 사이 간격 분포에서 한 박 길이를 어림하고, 1 · 2 · 4박 중 한 번 휘두르는 간격이 1초 안팎이 되는 것을 고른다.
  // 박 자리는 예상 시각 근처에서 가장 센 음에 맞춰 따라가고(템포가 바뀌어도), 소리가 멎으면 쉰다.
  function crowdSwings(onsets) {
    const acc = o => Math.min(1, o[1] / 3 + 0.3) * o[2];
    const O = onsets.filter(o => o[2] > 0);
    if (O.length < 4) return [];
    const BIN = 0.01, NB = 400;
    // [a, b) 구간 음들로 한 박 길이를 어림한다(음이 너무 적으면 null)
    function beatOf(a, b) {
      if (b - a < 6) return null;
      const hist = new Float32Array(NB);
      for (let i = a; i < b; i++) {
        for (let j = i + 1; j < b && O[j][0] - O[i][0] < NB * BIN; j++) {
          const d = O[j][0] - O[i][0];
          if (d >= 0.08) hist[Math.round(d / BIN)] += acc(O[i]) * acc(O[j]);
        }
      }
      let beat = 0.5, best = -1;
      for (let p = 0.30; p <= 1.20; p += 0.005) {
        let sc = 0;
        for (let m = 1; m * p < NB * BIN - 0.05; m++) {
          const c = m * p / BIN, w = 1 / Math.sqrt(m);
          for (let b2 = Math.max(0, Math.floor(c - 3)); b2 <= Math.min(NB - 1, Math.ceil(c + 3)); b2++) sc += hist[b2] * w * Math.exp(-(((b2 - c) * BIN / 0.02) ** 2));
        }
        sc *= Math.exp(-0.5 * (Math.log2(p / 0.55) / 0.6) ** 2);   // 사람이 박으로 느끼는 길이(0.55초 안팎) 쪽으로
        if (sc > best) { best = sc; beat = p; }
      }
      return best > 0 ? beat : null;
    }
    const swingOf = beat => { let P = beat; while (P < 0.85 && P < beat * 4 - 1e-6) P *= 2; return P; };
    // 템포가 바뀌는 곡을 위해 약 12초 창(4초 간격)마다 따로 어림한다
    const globalBeat = beatOf(0, O.length) || 0.5, T0 = O[0][0], WIN = [];
    for (let c = T0, a = 0, b = 0; c <= O[O.length - 1][0] + 4; c += 4) {
      while (a < O.length && O[a][0] < c - 6) a++;
      while (b < O.length && O[b][0] < c + 6) b++;
      WIN.push(swingOf(beatOf(a, b) || globalBeat));
    }
    const periodAt = t => WIN[clamp(Math.round((t - T0) / 4), 0, WIN.length - 1)];
    let P = periodAt(T0);
    const out = [];
    let i = 0;
    while (i < O.length) {
      // 처음(또는 쉼 뒤): 한 간격 안에서 가장 센 음부터
      let s = i;
      P = periodAt(O[i][0]);
      for (let k = i; k < O.length && O[k][0] < O[i][0] + P * 0.9; k++) if (acc(O[k]) > acc(O[s])) s = k;
      let t = O[s][0];
      out.push([t, Math.max(0.6, acc(O[s]))]);
      let k = s + 1;
      for (;;) {
        P = periodAt(t);
        const exp = t + P, win = P * 0.18;
        while (k < O.length && O[k][0] < exp - win) k++;
        let pick = -1;
        for (let q = k; q < O.length && O[q][0] <= exp + win; q++) if (pick < 0 || acc(O[q]) > acc(O[pick])) pick = q;
        // 소리가 이어지는지(예상 시각 앞뒤로 음이 있는지)
        let near = pick >= 0;
        if (!near) for (let q = Math.max(0, k - 1); q < O.length && O[q][0] < exp + P; q++) if (Math.abs(O[q][0] - exp) < P) { near = true; break; }
        if (!near) break;
        t = pick >= 0 ? O[pick][0] * 0.7 + exp * 0.3 : exp;
        out.push([t, pick >= 0 ? Math.max(0.6, acc(O[pick])) : 0.6]);
        if (pick >= 0) k = pick + 1;
      }
      while (i < O.length && O[i][0] <= t + P * 0.5) i++;
    }
    return out;
  }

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

    const statics = [];
    const groups = {};
    const push = (key, data, m) => { const arr = groups[key] || (groups[key] = []); const d = m ? xform(data, m) : data; for (let i = 0; i < d.length; i++) arr.push(d[i]); };

    // ---- 기타(B 자리에서 만들고 GM으로 세상에 놓는다) ----
    const bodyCtrl = [[-0.118, 0.000], [-0.108, 0.095], [-0.060, 0.152], [0.020, 0.162], [0.092, 0.140], [0.140, 0.108], [0.192, 0.112], [0.248, 0.128], [0.282, 0.112], [0.282, 0.075],
      [0.258, 0.040], [0.236, 0.030], [0.236, -0.030], [0.262, -0.040], [0.310, -0.062], [0.340, -0.098], [0.330, -0.128], [0.282, -0.132], [0.205, -0.118], [0.138, -0.138],
      [0.058, -0.165], [-0.030, -0.168], [-0.092, -0.132], [-0.116, -0.070]];
    const body = spline(bodyCtrl, 6);
    push("sunburst", roundSlab(body, -0.045, 0, 0.008));
    // 픽가드(3겹 흰색), 픽업 셋, 브리지, 볼륨 · 톤 노브, 잭
    const guard = spline([[-0.035, 0.098], [0.035, 0.115], [0.105, 0.095], [0.160, 0.072], [0.228, 0.080], [0.236, 0.034], [0.236, -0.030], [0.262, -0.040], [0.300, -0.058], [0.310, -0.074],
      [0.270, -0.090], [0.200, -0.085], [0.130, -0.100], [0.060, -0.112], [0.010, -0.090], [-0.035, -0.030]], 5);
    push("guard", [...capPoly(guard, 0.0025, true), ...wallPoly(guard, 0, 0.0025, true)]);
    for (const [px, ang] of [[0.040, 0.18], [0.095, 0], [0.160, 0]]) {
      push("cream", roundedBox(0.0185, 0.008, 0.070, 0.004, 2), chain(T(px, 0.006, 0), RY(ang)));
      for (let s = 0; s < 6; s++) push("chrome", cylinder(0.0024, 0.0012, 10), chain(T(px, 0.010, 0), RY(ang), T(0, 0, strZ(s, px))));
    }
    push("chrome", roundedBox(0.040, 0.004, 0.072, 0.002, 2), T(-0.006, 0.002, 0));
    for (let s = 0; s < 6; s++) push("chrome", roundedBox(0.010, 0.0075, 0.0065, 0.0012, 1), T(0.000 + (s === 0 ? -0.003 : s === 5 ? 0.001 : 0), 0.0055, strZ(s, 0)));
    for (const [kx, kz] of [[-0.030, 0.082], [0.012, 0.098], [0.054, 0.108]]) push("cream", cylinder(0.0105, 0.016, 18), T(kx, 0.002, kz));
    push("cream", roundedBox(0.012, 0.004, 0.030, 0.0015, 1), chain(T(0.012, 0.004, 0.070), RY(0.6)));   // 5단 스위치
    push("black", cylinder(0.0055, 0.006, 12), T(-0.010, 0.0, 0.120));
    // 넥(메이플, 뒤가 둥근 모양), 로즈우드 지판, 프렛, 인레이, 너트, 헤드
    const neckLen = SCALE + 0.004 - NECK_END, neckMid = (SCALE + 0.004 + NECK_END) / 2;
    const widthAt = x => neckW(x) / 0.057;
    push("maple", roundedBox(neckLen, 0.026, 0.057, 0.011, 4, p => [p[0], p[1] < 0 ? p[1] * (0.85 + 0.15 * (p[0] + neckLen / 2) / neckLen) : p[1], p[2] * widthAt(p[0] + neckMid)]), T(neckMid, -0.006, 0));
    push("rosewood", roundedBox(neckLen, 0.0062, 0.057, 0.0012, 2, p => [p[0], p[1], p[2] * widthAt(p[0] + neckMid)]), T(neckMid, FB_Y - 0.0031, 0));
    for (let k = 1; k <= FRETS; k++) {
      const x = fretX(k), w = neckW(x);
      push("fret", roundedBox(0.0026, 0.0028, w - 0.001, 0.0011, 2), T(x, FB_Y + 0.0002, 0));
    }
    for (const k of [3, 5, 7, 9, 15, 17, 19, 21]) { const x = (fretX(k) + fretX(k - 1)) / 2; push("pearl", cylinder(0.0032, 0.0003, 14), T(x, FB_Y - 0.0001, 0)); }
    for (const dz of [-0.011, 0.011]) { const x = (fretX(12) + fretX(11)) / 2; push("pearl", cylinder(0.0032, 0.0003, 14), T(x, FB_Y - 0.0001, dz)); }
    push("cream", roundedBox(0.005, 0.0060, 0.043, 0.0012, 2), T(SCALE + 0.0025, FB_Y + 0.0012, 0));
    const head = spline([[SCALE + 0.004, 0.0215], [0.700, 0.025], [0.770, 0.031], [0.830, 0.024], [0.858, 0.002], [0.852, -0.030], [0.818, -0.046], [0.760, -0.047], [0.700, -0.044], [0.664, -0.031], [SCALE + 0.004, -0.0215]], 6);
    push("maple", [...capPoly(head, 0.004, true), ...capPoly(head, -0.010, false), ...wallPoly(head, -0.010, 0.004, true)]);
    const postX = s => 0.678 + (5 - s) * 0.0272, postZ = -0.024;
    for (let s = 0; s < 6; s++) {
      push("chrome", cylinder(0.0032, 0.013, 12), T(postX(s), 0.004, postZ));
      push("chrome", roundedBox(0.006, 0.008, 0.022, 0.002, 2), T(postX(s), -0.016, -0.050));
      push("chrome", roundedBox(0.012, 0.016, 0.010, 0.003, 2), T(postX(s), -0.016, -0.064));
    }
    push("black", roundedBox(0.016, 0.003, 0.009, 0.001, 1), T(0.705, 0.0055, 0.006));   // 스트링 가이드
    // 줄의 고정 부분(너트 → 줄감개)
    for (let s = 0; s < 6; s++) {
      const a = [SCALE + 0.004, STR_Y - 0.0005, strZ(s, SCALE)], b = [postX(s), 0.0125, postZ + 0.003 * (s - 2.5) * 0];
      const d = sub(b, a), len = Math.hypot(...d), ang = Math.atan2(-d[2], d[0]), tilt = Math.atan2(d[1], Math.hypot(d[0], d[2]));
      push(s < 3 ? "wound" : "string", roundedBox(len, GAUGE[s] * 2, GAUGE[s] * 2, GAUGE[s] * 0.9, 1), chain(T(...lerp3(a, b, 0.5)), RY(ang), RZ(tilt)));
    }
    // 스트랩 단추
    push("chrome", cylinder(0.004, 0.008, 10), chain(T(0.336, -0.022, -0.110), RX(Math.PI / 2)));
    push("chrome", cylinder(0.004, 0.008, 10), chain(T(-0.121, -0.022, 0.0), RZ(Math.PI / 2)));
    const guitarKeys = ["sunburst", "guard", "cream", "chrome", "black", "maple", "rosewood", "fret", "pearl", "wound", "string"];
    for (const key of guitarKeys) if (groups[key]) { statics.push({ g: upload(groups[key]), mat: MAT[key], model: GM }); delete groups[key]; }

    // ---- 몸(가슴 · 다리 · 신발), 스트랩 ----
    // 가슴은 아래로 갈수록 좁게, 위는 어깨선 아래에서 끝난다(내려다볼 때 시야를 가리지 않게)
    push("sleeve", roundedBox(0.36, 0.50, 0.20, 0.09, 4, p => [p[0] * (1 - 0.12 * clamp(-p[1] / 0.25, 0, 1)), p[1], p[2]]), T(0, 1.10, 0.10));
    push("sleeve", roundedBox(0.32, 0.14, 0.19, 0.06, 3), T(0, 0.84, 0.10));
    for (const s of [-1, 1]) {
      const hip = [s * 0.095, 0.86, 0.07], knee = [s * 0.12, 0.47, 0.03], ankle = [s * 0.14, 0.09, 0.06];
      const seg = (a, b, r0, r1) => { const d = sub(b, a), L = Math.hypot(...d), z = nrm(sc(d, -1)), y = nrm(cross(z, [1, 0, 0])), x = cross(y, z); push("jeans", capsule(L, r0, r1, 14, 3), basis(a, x, y, z)); };
      seg(hip, knee, 0.075, 0.058); seg(knee, ankle, 0.056, 0.046);
      push("rubber", roundedBox(0.105, 0.075, 0.27, 0.03, 3), T(s * 0.15, 0.038, -0.02));
    }
    {
      // 스트랩: 위 혼 단추 → 왼쪽 어깨 → 등 → 몸통 끝 단추
      // (가슴에 붙여 지나가게 해 눈앞을 가리지 않는다)
      const a = toW(0.336, -0.022, -0.110), b = [-0.13, 1.30, -0.01], c = [-0.115, 1.415, 0.105], e = [0.10, 1.30, 0.205], f = [0.20, 1.05, 0.15], d = toW(-0.121, -0.022, 0.0);
      for (const [p, q] of [[b, c], [c, e], [e, f]]) {
        const dv = sub(q, p), L = Math.hypot(...dv), z = nrm(sc(dv, -1)), side = nrm(cross(z, [0, 0, 1])), y = nrm(cross(side, z)), x = cross(y, z);
        push("strap", roundedBox(0.044, 0.004, L, 0.0018, 1), chain(basis(lerp3(p, q, 0.5), x, y, z)));
      }
    }
    // ---- 무대 ----
    const EDGE = -2.3, DROP = -1.15;
    push("floor", [-7, 0, EDGE, 0, 1, 0, 7, 0, EDGE, 0, 1, 0, 7, 0, 4, 0, 1, 0, -7, 0, EDGE, 0, 1, 0, 7, 0, 4, 0, 1, 0, -7, 0, 4, 0, 1, 0]);
    push("stage", roundedBox(14, -DROP, 0.04, 0.005, 1), T(0, DROP / 2, EDGE - 0.02));
    for (const s of [-1, 1]) push("black", roundedBox(0.52, 0.30, 0.42, 0.02, 2, p => [p[0], p[1] + (p[2] > 0 ? 0 : -0.10) * (p[1] > 0 ? 1 : 0), p[2]]), T(s * 0.62, 0.15, -1.25));
    push("black", roundedBox(0.52, 0.035, 0.24, 0.006, 2), T(-0.12, 0.018, -0.45));
    push("pedalR", roundedBox(0.075, 0.045, 0.12, 0.006, 2), T(-0.29, 0.058, -0.45));
    push("pedalB", roundedBox(0.075, 0.045, 0.12, 0.006, 2), T(-0.16, 0.058, -0.45));
    push("pedalY", roundedBox(0.075, 0.045, 0.12, 0.006, 2), T(-0.03, 0.058, -0.45));
    push("black", roundedBox(0.09, 0.05, 0.16, 0.006, 2), T(0.08, 0.06, -0.45));
    push("rubber", capsule(0.9, 0.004, 0.004, 8, 2), chain(T(0.06, 0.006, -0.40), RY(-1.1)));
    // 마이크 스탠드(오른쪽 앞)
    push("black", cylinder(0.11, 0.015, 20), T(0.55, 0, -0.85));
    push("black", cylinder(0.009, 1.32, 10), T(0.55, 0, -0.85));
    push("black", capsule(0.35, 0.006, 0.006, 8, 2), chain(T(0.55, 1.32, -0.85), RY(2.6), RX(-0.25)));
    push("black", capsule(0.13, 0.020, 0.026, 12, 4), chain(T(0.40, 1.40, -0.57), RY(2.6), RX(-0.35)));
    // ---- 관객석: 낮은 바닥, 사람 실루엣(6무리로 나눠 따로 들썩이게), 휴대폰 불빛, 뒷벽 ----
    push("crowdFloor", [-14, DROP, EDGE, 0, 1, 0, 14, DROP, EDGE, 0, 1, 0, 14, DROP, -26, 0, 1, 0, -14, DROP, EDGE, 0, 1, 0, 14, DROP, -26, 0, 1, 0, -14, DROP, -26, 0, 1, 0]);
    const floorAt = z => DROP + Math.max(0, -z - 9) * 0.11;
    for (let r = 0; r < 12; r++) { const z = -9 - r * 1.1; push("crowdFloor", roundedBox(28, 0.12, 1.1, 0.01, 1), T(0, floorAt(z - 0.55) - 0.06, z - 0.55)); }
    push("wall", [-16, -2, -24, 0, 0, 1, 16, -2, -24, 0, 0, 1, 16, 12, -24, 0, 0, 1, -16, -2, -24, 0, 0, 1, 16, 12, -24, 0, 0, 1, -16, 12, -24, 0, 0, 1]);
    for (const s of [-1, 1]) push("wall", [s * 13, -2, EDGE, -s, 0, 0, s * 13, -2, -24, -s, 0, 0, s * 13, 12, -24, -s, 0, 0, s * 13, -2, EDGE, -s, 0, 0, s * 13, 12, -24, -s, 0, 0, s * 13, 12, EDGE, -s, 0, 0]);
    for (const key of Object.keys(groups)) { statics.push({ g: upload(groups[key]), mat: MAT[key], model: I4() }); delete groups[key]; }

    const crowdGroups = [], sticks = [], exitSigns = [];
    // 응원봉 색(분홍 · 하늘 · 초록 · 노랑 · 보라 · 주황 · 빨강 · 파랑)
    const STICK_COLORS = [[1.0, 0.18, 0.55], [0.15, 0.75, 1.0], [0.30, 1.0, 0.35], [1.0, 0.85, 0.18], [0.70, 0.30, 1.0], [1.0, 0.45, 0.10], [1.0, 0.12, 0.12], [0.20, 0.35, 1.0]];
    {
      const people = [[], [], [], [], [], []];
      const headG = capsule(0, 0.108, 0.108, 10, 4), torsoG = roundedBox(0.40, 0.58, 0.22, 0.11, 3, p => [p[0] * (p[1] > 0.12 ? 1 - (p[1] - 0.12) * 1.2 : 1), p[1], p[2]]), armG = capsule(0.55, 0.045, 0.040, 8, 2);
      let id = 0;
      for (let row = 0; row < 22; row++) {
        const z0 = -3.0 - row * 0.72;
        const span = 4.5 + row * 0.42;
        for (let x0 = -span; x0 <= span; x0 += 0.56) {
          id++;
          if (hash1(id) < 0.16) continue;
          const x = x0 + (hash1(id * 3.1) - 0.5) * 0.32, z = z0 + (hash1(id * 5.7) - 0.5) * 0.30, base = floorAt(z);
          const hgt = 1.50 + hash1(id * 7.3) * 0.28, sw = 0.88 + hash1(id * 2.2) * 0.25, k = Math.floor(hash1(id * 9.1) * 6);
          const face = (hash1(id * 4.4) - 0.5) * 0.5;
          const L = people[k];
          const tm = chain(T(x, base + hgt - 0.50, z), RY(face), S(sw, 1, 1));
          for (const v of xform(torsoG, tm)) L.push(v);
          for (const v of xform(headG, T(x + (hash1(id) - 0.5) * 0.03, base + hgt - 0.10, z))) L.push(v);
          const raised = hash1(id * 11.3);
          if (raised < 0.20) {
            for (const s of [-1, 1]) {
              if (raised < 0.10 && s > 0) continue;
              const sh = [x + s * 0.18 * sw, base + hgt - 0.30, z], tip = [x + s * (0.28 + hash1(id * s) * 0.12), base + hgt + 0.42, z + 0.06];
              const d = sub(tip, sh), len = Math.hypot(...d), zz = nrm(sc(d, -1)), yy = nrm(cross(zz, [1, 0, 0])), xx = cross(yy, zz);
              for (const v of xform(armG, chain(basis(sh, xx, yy, zz), S(1, 1, len / 0.55)))) L.push(v);
              if (raised < 0.15 && s < 0) sticks.push({ p: add(tip, [0, 0.02, 0.01]), k, c: Math.floor(hash1(id * 13.7) * STICK_COLORS.length), lean: (hash1(id) - 0.5) * 0.5, delay: hash1(id * 17.9) * 0.03 });
            }
          } else if (raised > 0.93) sticks.push({ p: [x + 0.12, base + hgt - 0.20, z + 0.22], k, c: Math.floor(hash1(id * 13.7) * STICK_COLORS.length), lean: (hash1(id) - 0.5) * 0.6, delay: hash1(id * 17.9) * 0.03, low: true });
        }
      }
      people.forEach(L => crowdGroups.push(upload(L)));

      for (const s of [-1, 1]) exitSigns.push(T(s * 12.9, 3.2, -20));
    }
    const quad = upload(quadXY());
    const exitGeo = upload(roundedBox(0.04, 0.22, 0.55, 0.01, 1));
    const stickGeo = upload(capsule(1, 0.020, 0.020, 8, 3)), stickGripGeo = upload(capsule(1, 0.024, 0.024, 8, 2));
    // 줄(소리 나는 부분은 매 프레임 떨림에 따라 그린다): 줄 하나는 길이 1, 굵기 1인 상자를 늘려 쓴다.
    const unitBox = upload(roundedBox(1, 1, 1, 0.45, 1));
    const strapGeo = upload(roundedBox(0.044, 0.004, 1, 0.0018, 1));
    // 스트랩 양 끝(기타 단추에 걸린 칸)은 기타가 기울면 따라가야 하므로 매번 그린다.
    function strapEnds(out) {
      for (const [p, q] of [[toW(0.336, -0.022, -0.110), [-0.13, 1.30, -0.01]], [[0.20, 1.05, 0.15], toW(-0.121, -0.022, 0.0)]]) {
        const dv = sub(q, p), L = Math.hypot(...dv), z = nrm(sc(dv, -1)), side = nrm(cross(z, [0, 0, 1])), y = nrm(cross(side, z)), x = cross(y, z);
        drawItem(strapGeo, chain(basis(lerp3(p, q, 0.5), x, y, z), S(1, 1, L)), MAT.strap);
      }
    }
    const pickGeo = upload((() => {
      const P = spline([[0, -0.0145], [0.0115, 0.002], [0.0095, 0.0120], [0, 0.0145], [-0.0095, 0.0120], [-0.0115, 0.002]], 5);
      return [...capPoly(P, 0.0006, true), ...capPoly(P, -0.0006, false), ...wallPoly(P, -0.0006, 0.0006, true)];
    })());

    // ---- 손(피부는 매 프레임 이어진 표면으로) ----
    const nailGeo = upload(roundedBox(1, 1, 1, 0.3, 3));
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
    const sleeveGeo = upload(capsule(0.15, 0.048, 0.043, 18, 4, 1.15));
    const armGeo = upload(capsule(1, 0.050, 0.047, 18, 4, 1.1));

    // ---- 상태 ----
    let plan = buildPlan([]);
    let width = 1, height = 1, orbit = { yaw: 0, pitch: 0, zoom: 1 };
    const cam = { init: false, look: [0, 0, 0], vel: [0, 0, 0] };
    const ik = [0, 1].map(() => [0, 1, 2, 3, 4].map(() => [0.4, 0.9, 0]));
    let fb = null;
    const ZERO3 = [0, 0, 0];

    function setNotes(list) {
      plan = buildPlan(Array.isArray(list) ? list : []);
      cam.init = false;
      for (const h of ik) for (const s of h) s[2] = 0;
    }
    function layout(w, h, o) {
      width = Math.max(1, w | 0); height = Math.max(1, h | 0);
      if (o) orbit = o;
      if (!fb || fb.w !== width || fb.h !== height) setupFbo(width, height);
    }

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
      if (fb) { fb.w = w; fb.h = h; }
    }

    // ---- 시간 → 손 위치 · 손가락 · 피크 · 줄 ----
    const lastAt = (list, t, key = "start") => { let a = 0, b = list.length - 1, j = -1; while (a <= b) { const m = (a + b) >> 1; if (list[m][key] <= t) { j = m; a = m + 1; } else b = m - 1; } return j; };
    // 기타 기울임 정도: 손 자리가 7프렛 → 16프렛으로 갈수록 0 → 1. 조금 앞서(0.3초) 미리 기울인다.
    function tiltAt(t) {
      const p = Math.max(poseAt(t).p, poseAt(t + 0.3).p);
      const u = clamp((p - 7) / 9, 0, 1);
      return u * u * (3 - 2 * u);
    }
    function poseAt(t) {
      const P = plan.poses;
      const a = Math.max(0, lastAt(P, t, "moveStart"));
      const p = P[a];
      if (a > 0 && t < p.moveEnd) {
        const q = P[a - 1], u = clamp((t - p.moveStart) / Math.max(1e-3, p.moveEnd - p.moveStart), 0, 1);
        const e = u * u * u * (10 - 15 * u + 6 * u * u);
        return { p: q.p + (p.p - q.p) * e, lift: Math.sin(Math.PI * u) * Math.min(1, Math.abs(p.p - q.p) / 3) };
      }
      return { p: p.p, lift: 0 };
    }
    // 손 위치 p(실수)에서 손바닥 중심의 줄 방향 자리: 검지 칸과 새끼 칸의 가운데
    const slotX = f => (f <= 0.5 ? SCALE - 0.01 : fretX(f) + 0.45 * (fretX(f - 1) - fretX(f)));
    function fingerPhase(f, t) {
      const list = plan.fingers[f];
      let a = 0, b = list.length - 1, j = -1;
      while (a <= b) { const m = (a + b) >> 1; if (list[m].start - 0.02 - list[m].app <= t) { j = m; a = m + 1; } else b = m - 1; }
      if (j < 0) return { mode: "rest" };
      const s = list[j], pressT = s.start - 0.02;
      if (t < pressT) return { mode: "approach", s, u: (t - (pressT - s.app)) / s.app };
      if (t <= s.end) return { mode: "press", s };
      if (t <= s.end + 0.08) return { mode: "release", s, u: (t - s.end) / 0.08 };
      return { mode: "rest" };
    }
    // 피크 끝의 자리(B): 스트로크마다 줄 앞에서 출발해 그 순간 줄들을 지나 반대편에 선다. 사이에는 줄 위로 살짝 떠서 옮긴다.
    const PICK_REST = [PICK_X, STR_Y + 0.016, 0.004];
    function strokeKeys(st) {
      const z0 = strZ(st.strings[0], PICK_X), z1 = strZ(st.strings[st.strings.length - 1], PICK_X);
      const spread = 0.006 * (st.strings.length - 1);
      return { t0: st.t - spread / 2 - 0.016, t1: st.t + spread / 2 + 0.016, ta: st.t - spread / 2, tb: st.t + spread / 2,
        z0: z0 - st.dir * 0.0065, z1: z1 + st.dir * 0.0065, za: z0, zb: z1 };
    }
    function pickAt(t) {
      const S = plan.strokes;
      const j = lastAt(S, t + 0.03, "t");
      const keyOf = i => (i >= 0 && i < S.length ? strokeKeys(S[i]) : null);
      const cur = keyOf(j), nxt = keyOf(j + 1);
      const yHit = STR_Y - 0.0015, yHover = STR_Y + 0.0055;
      if (cur && t >= cur.t0 && t <= cur.t1) {
        let z;
        if (t < cur.ta) z = cur.z0 + (cur.za - cur.z0) * ease((t - cur.t0) / Math.max(1e-3, cur.ta - cur.t0));
        else if (t <= cur.tb) z = cur.za + (cur.zb - cur.za) * ((t - cur.ta) / Math.max(1e-3, cur.tb - cur.ta) || 1);
        else z = cur.zb + (cur.z1 - cur.zb) * ease((t - cur.tb) / Math.max(1e-3, cur.t1 - cur.tb));
        return { p: [PICK_X, yHit, z], dir: S[j].dir, hit: 1 };
      }
      const from = cur ? [PICK_X, yHit, cur.z1] : PICK_REST, fromT = cur ? cur.t1 : -1e9;
      if (!nxt) {
        const u = ease((t - fromT - 0.4) / 0.8);
        return { p: lerp3(lerp3(from, [PICK_X, yHover, from[2]], ease((t - fromT) / 0.06)), PICK_REST, u), dir: cur ? S[j].dir : 1, hit: 0 };
      }
      const to = [PICK_X, yHit, nxt.z0], gap = nxt.t0 - fromT;
      if (gap > 1.6) {
        const away = Math.min(ease((t - fromT - 0.3) / 0.6), ease((nxt.t0 - t - 0.1) / 0.5));
        const base = t - fromT < nxt.t0 - t ? lerp3(from, [PICK_X, yHover, from[2]], ease((t - fromT) / 0.06)) : lerp3([PICK_X, yHover, to[2]], to, ease(1 - (nxt.t0 - t) / 0.06));
        return { p: lerp3(base, PICK_REST, away), dir: S[j + 1].dir, hit: 0 };
      }
      const u = clamp((t - fromT) / Math.max(1e-3, gap), 0, 1), e = ease(u);
      const p = lerp3(from, to, e);
      // 다른 줄을 건드리지 않게 옮기는 동안 줄 위로 뜬다(같은 자리로 돌아오면 조금만)
      const across = Math.min(1, Math.abs(to[2] - from[2]) / 0.008);
      p[1] = yHit + (yHover - yHit) * Math.sin(Math.PI * u) * (0.35 + 0.65 * across);
      return { p, dir: S[j + 1].dir, hit: 0 };
    }
    // 줄 상태: 누른 프렛, 떨림 크기(0~1), 음
    function stringAt(s, t) {
      const list = plan.strings[s];
      const j = lastAt(list, t);
      if (j < 0) return null;
      const n = list[j];
      if (t > n.end + 0.5) return null;
      const age = t - n.start;
      let amp = n.vel * Math.exp(-age * 1.8) * (0.55 + 0.45 * Math.exp(-age * 9));
      if (t > n.end) amp *= Math.exp(-(t - n.end) * 22);
      if (amp < 0.004) return null;
      return { f: n.f, amp, midi: n.midi, part: n.part, age };
    }

    // ---- 손 만들기(1인칭 피아니스트와 같은 손 모델; 손 틀 M과 손끝 목표만 다르다) ----
    // h: 0 왼손(누르는 손), 1 오른손(피크). M: 세상 좌표 손 틀. targets[f] = { E, w(0~1 누르는 정도), press }
    let dbgErr = null;
    // 점이 몸통 윤곽(B의 x · z) 안에 있는가
    function inBody(x, z) {
      let inside = false;
      for (let i = 0, j = body.length - 1; i < body.length; j = i++) {
        const [xi, zi] = body[i], [xj, zj] = body[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
      }
      return inside;
    }
    const ARM_R = 0.040;   // 팔뚝(소매) 반지름 + 여유
    function forearmClearOfBody(wrist, dir) {
      const front = toWd(0, 1, 0);
      // 몸통 판(앞면 y = 0, 뒷면 y = -0.045)을 지나는 팔뚝 점을 가까운 쪽 면 밖으로 내보낸다.
      // 손목은 손가락이 정하므로 팔꿈치만 움직인다(팔뚝이 넥 뒤 · 몸통 뒤로 돌아 들어가는 모양).
      let side = 0;
      for (let it = 0; it < 8; it++) {
        const elbowP = add(wrist, sc(dir, FOREARM));
        let need = 0;
        for (let k = 2; k <= 14; k++) {
          const u = k / 14, q = toB(lerp3(wrist, elbowP, u));
          if (q[1] > ARM_R || q[1] < -0.045 - ARM_R || !inBody(q[0], q[2])) continue;
          if (!side) side = q[1] > -0.0225 ? 1 : -1;
          const d = side > 0 ? ARM_R + 0.004 - q[1] : q[1] + 0.045 + ARM_R + 0.004;
          need = Math.max(need, d / u);
        }
        if (need < 0.002) break;
        dir = nrm(add(sc(dir, FOREARM), sc(front, side * need)));
      }
      return dir;
    }
    function handMesh(h, M, elbow, targets, thumbE, out, opts = {}) {
      const sx = h ? 1 : -1, HG = handGeo[h];
      const up = nrm(td(M, 0, 1, 0)), fwd = nrm(td(M, 0, 0, -1)), side = nrm(td(M, 1, 0, 0));
      const wristP0 = tp(M, 0, 0, 0);
      let dir = nrm(sub(elbow, wristP0));
      // 왼팔: 높은 프렛(몸통 가까이)에서는 팔뚝이 몸통을 지나간다. 몸통 앞면(B y = 0) 위로 띄워 팔을 앞으로 내민다.
      if (h === 0) dir = forearmClearOfBody(wristP0, dir);
      // 팔: 팔꿈치 → 손목 → 손바닥을 한 덩어리 피부로, 소매는 팔꿈치 쪽에
      {
        const z = dir, y0 = nrm(sub([0, 1, 0], sc(z, z[1]))), x0 = cross(y0, z);
        const elbowP = add(wristP0, sc(dir, FOREARM));
        const Mf = basis(elbowP, x0, y0, z);
        out.push({ g: sleeveGeo, m: chain(Mf, T(0, 0, 0.05)), mat: MAT.sleeve });
        const rings = [];
        const wristP = tp(M, 0, 0, 0.016);
        [0, 0.2, 0.4, 0.56, 0.7, 0.82, 0.92].forEach((u, k) => {
          const bl = k >= 5 ? (k - 4) * 0.3 : 0;
          const xa = nrm(lerp3(x0, side, bl)), ya = nrm(lerp3(y0, up, bl));
          rings.push({ p: lerp3(elbowP, wristP, u), x: xa, y: ya, w: 0.035 - 0.0085 * u, top: 0.030 - 0.011 * u, h: 0.030 - 0.011 * u, fb: 1, tint: 0 });
        });
        for (const [z1, w, hh, tint] of PALM) {
          const bulge = Math.exp(-(((z1 + 0.032) / 0.026) ** 2));
          rings.push({ p: tp(M, sx * (0.002 - 0.005 * bulge), 0.002 - 0.002 * bulge, z1), x: side, y: up, w: w + 0.005 * bulge, top: hh * 1.08, h: hh * (1 + 0.25 * bulge), fb: 0.8, tint });
        }
        loftFill(HG.data, HAND_LAYOUT.parts[0], rings);
        // 위팔(어깨 → 팔꿈치)
        const sh = SHOULDER[h], dv = sub(elbowP, sh), L = Math.hypot(...dv), zz = nrm(sc(dv, -1)), yy = nrm(cross(zz, [1, 0, 0])), xx = cross(yy, zz);
        out.push({ g: armGeo, m: chain(basis(sh, xx, yy, zz), S(1, 1, L)), mat: MAT.sleeve });
      }
      // 네 손가락
      for (let f = 1; f <= 4; f++) {
        const F = FING[f], tg = targets[f];
        const K = tp(M, sx * F.k[0], F.k[1], F.k[2]);
        const D = sub(tg.E, K);
        const hzD = sub(D, sc(up, dot(D, up)));
        let yaw = Math.atan2(dot(hzD, side), dot(hzD, fwd));
        const lim = tg.press ? 1.1 : 0.6;
        yaw = clamp(yaw, -lim, lim);
        const fdir = nrm(add(sc(fwd, Math.cos(yaw)), sc(side, Math.sin(yaw))));
        const pd = dot(D, fdir), phh = dot(D, up), Lsum = F.L[0] + F.L[1] + F.L[2];
        const stretch = tg.press ? clamp(Math.hypot(pd, phh) / (Lsum * 0.97), 1, 1.06) : 1;
        const Ls = stretch > 1 ? F.L.map(v => v * stretch) : F.L;
        const th = solvePlanar(Ls, opts.k ?? 0.62, pd, phh, ik[h][f], opts.aMin ?? -0.3, 1.8, 1.5);
        let J = K;
        const pts = [], upsF = [];
        th.forEach((a, i) => {
          const dI = add(sc(fdir, Math.cos(a)), sc(up, -Math.sin(a))), uI = add(sc(fdir, Math.sin(a)), sc(up, Math.cos(a)));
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
        if (dbgErr && tg.press) dbgErr.push([h, f, Math.hypot(...sub(J, tg.E))]);
      }
      // 엄지
      {
        const C = tp(M, sx * THUMB.c[0], THUMB.c[1], THUMB.c[2]);
        const MCP0 = tp(M, sx * THUMB.mcp[0], THUMB.mcp[1], THUMB.mcp[2]);
        const E = thumbE;
        const baseLen = Math.hypot(...sub(MCP0, C)), md0 = nrm(sub(MCP0, C));
        const md = nrm(add(sc(md0, 0.45), sc(nrm(sub(E, C)), 0.55)));
        const MCP = add(C, sc(md, baseLen));
        let tUp = nrm(td(M, sx * THUMB.up[0], THUMB.up[1], THUMB.up[2]));
        const D = sub(E, MCP);
        const fdir = nrm(sub(D, sc(tUp, dot(D, tUp))));
        tUp = nrm(sub(tUp, sc(fdir, dot(tUp, fdir))));
        const metaUp = nrm(sub(tUp, sc(md, dot(tUp, md))));
        const pd = dot(D, fdir), phh = dot(D, tUp);
        const th = solvePlanar(THUMB.L, 0, pd, phh, ik[h][0], -0.35, 1.15, 1.2);
        let J = MCP;
        const pts = [C, lerp3(C, MCP, 0.55), MCP], upsT = [metaUp, metaUp];
        th.forEach((a, i) => {
          const dI = add(sc(fdir, Math.cos(a)), sc(tUp, -Math.sin(a))), uI = add(sc(fdir, Math.sin(a)), sc(tUp, Math.cos(a)));
          upsT.push(uI);
          if (i === 1) {
            const z = sc(dI, -1), x = cross(uI, z), Mi = basis(J, x, uI, z);
            out.push({ g: nailGeo, m: chain(Mi, T(0, THUMB.r[4] * 0.84, -THUMB.L[1] * 0.60), RX(-0.06), S(THUMB.r[4] * 1.55, THUMB.r[4] * 0.28, THUMB.L[1] * 0.6)), mat: MAT.nail });
          }
          J = add(J, sc(dI, THUMB.L[i]));
          pts.push(J);
        });
        loftFill(HG.data, HAND_LAYOUT.parts[1], chainRings(pts, upsT, [THUMB.r[0], THUMB.r[0] * 0.86, THUMB.r[1], THUMB.r[2], THUMB.r[3]], [0.0, 0.10, 0.07]));
        if (opts.thumbOut) opts.thumbOut.tip = J;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, HG.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, HG.data);
      out.push({ g: HG, m: I4(), mat: MAT.skin });
    }
    // 손 틀을 옮겨(회전은 그대로) 누르는 손가락이 모두 편하게 닿게 한다.
    function reachFrame(R, origin, sx, reach) {
      let O = origin.slice();
      const frame = () => { const m = new Float32Array(R); m[12] = O[0]; m[13] = O[1]; m[14] = O[2]; return m; };
      let M = frame();
      for (let it = 0; it < 24 && reach.length; it++) {
        let mv = [0, 0, 0], n = 0, worst = 0;
        for (const r of reach) {
          const K = tp(M, sx * r.loc[0], r.loc[1], r.loc[2]), Dv = sub(r.E, K), d = Math.hypot(...Dv);
          if (d > r.L) { mv = add(mv, sc(nrm(Dv), d - r.L)); n++; worst = Math.max(worst, d - r.L); }
          if (d < r.Lmin) { mv = add(mv, sc(nrm(Dv), -(r.Lmin - d) * 0.7)); n++; worst = Math.max(worst, r.Lmin - d); }
        }
        if (!n || worst < 0.001) break;
        O = add(O, sc(mv, 1.1 / n));
        M = frame();
      }
      return M;
    }

    // 왼손: 손바닥이 넥 아래(1번 줄 쪽)에서 넥을 받치고, 손가락이 지판 위로 넘어와 줄을 누른다. 엄지는 넥 뒤.
    const TUNE = { lf: [0, 0.80, -0.60], ky: 0.022, kz: 0.024, aMin: -0.45, grip: [-0.046, -0.05, -0.1], rf: [0.30, -0.40, 0.87] };
    if (typeof window !== "undefined") window.__gtune = TUNE;
    function leftHand(t, out) {
      const LH_FWD = nrm(TUNE.lf);   // B: 손목 → 손마디(넥 쪽으로, 지판 앞으로)
      const pose = poseAt(t), p = pose.p;
      const palmX = (slotX(p) + slotX(p + 3)) / 2 + 0.004;
      const fw = LH_FWD, sideB = [1, 0, 0], zl = sc(fw, -1), yl = cross(zl, sideB);
      // 세상 좌표 회전(손 틀 축): x = 헤드 쪽, y = 손등, z = 손목 쪽
      const R = basis([0, 0, 0], toWd(...sideB), toWd(...yl), toWd(...zl));
      // 가운데 손가락 손마디가 지판 가장자리 앞 아래에 오게
      const kLoc = [-0.004 * -1, 0.0025, -0.099];
      const Kc = toW(palmX, TUNE.ky + pose.lift * 0.012, neckW(palmX) / 2 + TUNE.kz);
      const origin = sub(Kc, td(R, ...kLoc));
      // 손끝 목표
      const targets = [null];
      const reach = [];
      for (let f = 1; f <= 4; f++) {
        const ph = fingerPhase(f, t), F = FING[f], rTip = F.r[3];
        const rest = (() => { const fx = slotX(p + f - 1); return toW(fx, STR_Y + 0.017 + rTip, 0.012 - f * 0.002); })();
        const pressAt = s => {
          if (s.barre) return toW(pressX(s.f), FRET_TOP + 0.0016 + rTip * 0.75, strZ(s.s, pressX(s.f)) - 0.004);
          const x = pressX(s.f);
          return toW(x, FRET_TOP + 0.0012 + rTip * 0.9, strZ(s.s, x));
        };
        let E = rest, w = 0, press = false;
        if (ph.mode === "press") { E = pressAt(ph.s); w = 1; press = true; }
        else if (ph.mode === "approach") {
          const u = clamp(ph.u, 0, 1), e = ease(u);
          E = lerp3(rest, pressAt(ph.s), e); E = add(E, sc(G_N, 0.010 * Math.sin(Math.PI * u))); w = e; press = u > 0.6;
        } else if (ph.mode === "release") { const u = clamp(ph.u, 0, 1); E = lerp3(pressAt(ph.s), rest, ease(u)); w = 1 - ease(u); }
        if (pose.lift > 0 && !press) E = add(E, sc(G_N, 0.008 * pose.lift));
        targets.push({ E, w, press });
        if (press) { const Ls = F.L[0] + F.L[1] + F.L[2]; reach.push({ loc: F.k, E, L: Ls * 0.86, Lmin: Ls * 0.42 }); }
      }
      const M = reachFrame(R, origin, -1, reach);
      // 엄지: 넥 뒤, 손 자리 가운데쯤
      const thumbE = toW(palmX + 0.006, NECK_BACK - 0.0105, 0.010);
      const elbow = lerp3(ELBOW[0], ELBOW_HIGH, tiltAt(t));
      handMesh(0, M, elbow, targets, thumbE, out, { k: 0.66, aMin: TUNE.aMin });
      return { palm: toW(palmX, 0, 0) };
    }
    // 오른손: 몸통 윗변에 팔뚝을 얹고, 엄지와 검지 옆면 사이에 피크를 쥔다. 피크 끝이 줄을 지난다.
    function rightHand(t, out, pk) {
      const P = toW(...pk.p);
      const fwdB = nrm(TUNE.rf), upB0 = [0.1, 1, 0.25];
      const upB = nrm(sub(upB0, sc(fwdB, dot(upB0, fwdB))));
      const zl = sc(fwdB, -1), xl = cross(upB, zl);
      // 스트로크 방향으로 손목이 살짝 돈다
      const R0 = basis([0, 0, 0], toWd(...xl), toWd(...upB), toWd(...zl));
      const swing = pk.hit ? 0.10 * pk.dir : 0;
      const R = mul(R0, RY(swing * 0.4));
      // 피크를 쥐는 곳(엄지 끝 ~ 검지 끝마디 사이)이 손 틀에서 이 자리에 온다
      const grip = TUNE.grip;
      const gripW = add(P, toWd(0, 0.014, 0));
      const origin = sub(gripW, td(R, ...grip));
      const M = mul(T(...origin), R);
      const zB = toWd(0, 0, 1), yB = toWd(0, 1, 0);
      const targets = [null];
      targets.push({ E: add(gripW, add(sc(zB, 0.0068), sc(yB, -0.002))), w: 1, press: true });   // 검지: 피크 아래쪽 면
      for (let f = 2; f <= 4; f++) {
        // 나머지 손가락은 손바닥 쪽으로 느슨하게 말아 쥔다
        const K = tp(M, FING[f].k[0], FING[f].k[1], FING[f].k[2]);
        targets.push({ E: add(K, add(sc(nrm(td(M, 0, 0, -1)), 0.018 + f * 0.002), sc(nrm(td(M, 0, 1, 0)), -0.042 + f * 0.003))), w: 0, press: false });
      }
      const thumbE = add(gripW, add(sc(zB, -0.0085), sc(yB, 0.001)));   // 엄지: 피크 위쪽 면
      handMesh(1, M, ELBOW[1], targets, thumbE, out, { k: 0.7, aMin: -0.1 });
      // 피크: 끝이 P, 넓은 면은 줄 방향(B x)과 지판 바깥(B y)을 따라
      // (피크 도형은 x · z 평면에 끝이 -z. 그 -z를 B의 -y(줄 쪽)로, 두께를 B의 z로 놓는다)
      out.push({ g: pickGeo, m: basis(add(P, toWd(0, 0.0145, 0)), toWd(1, 0, 0), toWd(0, 0, 1), toWd(0, 1, 0)), mat: MAT.pick });
      return { grip: gripW };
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
    const postPass = (prog, target, w, h, setup) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, w, h);
      gl.useProgram(prog.p); setup(prog.u);
      gl.bindVertexArray(triVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const bindTex = (unit, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); };
    // 줄 한 토막(B 자리 a → b)을 상자로: 굵기 r, 옆(z)으로 더 벌린 폭 wz
    function strSeg(a, b, r, wz) {
      const d = sub(b, a), len = Math.hypot(...d), ang = Math.atan2(-d[2], d[0]), tilt = Math.atan2(d[1], Math.hypot(d[0], d[2]));
      return chain(GM, T(...lerp3(a, b, 0.5)), RY(ang), RZ(tilt), S(len, r * 2, Math.max(r * 2, wz)));
    }
    // 관객 반응: 덩어리 시작마다 크기만큼 '들썩임'을 쌓고 천천히 가라앉힌다.
    // 응원봉 흔들기: 휘두르는 박(plan.swings)에서 0.04초 만에 앞으로 젖히고 0.3초쯤에 걸쳐 돌아온다.
    function stickSnap(t) {
      const W = plan.swings || [];
      let a = 0, b = W.length;
      while (a < b) { const m = (a + b) >> 1; if (W[m][0] <= t) a = m + 1; else b = m; }
      if (!a) return 0;
      const [t0, strength] = W[a - 1], age = t - t0;
      if (age > 0.6) return 0;
      return strength * (age < 0.04 ? age / 0.04 : Math.exp(-(age - 0.04) * 9));
    }
    function crowdPulse(t) {
      const O = plan.onsets;
      let a = 0, b = O.length;
      while (a < b) { const m = (a + b) >> 1; if (O[m][0] < t - 1.2) a = m + 1; else b = m; }
      let hit = 0, dens = 0;
      for (let i = a; i < O.length && O[i][0] <= t; i++) { const age = t - O[i][0]; hit += Math.exp(-age * 7) * Math.min(1, O[i][1] / 3 + 0.3) * O[i][2]; dens += 1; }
      return { hit: Math.min(1.5, hit), dens: Math.min(1, dens / 8) };
    }

    function render(time, playing, now, realDt, jumped) {
      if (!fb) setupFbo(width, height);
      const dbgT = typeof window !== "undefined" ? window.__guitaristDebugTime : null;
      const t = typeof dbgT === "number" ? dbgT : time, dt = Math.max(0, Math.min(0.1, realDt || 0.016));
      dbgErr = typeof window !== "undefined" && window.__guitaristDebug ? [] : null;
      const tilt = tiltAt(t);
      setGuitarTilt(tilt);
      const pk = pickAt(t);
      const items = [];
      const L = leftHand(t, items);
      const Rr = rightHand(t, items, pk);
      // 시선: 누르는 손(넥) 쪽을 주로, 피크 쪽을 조금. 천천히 따라간다.
      const target = lerp3(L.palm, Rr.grip, 0.28);
      if (!cam.init || jumped) { cam.look = target.slice(); cam.vel = [0, 0, 0]; cam.init = true; }
      else {
        const k = 3.0, c = 2 * Math.sqrt(k) * 1.05;
        for (let i = 0; i < 3; i++) { cam.vel[i] += ((target[i] - cam.look[i]) * k - cam.vel[i] * c) * dt; cam.look[i] += cam.vel[i] * dt; }
      }
      const pulse = crowdPulse(t);
      const nod = pulse.hit * 0.006;
      const sway = Math.sin(now * 0.8) * (0.004 + 0.008 * pulse.dens);
      const neck = [0.015 + sway, 1.50 - nod * 0.5, 0.085];
      let yaw = Math.atan2(cam.look[0] - neck[0], -(cam.look[2] - neck[2]));
      let pitch = Math.atan2(cam.look[1] - (neck[1] + 0.12), Math.hypot(cam.look[0] - neck[0], cam.look[2] - neck[2]));
      yaw = clamp(yaw - clamp(orbit.yaw || 0, -1.3, 1.3), -1.7, 1.7);
      pitch = clamp(pitch - clamp(orbit.pitch || 0, -1.35, 0.45), -1.45, 0.22);
      const dirv = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
      // 고개를 숙이면 눈이 앞으로 나온다(목을 축으로 돈다)
      const eye = add(neck, add([0, 0.12, 0], sc(dirv, 0.085)));
      const aspect = width / height;
      let vfov = Math.max(50 * Math.PI / 180, Math.min(92 * Math.PI / 180, 2 * Math.atan(Math.tan(37 * Math.PI / 180) / aspect)));
      vfov = clamp(vfov * clamp(orbit.zoom || 1, 0.55, 1.5), 20 * Math.PI / 180, 110 * Math.PI / 180);
      const roll = Math.sin(now * 0.8 - 0.4) * 0.006;
      let vp = mul(perspective(vfov, aspect, 0.02, 60), lookAt(eye, add(eye, dirv), [Math.sin(roll), Math.cos(roll), 0]));
      const dbg = typeof window !== "undefined" && window.__guitaristDebugCam;
      if (dbg) { vp = mul(perspective((dbg.fov || 40) * Math.PI / 180, aspect, 0.01, 60), lookAt(dbg.eye, dbg.at, [0, 1, 0])); eye[0] = dbg.eye[0]; eye[1] = dbg.eye[1]; eye[2] = dbg.eye[2]; }
      if (dbgErr) window.__guitaristDebug.push({ t, err: dbgErr });

      // 줄 상태 → 작은 빛
      const strState = [];
      lp.fill(0); lc.fill(0);
      let nl = 0;
      for (let s = 0; s < 6; s++) {
        const st = stringAt(s, t); strState.push(st);
        if (!st || nl >= NL) continue;
        const xa = st.f > 0 ? fretX(st.f) : SCALE, mid = toW(xa * 0.5, STR_Y + 0.006, strZ(s, xa * 0.5));
        const c = glowRgb(st.midi), I = st.amp * 0.55;
        lp[nl * 4] = mid[0]; lp[nl * 4 + 1] = mid[1]; lp[nl * 4 + 2] = mid[2]; lp[nl * 4 + 3] = 0.09;
        lc[nl * 3] = c[0] * I; lc[nl * 3 + 1] = c[1] * I; lc[nl * 3 + 2] = c[2] * I; nl++;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, fb ? (fb.ms || fb.scene) : null);
      gl.viewport(0, 0, width, height);
      const fog = [0.010, 0.008, 0.016];
      gl.clearColor(fog[0], fog[1], fog[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.useProgram(mesh.p); lastUniform = null; gl.vertexAttrib1f(2, 0);
      const U = mesh.u;
      gl.uniformMatrix4fv(U("uVP"), false, vp);
      gl.uniform3fv(U("uEye"), eye);
      gl.uniform4fv(U("uLP[0]"), lp); gl.uniform3fv(U("uLC[0]"), lc); gl.uniform1i(U("uNL"), nl);
      // 머리 위 앞쪽 핀 조명(따뜻한 흰빛)이 기타와 손을 비춘다
      const spotP = [0.35, 3.4, -1.6], spotT = [-0.05, 1.0, -0.25];
      gl.uniform3fv(U("uSpotP"), spotP); gl.uniform3fv(U("uSpotD"), nrm(sub(spotT, spotP)));
      gl.uniform3f(U("uSpotC"), 1.15, 0.92, 0.70); gl.uniform2f(U("uSpotCone"), Math.cos(9 * Math.PI / 180), Math.cos(20 * Math.PI / 180));
      // 뒤쪽 색 조명: 무대 바닥과 몸 가장자리를 물들이고 연주가 셀수록 밝아진다
      const backP = [0, 4.2, 2.6], backT = [0, 0, -1.4];
      const hue = (now * 0.05) % 1, bc = [0.5 + 0.5 * Math.cos(6.283 * hue), 0.5 + 0.5 * Math.cos(6.283 * (hue - 0.33)), 0.5 + 0.5 * Math.cos(6.283 * (hue - 0.66))];
      const bI = 0.7 + 1.6 * pulse.hit;
      gl.uniform3fv(U("uBackP"), backP); gl.uniform3fv(U("uBackD"), nrm(sub(backT, backP)));
      gl.uniform3f(U("uBackC"), bc[0] * bI, bc[1] * bI * 0.7, bc[2] * bI); gl.uniform2f(U("uBackCone"), Math.cos(18 * Math.PI / 180), Math.cos(42 * Math.PI / 180));
      // 무대 앞에서 관객 쪽으로 새어 나가는 빛(가까운 줄만 희미하게)
      gl.uniform3fv(U("uDirL"), nrm([0.1, 0.55, 1.0])); gl.uniform3f(U("uDirC"), 0.10 + 0.08 * pulse.hit, 0.065 + 0.04 * pulse.hit, 0.05);
      gl.uniform3f(U("uAmbUp"), 0.012, 0.011, 0.018); gl.uniform3f(U("uAmbDn"), 0.004, 0.003, 0.005);
      gl.uniform3fv(U("uFogC"), fog); gl.uniform1f(U("uFogD"), 0.035);
      for (const s of statics) drawItem(s.g, s.model, s.mat);
      strapEnds();
      // 관객(무리마다 따로 들썩인다)
      crowdGroups.forEach((g, k) => {
        const ph = k * 1.7, b = pulse.hit * 0.035 * (0.5 + 0.5 * Math.sin(ph + now * 0.7)) + Math.sin(now * (1.1 + k * 0.13) + ph) * 0.012;
        drawItem(g, T(0, b, 0), MAT.crowd);
      });
      // 응원봉: 센 박마다 앞(무대 쪽)으로 순간 '탁' 흔들고 돌아온다. 무리마다 · 사람마다 조금씩 늦게.
      for (const st of sticks) {
        const k = st.k, ph = k * 1.7, b = pulse.hit * 0.035 * (0.5 + 0.5 * Math.sin(ph + now * 0.7)) + Math.sin(now * (1.1 + k * 0.13) + ph) * 0.012;
        const snap = stickSnap(t - k * 0.008 - st.delay);
        const a = snap * (st.low ? 0.7 : 1.05) + Math.sin(now * 1.3 + k + st.lean * 5) * 0.06;
        const dir = nrm([Math.sin(st.lean) * Math.cos(a), Math.cos(st.lean) * Math.cos(a), Math.sin(a)]);
        const len = 0.36, zz = sc(dir, -1), yy = nrm(cross(zz, [1, 0, 0])), xx = cross(yy, zz);
        const grip = add(st.p, [0, b, 0]);
        const c = STICK_COLORS[st.c], I = 1.5 + 0.9 * snap;
        drawItem(stickGeo, basis(grip, xx, yy, sc(zz, len)), MAT.glow, [c[0] * I, c[1] * I, c[2] * I]);
        drawItem(stickGripGeo, basis(grip, xx, yy, sc(zz, -0.09)), MAT.crowd);
      }
      for (const m of exitSigns) drawItem(exitGeo, m, MAT.glow, [0.02, 0.45, 0.12]);
      // 무대 앞 가장자리 띠 조명
      drawItem(unitBox, chain(T(0, -0.03, -2.325), S(14, 0.012, 0.012)), MAT.glow, [0.45 * (0.6 + 0.4 * pulse.hit), 0.20, 0.06]);
      // 이펙터 불빛
      drawItem(unitBox, chain(T(-0.29, 0.083, -0.49), S(0.006, 0.004, 0.006)), MAT.glow, [2.5, 0.2, 0.1]);
      drawItem(unitBox, chain(T(-0.16, 0.083, -0.49), S(0.006, 0.004, 0.006)), MAT.glow, [0.1, 0.4, 2.5]);
      // 줄: 누른 프렛 앞(너트 쪽)은 가만히, 뒤(브리지 쪽)는 떨리며 빛난다
      for (let s = 0; s < 6; s++) {
        const st = strState[s], r = GAUGE[s], mat = s < 3 ? MAT.wound : MAT.string;
        const fx = st && st.f > 0 ? pressX(st.f) : SCALE;
        if (st && st.f > 0) drawItem(unitBox, strSeg([SCALE + 0.002, STR_Y, strZ(s, SCALE)], [fx, FRET_TOP + r, strZ(s, fx)], r, 0), mat);
        if (!st) { drawItem(unitBox, strSeg([SCALE + 0.002, STR_Y, strZ(s, SCALE)], [-0.004, STR_Y - 0.0002, strZ(s, 0)], r, 0), mat); continue; }
        const c = glowRgb(st.midi), N = 10;
        const vib = st.amp * Math.abs(Math.sin(st.age * (40 + s * 9) + s));
        const x0 = st.f > 0 ? fretX(st.f) : SCALE;
        for (let i = 0; i < N; i++) {
          const u0 = i / N, u1 = (i + 1) / N, env = Math.sin(Math.PI * (u0 + u1) / 2);
          const xa = x0 + (-0.004 - x0) * u0, xb = x0 + (-0.004 - x0) * u1;
          const a = [xa, STR_Y, strZ(s, xa)], b = [xb, STR_Y, strZ(s, xb)];
          if (i === 0 && st.f > 0) a[1] = FRET_TOP + r;
          const k = st.amp * (0.45 + 2.0 * env);
          drawItem(unitBox, strSeg(a, b, r, r * 2 + 0.0026 * vib * env + 0.0008 * st.amp * env), mat, [c[0] * k, c[1] * k, c[2] * k]);
        }
      }
      for (const it of items) drawItem(it.g, it.m, it.mat);

      // ---- 빛 번짐 · 톤 매핑 ----
      if (fb) {
        if (fb.ms) {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.scene);
          gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        }
        gl.disable(gl.DEPTH_TEST);
        const Lv = fb.levels;
        postPass(bright, Lv[0].a, Lv[0].w, Lv[0].h, u => { bindTex(0, fb.sceneTex, u("uSrc")); gl.uniform2f(u("uTexel"), 1 / width, 1 / height); gl.uniform1f(u("uThr"), fb.hdr ? 0.9 : 0.6); });
        for (let i = 0; i < Lv.length; i++) {
          if (i > 0) postPass(down, Lv[i].a, Lv[i].w, Lv[i].h, u => { bindTex(0, Lv[i - 1].ta, u("uSrc")); gl.uniform2f(u("uTexel"), 1 / Lv[i - 1].w, 1 / Lv[i - 1].h); });
          postPass(blur, Lv[i].b, Lv[i].w, Lv[i].h, u => { bindTex(0, Lv[i].ta, u("uSrc")); gl.uniform2f(u("uDir"), 1 / Lv[i].w, 0); });
          postPass(blur, Lv[i].a, Lv[i].w, Lv[i].h, u => { bindTex(0, Lv[i].tb, u("uSrc")); gl.uniform2f(u("uDir"), 0, 1 / Lv[i].h); });
        }
        postPass(comp, null, width, height, u => {
          bindTex(0, fb.sceneTex, u("uScene")); bindTex(1, Lv[0].ta, u("uB1")); bindTex(2, Lv[1].ta, u("uB2")); bindTex(3, Lv[2].ta, u("uB3"));
          gl.uniform2f(u("uRes"), width, height); gl.uniform1f(u("uTime"), now); gl.uniform1f(u("uBloom"), 0.6);
        });
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    }

    const api = { setNotes, layout, render, get stats() { return plan.stats; }, get plan() { return plan; }, pickAt, toB, toW };
    if (typeof window !== "undefined") window.__guitaristLast = api;
    return api;
  }

  window.MobiTheaterGuitarist = Object.freeze({ create, _buildPlan: buildPlan, _fretX: fretX, OPEN });
})();
