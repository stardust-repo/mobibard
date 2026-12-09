// 모비시어터 스트릿 오르간: 밤거리 가로등 아래, 손잡이를 돌리는 북 오르간이 곡을 연주한다.
// - 곡의 음을 27개 음(파이프)으로 접어 넣고, 구멍 뚫린 마분지 북(접이식 악보)에 구멍으로 새긴다.
// - 북은 오른쪽 더미에서 나와 오르간 위의 읽개(키 프레임)를 지나 왼쪽 더미로 접혀 쌓인다.
//   구멍이 읽개 밑을 지나는 동안 그 음의 파이프가 울리며 빛난다. 북 가장자리의 두 줄은 북·심벌.
// - 손잡이는 북이 움직이는 만큼 돌아간다(곡 시간 기준이라 멈추거나 되감아도 맞는다).
// 렌더러(renderer.js)가 같은 WebGL2 컨텍스트를 넘겨 만들고, "organ" 방식일 때 이쪽으로 그린다.
// 좌표: 미터 단위. x = 오르간 가로(오른쪽 +), y = 위(땅 0), z = 보는 쪽(+). 오르간 몸통 가운데가 x = z = 0.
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

  // ---- 오르간 치수 ----
  const CW = 0.60, CH = 0.40, CD = 0.36;          // 몸통 가로·높이·깊이
  const CY0 = 0.30, CY1 = CY0 + CH;                // 몸통 바닥·윗면 높이
  const TOP = CY1 + 0.006;                         // 북이 지나가는 높이
  const NOTE_TRACKS = 27;                          // 음 파이프 수(27음 북 오르간)
  const DRUM_TRACK = NOTE_TRACKS, CYM_TRACK = NOTE_TRACKS + 1, TRACKS = NOTE_TRACKS + 2;
  const BOOK_W = 0.17, LANE = 0.155 / TRACKS, HOLE_W = LANE * 0.74;
  const BOOK_V = 0.075;                            // 북이 나가는 빠르기(m/s)
  const RUN = CW / 2;                              // 읽개에서 북이 평평하게 보이는 거리(양쪽)
  const PAGE = 0.12, PAGE_T = 0.0011;              // 북 한 장 길이 · 두께
  const STACK_X = CW / 2 + 0.065 + PAGE / 2;        // 양옆 받침대(오른쪽은 수납함 윗면) 위 더미의 가운데
  const TRAY_Y = CY1 - 0.10;                       // 오른쪽(들어갈 북) 수납함 윗면
  const TRAY_L = CY0 + CH * 0.5;                   // 왼쪽(다 읽은 북) 받침대: 몸통 높이의 절반(많이 쌓여도 넘치지 않게)
  const trayY = s => (s > 0 ? TRAY_Y : TRAY_L);
  const BOX_W = 0.24;                              // 오른쪽 악보 수납함 폭
  const PERC = new Set([12, 13]);                  // 타악기 프리셋(12 = 북, 13 = 심벌류)
  const laneZ = k => -0.0775 + LANE * (k + 0.5);   // 0 = 가장 낮은 음(안쪽) … 26 = 가장 높은 음, 27 북, 28 심벌
  // 음높이별 빛(1인칭 피아니스트와 같은 짙은 보석색)
  const PC_GLOW = [[1.00, 0.36, 0.02], [0.92, 0.05, 0.08], [0.80, 0.02, 0.30], [0.56, 0.03, 0.66], [0.34, 0.06, 0.88], [0.08, 0.16, 0.95],
    [0.02, 0.42, 0.86], [0.02, 0.62, 0.52], [0.10, 0.70, 0.12], [0.50, 0.70, 0.02], [0.92, 0.62, 0.02], [1.00, 0.48, 0.02]];

  // ---- 곡 → 북 구멍 ----
  // 27개 음을 곡에서 가장 많이 쓰는 연속 27반음 창으로 잡고, 창 밖 음은 옥타브로 접어 넣는다.
  function buildBook(rawNotes) {
    const pitched = [], drums = [], cyms = [];
    for (const n of rawNotes) {
      if (!Number.isFinite(n.start) || !Number.isFinite(n.midi)) continue;
      const end = Math.max(n.start + 0.05, Number.isFinite(n.end) ? n.end : n.start + 0.2);
      if (PERC.has(n.preset | 0)) ((n.preset | 0) === 13 ? cyms : drums).push({ start: n.start, end: n.start + 0.09 });
      else pitched.push({ midi: Math.round(n.midi), start: n.start, end });
    }
    let base = 60;
    if (pitched.length) {
      const hist = new Float64Array(128);
      for (const n of pitched) hist[clamp(n.midi, 0, 127)] += Math.min(2, n.end - n.start) + 0.3;
      let best = -1;
      for (let b = 24; b <= 127 - NOTE_TRACKS; b++) {
        let s = 0; for (let k = 0; k < NOTE_TRACKS; k++) s += hist[b + k];
        if (s > best) { best = s; base = b; }
      }
    }
    const lanes = Array.from({ length: TRACKS }, () => []);
    for (const n of pitched) {
      let m = n.midi; while (m < base) m += 12; while (m >= base + NOTE_TRACKS) m -= 12;
      lanes[m - base].push({ start: n.start, end: n.end });
    }
    lanes[DRUM_TRACK].push(...drums); lanes[CYM_TRACK].push(...cyms);
    // 같은 줄에서 겹치는 구멍은 하나로 잇고, 붙어 있는 구멍 사이에는 북이 찢어지지 않게 아주 짧은 다리를 남긴다
    for (const L of lanes) {
      L.sort((a, b) => a.start - b.start);
      const out = [];
      for (const h of L) {
        const p = out[out.length - 1];
        if (p && h.start <= p.end) { p.end = Math.max(p.end, h.end); continue; }
        out.push({ start: h.start, end: h.end });
      }
      for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.min(out[i].end, out[i + 1].start - 0.035);
      L.length = 0; for (const h of out) if (h.end > h.start + 0.01) L.push(h);
    }
    let first = Infinity, last = 0;
    for (const L of lanes) for (const h of L) { if (h.start < first) first = h.start; if (h.end > last) last = h.end; }
    if (!Number.isFinite(first)) { first = 0; last = 0; }
    return { base, lanes, first, last, starts: lanes.map(L => Float64Array.from(L.map(h => h.start))) };
  }
  function lowerBound(arr, v) { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m] < v) a = m + 1; else b = m; } return a; }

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
  uniform float uBookOff; uniform sampler2D uTex;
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
    vec3 alb = uAlbedo, emit = uEmit; float spec = uSpec, gloss = uGloss, metal = 0.0, alpha = 1.0, wrap = 0.0;
    if (uMode == 8) wrap = 0.6;
    if (uMode == 1) {   // 나뭇결
      vec3 q = vL * vec3(1.0, 1.0, 1.0);
      float g = noise(vec2(q.x * 6.0 + q.z * 3.0, q.y * 90.0 + noise(q.xz * 20.0) * 3.0));
      alb *= 0.78 + 0.34 * g;
    }
    if (uMode == 2) { metal = 1.0; alb *= 0.9 + 0.12 * noise(vW.xy * vec2(40.0, 400.0)); }
    if (uMode == 3) {   // 마분지 북: 접힌 자리마다 얇은 주름
      float fx = fract((vW.x + uBookOff) / ${PAGE.toFixed(4)});
      float crease = smoothstep(0.012, 0.0, min(fx, 1.0 - fx));
      alb *= (0.92 + 0.10 * noise(vW.xz * vec2(60.0, 300.0))) * (1.0 - crease * 0.45);
    }
    if (uMode == 4) {   // 접혀 쌓인 북 더미: 옆면에 장마다 줄
      float ln = fract(vW.y / ${PAGE_T.toFixed(5)});
      alb *= abs(N.y) > 0.5 ? 1.0 : (0.80 + 0.25 * smoothstep(0.0, 0.35, ln) * smoothstep(1.0, 0.65, ln));
    }
    if (uMode == 5) { alb *= 1.0; emit = uEmit * vTint; }   // 북 구멍(읽개 밑에서 빛난다)
    if (uMode == 6) {   // 돌바닥
      vec2 p = vW.xz * vec2(9.0, 12.0); p.x += floor(p.y) * 0.5;
      vec2 c = floor(p), f = fract(p);
      float edge = min(min(f.x, 1.0 - f.x) * 1.4, min(f.y, 1.0 - f.y));
      float h = hash(c);
      alb *= (0.55 + 0.6 * h) * smoothstep(0.0, 0.10, edge) * (0.85 + 0.3 * noise(vW.xz * 40.0));
      spec *= smoothstep(0.0, 0.12, edge);
    }
    if (uMode == 7) {   // 벽돌 벽
      vec2 p = vec2(vW.x * 5.0, vW.y * 12.0); p.x += floor(p.y) * 0.5;
      vec2 c = floor(p), f = fract(p);
      float edge = min(min(f.x, 1.0 - f.x) * 2.4, min(f.y, 1.0 - f.y));
      alb *= mix(0.35, 0.75 + 0.5 * hash(c), smoothstep(0.02, 0.10, edge)) * (0.85 + 0.3 * noise(vW.xy * 30.0));
    }
    if (uMode == 9) { vec4 t = texture(uTex, vL.xy + 0.5); alpha = t.a; if (alpha < 0.02) discard; metal = 1.0; }
    if (uMode == 10) { vec3 tc = texture(uTex, vL.xy + 0.5).rgb; alb = pow(tc, vec3(2.2)) * 0.9 * (0.93 + 0.07 * noise(vW.xy * 60.0)); }
    vec3 diff = vec3(0.0), spc = vec3(0.0);
    diff += uDirC * max(0.0, dot(N, normalize(uDirL)));
    vec3 L = uLampP - vW; float dl = length(L); L /= dl;
    addLight(L, uLampC / (1.0 + dl * dl * 0.55), N, V, gloss, diff, spc, wrap);
    vec3 K = uKeyP - vW; float dk = length(K); K /= dk;
    addLight(K, uKeyC / (1.0 + dk * dk * 0.8), N, V, gloss, diff, spc, wrap);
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
    vec3 env = mix(vec3(0.004, 0.004, 0.006), vec3(0.03, 0.028, 0.03), smoothstep(-0.2, 0.9, R.y));
    col += env * (0.05 + 0.95 * fr) * spec * specTint;
    if (uMode == 9) emit += alb * 0.03;
    if (uMode == 8) { float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5); col += alb * (0.045 + rim * 0.10) + vec3(0.05, 0.035, 0.02) * rim; }
    float fd = length(vW.xz - vec2(0.0, 0.0));
    col *= exp(-max(0.0, fd - 3.2) * 0.6);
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
    wood: { mode: 1, albedo: [0.30, 0.13, 0.05], spec: 0.35, gloss: 40 },
    woodDark: { mode: 1, albedo: [0.10, 0.040, 0.018], spec: 0.40, gloss: 50 },
    paint: { mode: 0, albedo: [0.30, 0.03, 0.035], spec: 0.45, gloss: 60 },
    cream: { mode: 0, albedo: [0.62, 0.52, 0.36], spec: 0.30, gloss: 40 },
    gold: { mode: 2, albedo: [0.86, 0.62, 0.27], spec: 1.0, gloss: 60 },
    pipe: { mode: 2, albedo: [0.78, 0.74, 0.66], spec: 1.0, gloss: 90 },
    iron: { mode: 2, albedo: [0.10, 0.10, 0.11], spec: 0.6, gloss: 30 },
    mouth: { mode: 0, albedo: [0.006, 0.005, 0.004], spec: 0.1, gloss: 10 },
    book: { mode: 3, albedo: [0.62, 0.50, 0.32], spec: 0.05, gloss: 8 },
    stack: { mode: 4, albedo: [0.58, 0.47, 0.30], spec: 0.05, gloss: 8 },
    hole: { mode: 5, albedo: [0.010, 0.008, 0.006], spec: 0.0, gloss: 4 },
    drumHead: { mode: 0, albedo: [0.70, 0.64, 0.52], spec: 0.15, gloss: 20 },
    floor: { mode: 6, albedo: [0.10, 0.09, 0.085], spec: 0.5, gloss: 40 },
    wall: { mode: 7, albedo: [0.16, 0.06, 0.035], spec: 0.05, gloss: 8 },
    glass: { mode: 0, albedo: [0.05, 0.04, 0.03], spec: 0.8, gloss: 120 },
    decal: { mode: 9, albedo: [0.92, 0.70, 0.32], spec: 1.0, gloss: 60 },
    poster: { mode: 10, albedo: [1, 1, 1], spec: 0.08, gloss: 12 },
    posterPaper: { mode: 0, albedo: [0.72, 0.70, 0.64], spec: 0.05, gloss: 8 },
    tape: { mode: 0, albedo: [0.62, 0.58, 0.44], spec: 0.2, gloss: 20 },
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
    const triVao = gl.createVertexArray(); gl.bindVertexArray(triVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // ---- 움직이지 않는 것들 ----
    const statics = [];
    const groups = {};
    const push = (mat, data, m) => { const d = m ? xform(data, m) : data; (groups[mat] || (groups[mat] = [])).push(...d); };
    const FZ = CD / 2;
    // 몸통: 짙은 나무 틀 + 붉은 칠 판, 금빛 띠
    push("woodDark", box(CW, 0.035, CD + 0.02), T(0, CY0 + 0.0175, 0));              // 바닥 받침
    push("woodDark", box(CW + 0.03, 0.025, CD + 0.03), T(0, CY1 - 0.0125, 0));        // 윗판
    for (const s of [-1, 1]) push("wood", box(0.018, CH - 0.05, CD), T(s * (CW / 2 - 0.009), CY0 + CH / 2, 0));   // 옆판
    push("wood", box(CW - 0.04, CH - 0.05, 0.012), T(0, CY0 + CH / 2, -FZ + 0.006));  // 뒤판
    // 앞면: 아치 창(파이프가 보이는 곳) 둘레의 판
    const WIN_Y0 = CY0 + 0.07, WIN_Y1 = CY1 - 0.07, WIN_X = CW / 2 - 0.05;
    push("paint", box(CW - 0.02, WIN_Y0 - CY0 - 0.035, 0.016), T(0, (CY0 + 0.035 + WIN_Y0) / 2, FZ));
    push("paint", box(CW - 0.02, CY1 - 0.025 - WIN_Y1, 0.016), T(0, (WIN_Y1 + CY1 - 0.025) / 2, FZ));
    for (const s of [-1, 1]) push("paint", box(CW / 2 - WIN_X - 0.004, WIN_Y1 - WIN_Y0, 0.016), T(s * (WIN_X + (CW / 2 - WIN_X - 0.004) / 2), (WIN_Y0 + WIN_Y1) / 2, FZ));   // 옆판 바깥면과 겹치지 않게 조금 안쪽까지
    // 창 둘레 금빛 몰딩과 기둥
    push("gold", box(2 * WIN_X + 0.012, 0.010, 0.012), T(0, WIN_Y0, FZ + 0.008));
    push("gold", box(2 * WIN_X + 0.012, 0.010, 0.012), T(0, WIN_Y1, FZ + 0.008));
    for (const s of [-1, 1]) {
      push("gold", box(0.010, WIN_Y1 - WIN_Y0 - 0.012, 0.012), T(s * WIN_X, (WIN_Y0 + WIN_Y1) / 2, FZ + 0.0105));   // 가로 몰딩과 앞면이 겹치지 않게 살짝 앞으로
      push("cream", lathe([[0, 0.012], [0.02, 0.009], [0.04, 0.007], [WIN_Y1 - WIN_Y0 - 0.04, 0.007], [WIN_Y1 - WIN_Y0 - 0.02, 0.010], [WIN_Y1 - WIN_Y0, 0.012]], 14), T(s * (WIN_X + 0.03), WIN_Y0, FZ + 0.012));
    }
    push("gold", box(CW + 0.035, 0.008, 0.01), T(0, CY1 - 0.026, FZ + 0.012));
    push("gold", box(CW - 0.01, 0.006, 0.01), T(0, CY0 + 0.038, FZ + 0.01));
    // 창 안쪽 어두운 뒤판(파이프가 돋보이게)
    push("woodDark", box(2 * WIN_X, WIN_Y1 - WIN_Y0, 0.006), T(0, (WIN_Y0 + WIN_Y1) / 2, FZ - 0.07));
    // 윗판 앞 가운데의 명패(짙은 나무판 + 금빛 테두리, 금박 "MobiBard" 글자는 아래 decal)
    push("woodDark", box(0.24, 0.036, 0.012), chain(T(0, CY1 + 0.018, FZ - 0.006), RX(-0.12)));
    push("gold", box(0.248, 0.004, 0.014), chain(T(0, CY1 + 0.038, FZ - 0.006), RX(-0.12)));
    push("gold", box(0.248, 0.004, 0.014), chain(T(0, CY1 + 0.002, FZ - 0.006), RX(-0.12)));
    for (const sx of [-1, 1]) push("gold", box(0.004, 0.036, 0.014), chain(T(sx * 0.122, CY1 + 0.018, FZ - 0.006), RX(-0.12)));
    // 읽개(북 위를 누르는 놋쇠 막대와 롤러)
    push("gold", box(0.032, 0.018, BOOK_W + 0.04), T(0, TOP + 0.012, 0));
    for (const s of [-1, 1]) push("woodDark", box(0.05, 0.05, 0.02), T(0, TOP + 0.02, s * (BOOK_W / 2 + 0.03)));
    push("iron", xform(cylX(0.009, BOOK_W + 0.05, 16), RY(Math.PI / 2)), T(0.03, TOP + 0.010, 0));
    // 왼쪽: 다 읽은 북이 쌓이는 작은 받침대
    push("woodDark", box(PAGE + 0.03, 0.012, BOOK_W + 0.03), T(-STACK_X, TRAY_L - 0.006, 0));
    for (const z of [-1, 1]) {   // 몸통 옆에 붙인 쇠 받침(가로 + 비스듬한 버팀대)
      push("iron", box(PAGE + 0.02, 0.008, 0.008), T(-STACK_X + 0.005, TRAY_L - 0.016, z * BOOK_W / 2));
      const a = [-CW / 2 - 0.002, TRAY_L + 0.10, z * BOOK_W / 2], b = [-STACK_X - PAGE / 2, TRAY_L - 0.016, z * BOOK_W / 2], dl = sub(b, a);
      push("iron", xform(lathe([[0, 0.004], [Math.hypot(...dl), 0.004]], 8), basisY(a, dl)));
    }
    // 오른쪽: 악보 북을 넣어 두는 큰 수납함(앞이 트여 안에 접힌 북 묶음이 보인다). 윗면에 들어갈 북 더미가 놓인다.
    {
      const x0 = CW / 2, x1 = CW / 2 + BOX_W, xm = (x0 + x1) / 2, y0 = CY0 - 0.02, y1 = TRAY_Y, ym = (y0 + y1) / 2, d = CD;
      push("woodDark", box(BOX_W, 0.018, d + 0.02), T(xm, y1 - 0.009, 0));              // 윗판
      push("woodDark", box(BOX_W, 0.018, d), T(xm, y0 + 0.009, 0));                    // 바닥
      // 앞뒤(바퀴 쪽)는 막고, 손잡이 쪽(바깥)으로 트여 있어 북을 꺼내기 쉽다
      // 앞뒤 판은 윗판·바닥판 사이에만 둔다(윗면·바닥면이 겹쳐 깜빡이지 않게)
      push("wood", box(BOX_W - 0.002, y1 - y0 - 0.038, 0.014), T(xm, ym, -d / 2 + 0.007));   // 뒤판
      push("wood", box(BOX_W - 0.002, y1 - y0 - 0.038, 0.014), T(xm, ym, d / 2 - 0.007));    // 앞판
      push("woodDark", box(BOX_W - 0.02, 0.012, d - 0.02), T(xm, ym, 0));               // 가운데 칸막이
      // 금빛 띠: 다른 판과 같은 면에 놓이지 않게 판 두께 가운데·조금 앞에 둔다
      push("gold", box(BOX_W - 0.006, 0.008, 0.01), T(xm, y1 - 0.009, d / 2 + 0.013));
      push("gold", box(0.008, y1 - y0 - 0.04, 0.01), T(x1 - 0.007, ym, d / 2 + 0.003));
      push("gold", box(0.008, y1 - y0 - 0.04, 0.01), T(x0 + 0.007, ym, d / 2 + 0.003));
      push("gold", box(BOX_W - 0.006, 0.008, 0.01), T(xm, y0 + 0.009, d / 2 + 0.003));
      // 안에 들어 있는 북 묶음(칸마다 두 묶음, 접힌 면이 바깥을 본다)
      for (const [sy, hs] of [[y0 + 0.018, [0.05, 0.068]], [ym + 0.006, [0.042, 0.06]]])
        hs.forEach((bh, i) => push("stack", box(PAGE, bh, BOOK_W - 0.01), T(x1 - PAGE / 2 - 0.02 - i * 0.01, sy + bh / 2, (i ? -1 : 1) * 0.085)));
      // 미는 손잡이: 수납함 바깥쪽에서 비스듬히 올라온 두 쇠막대 끝에 가로 나무 손잡이
      for (const z of [-1, 1]) {
        const a = [x1 - 0.01, y1 - 0.05, z * (d / 2 - 0.02)], b = [x1 + 0.063, 0.717, z * (d / 2 - 0.02)];
        const dl = sub(b, a), L = Math.hypot(...dl);
        push("iron", xform(lathe([[0, 0.011], [L, 0.011]], 10), basisY(a, dl)));
      }
      push("woodDark", xform(cylX(0.019, d + 0.02, 18), RY(Math.PI / 2)), T(x1 + 0.063, 0.717, 0));
    }
    // 수레: 미는 쪽(오른쪽)에 큰 바퀴 둘, 반대쪽에 작은 바퀴 둘(긴 쪽으로 밀고 다닌다)
    const wheel = (r, w, spokes) => {
      const out = [];
      const addw = (data, m) => { const x = xform(data, m); for (let i = 0; i < x.length; i++) out.push(x[i]); };
      addw(xform(lathe([[-w / 2, r * 0.82], [-w / 2, r], [w / 2, r], [w / 2, r * 0.82]], 32), RX(Math.PI / 2)), I4());
      addw(xform(cylX(r * 0.16, w * 1.4, 16), RY(Math.PI / 2)), I4());
      for (let k = 0; k < spokes; k++) addw(box(r * 0.08, r * 1.62, w * (0.40 + 0.06 * k)), RZ(k * Math.PI / spokes));   // 살마다 두께를 달리해 가운데서 면이 겹쳐 깜빡이지 않게
      return out;
    };
    const BIG_R = 0.20, SMALL_R = 0.075;
    const bigX = CW / 2 + BOX_W * 0.45, smallX = -CW / 2 + 0.08;
    for (const z of [-1, 1]) {
      push("paint", wheel(BIG_R, 0.035, 6), T(bigX, BIG_R, z * (CD / 2 + 0.035)));
      push("iron", xform(cylX(0.016, 0.03, 12), RY(Math.PI / 2)), T(bigX, BIG_R, z * (CD / 2 + 0.06)));
      push("paint", wheel(SMALL_R, 0.03, 4), T(smallX, SMALL_R, z * (CD / 2 - 0.05)));
      push("iron", box(0.012, CY0 - SMALL_R + 0.01, 0.012), T(smallX, (CY0 + SMALL_R) / 2, z * (CD / 2 - 0.05) + z * 0.02));
    }
    push("iron", xform(cylX(0.012, CD + 0.10, 12), RY(Math.PI / 2)), T(bigX, BIG_R, 0));
    push("iron", xform(cylX(0.008, CD - 0.06, 10), RY(Math.PI / 2)), T(smallX, SMALL_R, 0));
    push("woodDark", box(CW + BOX_W - 0.04, 0.05, CD - 0.04), T(BOX_W / 2, CY0 - 0.045, 0));
    push("woodDark", box(0.05, BIG_R - 0.02, 0.05), T(bigX, CY0 - 0.07 - (BIG_R - 0.02) / 2 + 0.03, 0));
    // 바닥 · 뒤 벽 · 가로등
    push("floor", [-6, 0, -6, 0, 1, 0, 6, 0, -6, 0, 1, 0, 6, 0, 6, 0, 1, 0, -6, 0, -6, 0, 1, 0, 6, 0, 6, 0, 1, 0, -6, 0, 6, 0, 1, 0]);
    push("wall", [-6, 0, -1.6, 0, 0, 1, 6, 0, -1.6, 0, 0, 1, 6, 4, -1.6, 0, 0, 1, -6, 0, -1.6, 0, 0, 1, 6, 4, -1.6, 0, 0, 1, -6, 4, -1.6, 0, 0, 1]);
    const LAMP = [1.30, 2.05, -1.15];
    push("iron", lathe([[0, 0.05], [0.12, 0.035], [0.14, 0.022], [1.95, 0.018], [2.0, 0.03]], 14), T(LAMP[0], 0, LAMP[2]));
    push("iron", lathe([[0, 0.05], [0.02, 0.07], [0.20, 0.06], [0.24, 0.0001]], 6), T(LAMP[0], 2.0, LAMP[2]));
    // 창문 몇 개(먼 불빛)
    for (const [mat, data] of Object.entries(groups)) statics.push({ g: upload(data), mat: MAT[mat] });
    const lampGlass = upload(lathe([[0, 0.045], [0.18, 0.06]], 6));
    const windowGeo = upload(quadXY());
    // 벽에 붙은 모비바드 포스터(흰 종이 테두리 + 그림)
    const POSTER = { x: -1.40, y: 0.80, w: 0.44, tilt: 0.03 };

    // ---- 파이프(가운데가 가장 크고 양옆으로 작아진다) ----
    const pipeX = [], pipeH = [], pipeR = [];
    const order = [];   // 큰 파이프부터 가운데 → 오른쪽 → 왼쪽 번갈아
    for (let k = 0; k < NOTE_TRACKS; k++) order.push(k);
    const spacing = (2 * WIN_X - 0.03) / NOTE_TRACKS;
    order.forEach((k, i) => {
      const slot = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      pipeX[k] = slot * spacing;
      pipeH[k] = 0.075 + 0.20 * Math.pow(2, -k / 15);
      pipeR[k] = Math.min(spacing * 0.42, 0.0055 + 0.0045 * Math.pow(2, -k / 18));
    });
    const PIPE_Y0 = WIN_Y0 + 0.012, PIPE_Z = FZ - 0.035;
    const pipeGeo = [], mouthGeo = [];
    for (let k = 0; k < NOTE_TRACKS; k++) {
      const r = pipeR[k], h = pipeH[k], foot = 0.03 + 0.25 * h * 0.3;
      pipeGeo[k] = upload(lathe([[0, 0.0015], [foot * 0.9, r * 0.95], [foot, r], [h, r], [h + 0.002, r * 0.9], [h + 0.002, 0.0001]], 16));
      const mw = r * 1.1, mh = r * 0.9;
      mouthGeo[k] = upload(xform(quadXY(), chain(T(0, foot + mh * 0.6, r + 0.0006), S(mw, mh, 1))));
    }
    const pipeMat = [];
    for (let k = 0; k < NOTE_TRACKS; k++) { pipeMat[k] = T(pipeX[k], PIPE_Y0, PIPE_Z); }
    // 받침 나무(파이프 발이 꽂히는 판)
    {
      const d = upload(box(2 * WIN_X - 0.01, 0.014, 0.06));
      statics.push({ g: d, mat: MAT.woodDark, model: T(0, PIPE_Y0 - 0.007, PIPE_Z) });
    }

    // ---- 북 · 더미 · 손잡이 · 북 · 심벌 ----
    const unitBox = upload(roundedBox(1, 1, 1, 0.04, 1));
    const flatQuadUp = upload([-0.5, 0, -0.5, 0, 1, 0, 0.5, 0, -0.5, 0, 1, 0, 0.5, 0, 0.5, 0, 1, 0, -0.5, 0, -0.5, 0, 1, 0, 0.5, 0, 0.5, 0, 1, 0, -0.5, 0, 0.5, 0, 1, 0]);
    // 손잡이: 오르간 뒤판(연주자가 서는 쪽)에 달려 있다. 지역 좌표의 +x가 뒤판에서 바깥쪽.
    const CR = 0.08;
    const crankParts = [];
    {
      const d = [];
      const addc = (data, m) => { const x = xform(data, m); for (let i = 0; i < x.length; i++) d.push(x[i]); };
      addc(cylX(0.022, 0.03, 18), T(0.015, 0, 0));                         // 축 받이
      addc(box(0.012, CR + 0.01, 0.022), T(0.035, -CR / 2, 0));            // 팔
      addc(cylX(0.006, 0.02, 10), T(0.035, -CR, 0));
      crankParts.push({ g: upload(d), mat: MAT.iron });
      crankParts.push({ g: upload(cylX(0.012, 0.075, 16)), mat: MAT.woodDark, off: T(0.085, -CR, 0) });   // 나무 손잡이
    }
    const CRANK_P = [-0.19, CY1 - 0.04, -CD / 2 - 0.004];
    const crankBase = ang => chain(T(...CRANK_P), RY(Math.PI / 2), RX(ang));
    statics.push({ g: upload(box(0.07, 0.07, 0.012)), mat: MAT.woodDark, model: T(CRANK_P[0], CRANK_P[1], -CD / 2 - 0.004) });

    // ---- 연주자: 초록 모자에 깃털과 네잎클로버, 금발, 초록 망토의 꼬마 음유시인(모비바드 캐릭터) ----
    // 오르간 뒤에 관객(+z) 쪽을 보고 서서, 오른손으로 손잡이를 돌린다. 머리가 큰 2등신 비율.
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
    const CHAR_P = [-0.07, 0, -CD / 2 - 0.25];   // 발 사이 가운데
    const CHAR_S = 1.15;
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
    // 북·심벌: 오르간 윗면 앞쪽에 앉은 두 마네키네코 장난감(왼쪽은 심벌을 맞부딪치고, 오른쪽은 북을 친다)
    const DRUM_CAT = [CW / 2 - 0.12, TOP, FZ - 0.045], CYM_CAT = [-CW / 2 + 0.11, TOP, FZ - 0.045];
    const drumBody = upload(lathe([[0, 0.0001], [0, 0.026], [0.026, 0.026], [0.026, 0.0001]], 24));
    const drumHead = upload(lathe([[0.0265, 0.0001], [0.0265, 0.025]], 24));
    const earGeo = upload(lathe([[0, 0.012], [0.022, 0.0001]], 12));
    const cymGeo = upload(lathe([[-0.002, 0.0001], [-0.002, 0.004], [0.0, 0.020], [0.002, 0.004], [0.004, 0.0001]], 24));

    // 북 구멍: 매 프레임 다시 만드는 버퍼(위치 · 법선 · 빛 세기)
    const HOLE_MAX = 3000;
    const holeVao = gl.createVertexArray(); gl.bindVertexArray(holeVao);
    const holeData = new Float32Array(HOLE_MAX * 6 * 7);
    const holeBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, holeBuf); gl.bufferData(gl.ARRAY_BUFFER, holeData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
    gl.bindVertexArray(null);

    // 이름판 금박 글자
    const decalTex = gl.createTexture();
    {
      const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 192;
      const cx = cv.getContext("2d");
      cx.fillStyle = "#fff"; cx.textAlign = "center"; cx.textBaseline = "middle";
      cx.font = "italic 700 120px Georgia, 'Times New Roman', serif";
      cx.fillText("MobiBard", 512, 100);
      gl.bindTexture(gl.TEXTURE_2D, decalTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    // 오른쪽 벽의 공연 포스터 두 장(캔버스로 직접 그린다: 거리 공연 안내 · 모비시어터)
    const mkPoster = (draw) => {
      const cv = document.createElement("canvas"); cv.width = 512; cv.height = 720;
      const cx = cv.getContext("2d"); draw(cx, 512, 720);
      const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tx;
    };
    const clover = (cx, x, y, r, col) => { cx.fillStyle = col; for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; cx.beginPath(); cx.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, r, 0, Math.PI * 2); cx.fill(); } };
    const note = (cx, x, y, s, col) => { cx.fillStyle = col; cx.strokeStyle = col; cx.lineWidth = s * 0.18; cx.beginPath(); cx.ellipse(x, y, s * 0.55, s * 0.4, -0.4, 0, Math.PI * 2); cx.fill(); cx.beginPath(); cx.moveTo(x + s * 0.48, y - s * 0.1); cx.lineTo(x + s * 0.48, y - s * 1.9); cx.quadraticCurveTo(x + s * 1.2, y - s * 1.5, x + s * 1.0, y - s * 1.0); cx.stroke(); };
    const SIDE_POSTERS = [
      { x: 0.62, y: 0.95, w: 0.36, h: 0.50, tilt: -0.04, tex: mkPoster((cx, W, H) => {
        const g = cx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#1f6b3a"); g.addColorStop(1, "#0d3d22");
        cx.fillStyle = g; cx.fillRect(0, 0, W, H);
        cx.strokeStyle = "#e9c46a"; cx.lineWidth = 10; cx.strokeRect(22, 22, W - 44, H - 44);
        cx.fillStyle = "#f6edd0"; cx.beginPath(); cx.arc(W / 2, 300, 150, 0, Math.PI * 2); cx.fill();
        // 손잡이 오르간 실루엣
        cx.fillStyle = "#5a2a14"; cx.fillRect(W / 2 - 95, 250, 190, 120); cx.fillStyle = "#8a1d1d"; cx.fillRect(W / 2 - 80, 265, 160, 90);
        cx.fillStyle = "#e9c46a"; for (let i = 0; i < 9; i++) { const h = 70 - Math.abs(i - 4) * 9; cx.fillRect(W / 2 - 68 + i * 16, 345 - h, 9, h); }
        cx.strokeStyle = "#3a1a0c"; cx.lineWidth = 9; cx.beginPath(); cx.arc(W / 2 - 60, 395, 32, 0, Math.PI * 2); cx.stroke(); cx.beginPath(); cx.arc(W / 2 + 70, 395, 18, 0, Math.PI * 2); cx.stroke();
        note(cx, 150, 200, 34, "#e9c46a"); note(cx, 360, 180, 28, "#e9c46a");
        cx.fillStyle = "#f6edd0"; cx.textAlign = "center";
        cx.font = "bold 58px Georgia, serif"; cx.fillText("STREET", W / 2, 520); cx.fillText("ORGAN", W / 2, 580);
        cx.fillStyle = "#e9c46a"; cx.font = "italic 34px Georgia, serif"; cx.fillText("Night Concert", W / 2, 630);
        clover(cx, 70, 655, 13, "#6fbf5a"); clover(cx, W - 70, 655, 13, "#6fbf5a");
      }) },
      { x: 1.02, y: 0.98, w: 0.34, h: 0.48, tilt: 0.05, tex: mkPoster((cx, W, H) => {
        cx.fillStyle = "#2a1638"; cx.fillRect(0, 0, W, H);
        const g = cx.createRadialGradient(W / 2, 260, 20, W / 2, 260, 260); g.addColorStop(0, "#ffcf6e"); g.addColorStop(0.35, "#c2602b"); g.addColorStop(1, "rgba(42,22,56,0)");
        cx.fillStyle = g; cx.fillRect(0, 0, W, H);
        // 무대 커튼
        cx.fillStyle = "#7d1420"; cx.beginPath(); cx.moveTo(0, 0); cx.lineTo(150, 0); cx.quadraticCurveTo(110, 220, 40, 470); cx.lineTo(0, 470); cx.fill();
        cx.beginPath(); cx.moveTo(W, 0); cx.lineTo(W - 150, 0); cx.quadraticCurveTo(W - 110, 220, W - 40, 470); cx.lineTo(W, 470); cx.fill();
        // 건반
        for (let i = 0; i < 14; i++) { cx.fillStyle = "#f4efe4"; cx.fillRect(70 + i * 27, 400, 25, 70); }
        cx.fillStyle = "#14101a"; for (let i = 0; i < 13; i++) if ([0, 1, 3, 4, 5].includes(i % 7)) cx.fillRect(88 + i * 27, 400, 15, 42);
        note(cx, 200, 300, 30, "#fff3c4"); note(cx, 300, 250, 24, "#fff3c4");
        cx.fillStyle = "#ffe7a8"; cx.textAlign = "center"; cx.font = "bold 62px Georgia, serif"; cx.fillText("Mobi", W / 2, 555); cx.fillText("Theater", W / 2, 620);
        cx.fillStyle = "#f2b8c6"; cx.font = "italic 28px Georgia, serif"; cx.fillText("tonight · live", W / 2, 668);
      }) },
    ];
    const posterTex = gl.createTexture();
    let posterReady = false;
    {
      gl.bindTexture(gl.TEXTURE_2D, posterTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      const img = new Image();
      img.onload = () => {
        if (gl.isContextLost && gl.isContextLost()) return;
        gl.bindTexture(gl.TEXTURE_2D, posterTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        posterReady = true;
      };
      img.onerror = () => console.warn("organ poster image failed to load"); // 실패하면 흰색 그대로
      // 데이터 URL(organ-poster.js)을 쓰면 file://로 열거나 다른 곳에 올려도 그림이 막히지 않는다
      // 데이터 URL이 없으면 파일을 따로 찾지 않고 흰색 판으로 둔다
      if (typeof window !== "undefined" && window.MobiTheaterOrganPoster) img.src = window.MobiTheaterOrganPoster;
    }
    const quad = upload(quadXY());
    const decalModel = chain(T(0, CY1 + 0.018, FZ - 0.006), RX(-0.12), T(0, 0, 0.0065), S(0.20, 0.0375, 1));   // 윗판 명패 앞면

    // ---- 상태 ----
    let book = buildBook([]);
    let width = 1, height = 1, orbit = { yaw: 0, pitch: 0, zoom: 1 };
    let fb = null;
    const ZERO3 = [0, 0, 0];
    const cam = { x: 0, init: false };

    function setNotes(list) { book = buildBook(Array.isArray(list) ? list : []); cam.init = false; }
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

    // 한 줄(파이프)이 지금 얼마나 울리는지: 구멍이 읽개 밑에 있는 동안 1, 지나간 뒤 빠르게 잦아든다
    function laneLevel(k, t) {
      const L = book.lanes[k], st = book.starts[k];
      let i = lowerBound(st, t + 1e-6) - 1, lv = 0;
      for (let j = i; j >= 0 && j >= i - 2; j--) {
        const h = L[j];
        if (t < h.start) continue;
        if (t <= h.end) lv = Math.max(lv, Math.min(1, (t - h.start) / 0.02));
        else lv = Math.max(lv, Math.exp(-(t - h.end) / 0.10));
      }
      return lv;
    }
    function lastHit(k, t) {
      const st = book.starts[k], i = lowerBound(st, t + 1e-6) - 1;
      return i >= 0 ? t - st[i] : Infinity;
    }

    // ---- 마네키네코(흰 몸 · 주황 · 검은 얼룩 · 빨간 목걸이와 금방울, 눈을 감고 웃는 얼굴) ----
    function drawCat(P, now, o) {
      const sph = (m, mat, emit) => drawItem(uSphere, m, mat, emit);
      const bounce = o.hit * 0.004;
      const base = chain(T(P[0], P[1] + bounce, P[2]), RY(P[0] > 0 ? -0.35 : 0.35), RZ(Math.sin(now * 3.1 + P[0] * 9) * 0.04));
      const M = (x, y, z, sx, sy, sz) => chain(base, T(x, y, z), S(sx, sy, sz));
      sph(M(0, 0.030, 0, 0.034, 0.033, 0.030), MAT.catW);                                   // 몸
      sph(M(0, 0.012, 0.012, 0.026, 0.012, 0.022), MAT.catW);                               // 앞발 자리
      sph(M(-0.03, 0.012, -0.022, 0.012, 0.018, 0.010), MAT.catO);                          // 꼬리
      const head = chain(base, T(0, 0.084, 0.004), RZ(Math.sin(now * 2.2 + P[0] * 5) * 0.08));
      const H = (x, y, z, sx, sy, sz) => chain(head, T(x, y, z), S(sx, sy, sz));
      sph(H(0, 0, 0, 0.036, 0.031, 0.031), MAT.catW);
      sph(H(0.018, 0.016, -0.004, 0.020, 0.016, 0.026), MAT.catO);                          // 얼룩
      sph(H(-0.020, 0.020, -0.010, 0.012, 0.010, 0.018), MAT.catB);
      for (const s of [-1, 1]) {
        drawItem(earGeo, chain(head, T(s * 0.020, 0.022, -0.002), RZ(-s * 0.35), S(0.85, 1, 0.7)), s > 0 ? MAT.catO : MAT.catW);
        drawItem(earGeo, chain(head, T(s * 0.020, 0.023, 0.003), RZ(-s * 0.35), S(0.5, 0.75, 0.3)), MAT.catPink);
        // 감고 웃는 눈(^ ^)
        for (const k of [-1, 1]) sph(chain(head, T(s * 0.014 + k * 0.004, 0.004 + 0.0025, 0.0285), RZ(k * 0.6), S(0.005, 0.0016, 0.002)), MAT.lash);
        sph(H(s * 0.022, -0.008, 0.024, 0.007, 0.004, 0.003), MAT.catPink);                  // 볼
      }
      sph(H(0, -0.004, 0.031, 0.0035, 0.0025, 0.002), MAT.catPink);                          // 코
      sph(H(0, -0.012, 0.029, 0.006, 0.005 + o.hit * 0.002, 0.002), MAT.mouthR);             // 입
      // 빨간 목걸이와 금방울
      drawItem(uCyl, M(0, 0.056, 0.002, 0.026, 0.006, 0.024), MAT.catRed);
      sph(M(0, 0.052, 0.027, 0.006, 0.006, 0.006), MAT.gold, o.hit > 0.3 ? [0.3 * o.hit, 0.22 * o.hit, 0.06 * o.hit] : null);
      // 팔
      const sh = [[-0.026, 0.050, 0.008], [0.026, 0.050, 0.008]];
      if (o.drum) {
        drawItem(drumBody, chain(base, T(0, 0.0, 0.042)), MAT.catRed);
        drawItem(drumHead, chain(base, T(0, 0.0, 0.042)), MAT.drumHead, o.hit > 0 ? [0.2 * o.hit, 0.13 * o.hit, 0.05 * o.hit] : null);
        sh.forEach((S0, i) => {
          const down = (i === o.side ? o.hit : 0);
          const paw = [S0[0] * 0.8, 0.060 - down * 0.028, 0.030 + down * 0.006];
          drawItem(uCyl, chain(base, segM(S0, paw, 0.009)), MAT.catW);
          sph(chain(base, T(...paw), S(0.011, 0.010, 0.011)), MAT.catW);
          // 북채: 손에서 앞으로, 내려칠 때 북면에 닿는다
          const tip = [paw[0] * 0.55, paw[1] + 0.010 - down * 0.013, paw[2] + 0.020]; // 짧은 북채: 칠 때 북면(y≈0.027, 중심 z 0.042) 위에 닿는다
          drawItem(uCyl, chain(base, segM(paw, tip, 0.0022)), MAT.woodDark);
          sph(chain(base, T(...tip), S(0.004, 0.004, 0.004)), MAT.cream);
        });
      } else {
        const open = 1 - o.hit;
        sh.forEach((S0, i) => {
          const sx = i ? 1 : -1;
          const paw = [sx * (0.010 + 0.026 * open), 0.072, 0.034];
          drawItem(uCyl, chain(base, segM(S0, paw, 0.009)), MAT.catW);
          sph(chain(base, T(...paw), S(0.011, 0.010, 0.011)), MAT.catW);
          drawItem(cymGeo, chain(base, T(paw[0] - sx * 0.010, paw[1], paw[2]), RZ(sx * Math.PI / 2)), MAT.gold, o.hit > 0.2 ? [0.6 * o.hit, 0.45 * o.hit, 0.15 * o.hit] : null);
        });
      }
    }

    // ---- 연주자 그리기 ----
    function drawPlayer(t, now, ang, crankM) {
      const sph = (m, mat, emit) => drawItem(uSphere, m, mat, emit);
      // 손잡이를 돌리는 만큼 몸이 살짝 따라 흔들리고, 고개는 박자에 맞춰 까딱인다
      const sway = Math.sin(ang) * 0.012, bob = Math.abs(Math.sin(now * 2.6)) * 0.008;
      const root = chain(T(CHAR_P[0] + sway * 0.5, bob * 0.3, CHAR_P[2]), RY(0.12 + Math.sin(ang) * 0.04), RZ(-sway * 0.6), S(CHAR_S, CHAR_S, CHAR_S));
      const W = (x, y, z) => tp(root, x, y, z);
      // 다리 · 장화
      for (const s of [-1, 1]) {
        drawItem(uCyl, chain(root, T(s * 0.052, 0.07, 0), S(0.040, 0.30, 0.040)), MAT.glove);
        sph(chain(root, T(s * 0.052, 0.035, 0.018), S(0.048, 0.040, 0.068)), MAT.boot);
        drawItem(uCyl, chain(root, T(s * 0.052, 0.02, 0), S(0.046, 0.11, 0.046)), MAT.boot);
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
      const head = chain(root, T(...headC), RX(-0.08 + nod * 0.5), RZ(Math.sin(now * 1.3) * 0.05));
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
      // 팔: 오른팔(관객 쪽에서 보면 왼쪽)은 손잡이, 왼팔은 오르간 윗판 모서리에 얹는다
      const grip = tp(crankM, 0.095, -CR, 0);
      const arms = [
        { s: -1, hand: grip, pole: [-0.6, -1, -0.3] },
        { s: 1, hand: [0.12, CY1 + 0.03, -CD / 2 + 0.01], pole: [0.8, -0.6, -0.2] },
      ];
      for (const A of arms) {
        const Sh = W(A.s * 0.112, hip + 0.245, 0);
        const { E, H } = twoBone(Sh, A.hand, 0.15 * CHAR_S, 0.15 * CHAR_S, A.pole);
        const k = CHAR_S;
        sph(chain(T(...Sh), S(0.050 * k, 0.052 * k, 0.050 * k)), MAT.sleeve);   // 부푼 어깨 소매
        sph(chain(T(...Sh), T(0, 0.02 * k, 0), S(0.046 * k, 0.03 * k, 0.046 * k)), MAT.coatG);
        drawItem(uCyl, segM(Sh, E, 0.040 * k), MAT.sleeve);
        sph(chain(T(...E), S(0.038 * k, 0.038 * k, 0.038 * k)), MAT.sleeve);
        const cuffA = add(E, sc(sub(H, E), 0.72));
        // 소매는 장갑 안쪽까지만 들어가게 해서, 두 원통의 끝면이 같은 평면에서 겹쳐 깜빡이지(z파이팅) 않게 한다
        drawItem(uCyl, segM(E, add(cuffA, sc(sub(H, cuffA), 0.3)), 0.036 * k), MAT.sleeve);
        drawItem(uCyl, segM(cuffA, H, 0.040 * k), MAT.glove);
        sph(chain(T(...H), S(0.040 * k, 0.038 * k, 0.040 * k)), MAT.glove);   // 장갑 끝 마감(원통 끝면을 덮는다)
      }
    }

    // 가로등: 평소엔 잔잔히 일렁이다가, 가끔(몇 초에 한 번) 몇 번 깜빡인다
    const hash1 = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    function lampLevel(now) {
      let lv = 1 + Math.sin(now * 13.0) * 0.012 + Math.sin(now * 7.3) * 0.01;
      // 15초 구간마다 절반쯤의 확률로 한 번, 0.4~0.8초 동안 몇 번 어두워진다(완전히 꺼지지 않고 절반쯤 빛이 남는다)
      const SEG = 15, n = Math.floor(now / SEG);
      if (hash1(n) < 0.5) {
        const start = n * SEG + 2 + hash1(n + 0.5) * (SEG - 4), u = now - start, dur = 0.4 + hash1(n + 0.25) * 0.4;
        if (u >= 0 && u < dur) lv *= hash1(Math.floor(now * 12) + n * 3.1) < 0.4 ? 0.45 + 0.15 * hash1(Math.floor(now * 30)) : 1.0;
      }
      return lv;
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
    const glowRgb = k => PC_GLOW[(book.base + k) % 12];

    function render(time, playing, now, realDt, jumped) {
      if (!fb) setupFbo(width, height);
      const dbgT = typeof window !== "undefined" ? window.__organDebugTime : null;
      const t = typeof dbgT === "number" ? dbgT : time;
      const dt = Math.max(0, Math.min(0.1, realDt || 0.016));
      const off = t * BOOK_V;   // 북이 지금까지 나간 길이

      // ---- 카메라: 오른쪽 앞에서 비스듬히, 아주 느리게 흔들린다 ----
      const aspect = width / height;
      const drift = Math.sin(now * 0.11) * 0.05;
      const dc = typeof window !== "undefined" ? window.__organDebugCam : null;
      // 좌우 시점은 정면(yaw 0) 기준 좌우 대칭 ±1.4까지(기본 시점이 비스듬해도 양쪽으로 같은 각까지 돈다)
      const yaw = clamp((dc ? dc.yaw : 0.40) - (orbit.yaw || 0), -1.4, 1.4) + drift;
      const pitch = (dc ? dc.pitch : 0.42) + clamp(orbit.pitch || 0, -0.42, 0.94) * 0.7;
      const dist = (dc ? dc.dist : 1.65) * clamp(orbit.zoom || 1, 0.45, 2.2) * (aspect < 0.8 ? 1.15 : 1);
      const target = [0.10, CY0 + CH * 0.85, -0.08];
      const eye = [target[0] + Math.sin(yaw) * Math.cos(pitch) * dist, Math.max(0.15, target[1] + Math.sin(pitch) * dist), target[2] + Math.cos(yaw) * Math.cos(pitch) * dist];
      const vfov = 2 * Math.atan(Math.tan(24 * Math.PI / 180) / Math.min(1, aspect / 1.2));
      const vp = mul(perspective(clamp(vfov, 0.5, 1.6), aspect, 0.02, 40), lookAt(eye, target, [0, 1, 0]));

      // ---- 파이프가 울리는 정도 ----
      const lv = new Float32Array(TRACKS);
      for (let k = 0; k < TRACKS; k++) lv[k] = laneLevel(k, t);
      const lit = [];
      for (let k = 0; k < NOTE_TRACKS; k++) if (lv[k] > 0.02) lit.push(k);
      lit.sort((a, b) => lv[b] - lv[a]);
      const nLights = Math.min(NL, lit.length);
      lp.fill(0); lc.fill(0);
      for (let i = 0; i < nLights; i++) {
        const k = lit[i], c = glowRgb(k), I = lv[k] * 1.3;
        lp[i * 4] = pipeX[k]; lp[i * 4 + 1] = PIPE_Y0 + 0.05; lp[i * 4 + 2] = PIPE_Z + 0.04; lp[i * 4 + 3] = 0.16;
        lc[i * 3] = c[0] * I; lc[i * 3 + 1] = c[1] * I; lc[i * 3 + 2] = c[2] * I;
      }

      // ---- 북 구멍(읽개 기준 오른쪽이 앞으로 칠 음) ----
      let nv = 0;
      const putQuad = (x0, x1, z0, z1, y, tint) => {
        if (nv + 6 > HOLE_MAX * 6) return;
        const v = [[x0, z0], [x1, z0], [x1, z1], [x0, z0], [x1, z1], [x0, z1]];
        for (const [x, z] of v) { const o = nv * 7; holeData[o] = x; holeData[o + 1] = y; holeData[o + 2] = z; holeData[o + 3] = 0; holeData[o + 4] = 1; holeData[o + 5] = 0; holeData[o + 6] = tint; nv++; }
      };
      for (let k = 0; k < TRACKS; k++) {
        const L = book.lanes[k], st = book.starts[k], z = laneZ(k);
        let i = Math.max(0, lowerBound(st, t - RUN / BOOK_V - 3) );
        for (; i < L.length; i++) {
          const h = L[i];
          const x0 = (h.start - t) * BOOK_V, x1 = (h.end - t) * BOOK_V;
          if (x0 > RUN) break;
          if (x1 < -RUN) continue;
          const a = Math.max(-RUN, x0), b = Math.min(RUN, x1);
          const under = x0 <= 0.006 && x1 >= -0.006 ? 1 : 0;
          putQuad(a, b, z - HOLE_W / 2, z + HOLE_W / 2, TOP + 0.0009, under);
        }
      }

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
      // 가로등(따뜻한 나트륨빛) · 오르간을 비추는 은은한 앞빛 · 푸른 달빛
      const flick = lampLevel(now);
      gl.uniform3f(U("uLampP"), LAMP[0], LAMP[1] - 0.06, LAMP[2]); gl.uniform3f(U("uLampC"), 3.4 * flick, 1.65 * flick, 0.55 * flick);
      gl.uniform3f(U("uKeyP"), 1.1, 1.6, 1.4); gl.uniform3f(U("uKeyC"), 0.30, 0.22, 0.14);
      gl.uniform3fv(U("uDirL"), nrm([0.4, 0.8, 0.5])); gl.uniform3f(U("uDirC"), 0.018, 0.024, 0.045);
      gl.uniform3f(U("uAmbUp"), 0.016, 0.017, 0.024); gl.uniform3f(U("uAmbDn"), 0.006, 0.005, 0.005);
      gl.uniform1f(U("uBookOff"), off);
      for (const s of statics) drawItem(s.g, s.model || I4(), s.mat);
      // 가로등 유리와 먼 창문 불빛
      drawItem(lampGlass, T(LAMP[0], LAMP[1] - 0.20, LAMP[2]), MAT.glass, [5.5 * flick, 2.7 * flick, 0.9 * flick]);
      for (const P of SIDE_POSTERS) {
        const pm = chain(T(P.x, P.y, -1.596), RZ(P.tilt));
        drawItem(windowGeo, chain(pm, S(P.w + 0.04, P.h + 0.04, 1)), MAT.posterPaper);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, P.tex); gl.uniform1i(U("uTex"), 0);
        drawItem(windowGeo, chain(pm, T(0, 0, 0.001), S(P.w, P.h, 1)), MAT.poster);
        for (const [cx, cy] of [[-1, 1], [1, 1]]) drawItem(windowGeo, chain(pm, T(cx * (P.w / 2 + 0.005), cy * (P.h / 2 + 0.008), 0.002), RZ(cx * cy * 0.6), S(0.055, 0.016, 1)), MAT.tape);
      }
      {
        const pm = chain(T(POSTER.x, POSTER.y, -1.596), RZ(POSTER.tilt));
        drawItem(windowGeo, chain(pm, S(POSTER.w + 0.05, POSTER.w + 0.05, 1)), MAT.posterPaper);
        if (posterReady) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, posterTex); gl.uniform1i(U("uTex"), 0); drawItem(windowGeo, chain(pm, T(0, 0, 0.001), S(POSTER.w, POSTER.w, 1)), MAT.poster); }
        for (const [cx, cy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) drawItem(windowGeo, chain(pm, T(cx * (POSTER.w / 2 + 0.01), cy * (POSTER.w / 2 + 0.01), 0.002), RZ(cx * cy * 0.6), S(0.06, 0.018, 1)), MAT.tape);
      }
      // 파이프
      for (let k = 0; k < NOTE_TRACKS; k++) {
        const c = glowRgb(k), l = lv[k];
        const body = l > 0.01 ? [c[0] * l * 0.45, c[1] * l * 0.45, c[2] * l * 0.45] : null;
        const shake = l > 0.01 ? Math.sin(now * 90 + k) * 0.0004 * l : 0;
        const m = chain(pipeMat[k], T(shake, 0, 0));
        drawItem(pipeGeo[k], m, MAT.pipe, body);
        drawItem(mouthGeo[k], m, MAT.mouth, l > 0.01 ? [c[0] * l * 6.0, c[1] * l * 6.0, c[2] * l * 6.0] : null);
      }
      // 북: 오르간 위의 평평한 부분 + 양옆 더미로 이어지는 비탈 + 더미
      const total = Math.max(0, book.last - book.first) * BOOK_V + 2 * RUN;
      const playedLen = clamp((t - book.first) * BOOK_V + RUN, 0, total);
      const leftH = Math.max(PAGE_T, Math.ceil(playedLen / PAGE) * PAGE_T), rightH = Math.max(PAGE_T, Math.ceil((total - playedLen) / PAGE) * PAGE_T);
      const EDGE = RUN + 0.03;   // 윗판 가장자리(CW/2+0.015)를 넘어 바깥까지 평평하게 뻗어, 비탈이 윗판을 뚫고 나오지 않게 한다
      drawItem(flatQuadUp, chain(T(0, TOP, 0), S(2 * EDGE, 1, BOOK_W)), MAT.book);
      for (const [s, hgt] of [[1, rightH], [-1, leftH]]) {
        const yTop = trayY(s) + hgt;
        // 비탈: 윗판 바깥(EDGE)에서 더미의 안쪽(당겨지는 쪽) 윗모서리까지. 판이 더미 윗면 한가운데를 찌르지 않고 모서리에서 이어진다
        const xa = s * EDGE, xb = s * (STACK_X - PAGE / 2);
        const dx = xb - xa, dy = yTop + 0.001 - TOP, len = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
        drawItem(flatQuadUp, chain(T((xa + xb) / 2, (TOP + yTop) / 2, 0), RZ(ang), S(len, 1, BOOK_W)), MAT.book);
        drawItem(unitBox, chain(T(s * STACK_X, trayY(s) + hgt / 2, 0), S(PAGE, hgt, BOOK_W)), MAT.stack);
      }
      // 손잡이: 북이 나간 길이만큼 돈다(한 바퀴에 약 11 cm)
      {
        const ang = -off / 0.11 * Math.PI * 2;
        const base = crankBase(ang);
        for (const p of crankParts) drawItem(p.g, p.off ? chain(base, p.off) : base, p.mat);
        drawPlayer(t, now, ang, base);
      }
      // 마네키네코 장난감: 북 고양이는 두 팔을 번갈아 내려 북을 치고, 심벌 고양이는 두 손의 심벌을 맞부딪친다
      {
        const st = book.starts[DRUM_TRACK], di = lowerBound(st, t + 1e-6) - 1;
        const dg = di >= 0 ? t - st[di] : Infinity, hit = dg < 0.10 ? 1 - dg / 0.10 : 0;
        drawCat(DRUM_CAT, now, { drum: true, hit, side: di & 1 });
        const cg = lastHit(CYM_TRACK, t), clap = cg < 0.14 ? 1 - cg / 0.14 : 0;
        drawCat(CYM_CAT, now, { drum: false, hit: clap });
      }
      // 북 구멍(구멍 안은 어둡고, 읽개 밑을 지나는 구멍은 빛이 새어 나온다)
      if (nv) {
        gl.bindBuffer(gl.ARRAY_BUFFER, holeBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, holeData, 0, nv * 7);
        drawItem({ vao: holeVao, count: nv }, I4(), MAT.hole, [1.6, 0.95, 0.4]);
      }
      // 이름판 금박 글자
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

    return { setNotes, layout, render, get stats() { return { base: book.base, holes: book.lanes.reduce((a, L) => a + L.length, 0) }; } };
  }

  window.MobiTheaterOrgan = Object.freeze({ create, _buildBook: buildBook });
})();
