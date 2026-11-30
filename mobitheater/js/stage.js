// 모비시어터 오케스트라 스테이지: MobiBard 악기 15종을 기본 도형으로 만든 3D 모델로 무대에 세우고,
// 곡에서 그 악기의 노트가 울릴 때마다 연주 동작·조명·빛 고리·음표 입자로 보여 준다(노트 막대는 그리지 않는다).
// 렌더러(renderer.js)가 같은 WebGL 컨텍스트를 넘겨 만들고, "stage" 방식일 때 이쪽으로 그린다.
(() => {
  "use strict";

  // ---- 행렬 도우미(열 우선 4x4) ----
  const I4 = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  const T = (x, y, z) => { const m = I4(); m[12] = x; m[13] = y; m[14] = z; return m; };
  const S = (x, y, z) => { const m = I4(); m[0] = x; m[5] = y; m[10] = z; return m; };
  const RX = a => { const c = Math.cos(a), s = Math.sin(a), m = I4(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; };
  const RY = a => { const c = Math.cos(a), s = Math.sin(a), m = I4(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; };
  const RZ = a => { const c = Math.cos(a), s = Math.sin(a), m = I4(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; };
  const D = Math.PI / 180;
  // 법선 행렬(위 3x3의 역전치)
  function normalMat(m) {
    const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C || 1e-9;
    return new Float32Array([A / det, B / det, C / det, -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det, (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det]);
  }
  const hex = h => { const v = parseInt(h.slice(1), 16); return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };

  // ---- 기본 도형(모두 크기 1, 가운데 원점) ----
  function geoBox() {
    const f = [[[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]], [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
      [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]], [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
      [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]], [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]]];
    const out = [];
    for (const [n, v] of f) for (const k of [0, 1, 2, 0, 2, 3]) out.push(v[k][0] / 2, v[k][1] / 2, v[k][2] / 2, ...n);
    return out;
  }
  function geoCyl(seg = 24, top = 0.5, bottom = 0.5, caps = true) {
    const out = [];
    const slope = (bottom - top);
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const nl = Math.hypot(1, slope);
      const n0 = [c0 / nl, slope / nl, s0 / nl], n1 = [c1 / nl, slope / nl, s1 / nl];
      const p = (c, s, r, y) => [c * r, y, s * r];
      const A = p(c0, s0, bottom, -0.5), B = p(c1, s1, bottom, -0.5), C = p(c1, s1, top, 0.5), Dd = p(c0, s0, top, 0.5);
      out.push(...A, ...n0, ...C, ...n1, ...B, ...n1, ...A, ...n0, ...Dd, ...n0, ...C, ...n1);
      if (caps) {
        if (top > 0) out.push(0, 0.5, 0, 0, 1, 0, ...Dd, 0, 1, 0, ...C, 0, 1, 0);
        if (bottom > 0) out.push(0, -0.5, 0, 0, -1, 0, ...B, 0, -1, 0, ...A, 0, -1, 0);
      }
    }
    return out;
  }
  function geoSphere(lat = 14, lon = 22) {
    const out = [], P = (i, j) => { const th = i / lat * Math.PI, ph = j / lon * Math.PI * 2; return [Math.sin(th) * Math.cos(ph) / 2, Math.cos(th) / 2, Math.sin(th) * Math.sin(ph) / 2]; };
    for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) {
      const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
      for (const v of [a, c, b, a, d, c]) out.push(...v, v[0] * 2, v[1] * 2, v[2] * 2);
    }
    return out;
  }
  function geoPlane() { return [-0.5, 0, -0.5, 0, 1, 0, 0.5, 0, 0.5, 0, 1, 0, 0.5, 0, -0.5, 0, 1, 0, -0.5, 0, -0.5, 0, 1, 0, -0.5, 0, 0.5, 0, 1, 0, 0.5, 0, 0.5, 0, 1, 0]; }

  // ---- 셰이더 ----
  const MESH_VS = `#version 300 es
  in vec3 aPos; in vec3 aNormal;
  uniform mat4 uVP; uniform mat4 uModel; uniform mat3 uNormal;
  out vec3 vN; out vec3 vW; out vec3 vL;
  void main(){ vec4 w = uModel * vec4(aPos, 1.0); vW = w.xyz; vN = uNormal * aNormal; vL = aPos; gl_Position = uVP * w; }`;
  const MESH_FS = `#version 300 es
  precision highp float;
  in vec3 vN; in vec3 vW; in vec3 vL;
  uniform vec3 uColor; uniform vec3 uEmissive; uniform vec3 uEye; uniform vec3 uRim; uniform vec3 uAccent;
  uniform float uMetal; uniform float uMode; uniform float uAlpha; uniform float uSpot; uniform float uTime; uniform vec2 uRing;
  out vec4 o;
  void main(){
    int mode = int(uMode + 0.5);
    vec3 n = normalize(vN), V = normalize(uEye - vW);
    if (mode == 1) {
      // 위에서 내리꽂는 조명 기둥(더하기): 아래로 갈수록 넓고 옅게, 가장자리는 부드럽게
      float y = clamp(0.5 - vL.y, 0.0, 1.0);
      float edge = pow(abs(dot(n, V)), 1.6);
      float I = uAlpha * (0.25 + 0.75 * (1.0 - y)) * edge * (0.9 + 0.1 * sin(uTime * 3.0 + vW.x));
      o = vec4(uColor * I, 0.0); return;
    }
    if (mode == 2) {
      // 악기 발밑의 빛 웅덩이 + 소리 날 때 퍼지는 빛 고리
      float r = length(vL.xz) * 2.0;
      float glow = exp(-r * r * 3.2) * uAlpha;
      float ring = exp(-pow((r - uRing.x) / 0.045, 2.0)) * uRing.y + exp(-pow((r - uRing.x * 0.7) / 0.08, 2.0)) * uRing.y * 0.35;
      o = vec4(uColor * (glow + ring) * smoothstep(1.0, 0.85, r), 0.0); return;
    }
    if (mode == 3) {
      // 무대 바닥: 짙은 광택 원판, 동심원 무늬, 가장자리 빛 테
      float r = length(vL.xz) * 2.0;
      if (r > 1.0) discard;
      vec3 col = mix(vec3(0.07, 0.075, 0.12), vec3(0.025, 0.027, 0.045), smoothstep(0.0, 1.0, r));
      col += vec3(0.03, 0.035, 0.06) * smoothstep(0.02, 0.0, abs(fract(r * 7.0) - 0.5) - 0.47);
      col += uAccent * (exp(-pow((r - 0.975) / 0.012, 2.0)) * 0.9 + exp(-pow((r - 0.975) / 0.06, 2.0)) * 0.25);
      float spec = pow(max(dot(reflect(-V, vec3(0.0, 1.0, 0.0)), normalize(vec3(0.0, 1.0, 0.6))), 0.0), 18.0);
      col += vec3(0.08, 0.09, 0.14) * spec;
      o = vec4(col, 1.0); return;
    }
    vec3 L1 = normalize(vec3(0.35, 1.0, 0.75)), L2 = normalize(vec3(-0.7, 0.4, 0.35));
    float d1 = max(dot(n, L1), 0.0), d2 = max(dot(n, L2), 0.0);
    float sh = mix(28.0, 110.0, uMetal);
    float spec = pow(max(dot(n, normalize(L1 + V)), 0.0), sh) * mix(0.18, 1.3, uMetal);
    float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
    vec3 col = uColor * (0.16 + 0.72 * d1 + 0.22 * d2);
    col += mix(vec3(1.0), uColor, uMetal * 0.65) * spec;
    col += uColor * uMetal * 0.22 * (n.y * 0.5 + 0.5);
    col *= 0.5 + 0.65 * uSpot;
    col += uRim * rim + uEmissive;
    o = vec4(col, 1.0);
  }`;
  const PT_VS = `#version 300 es
  in vec3 iPos; in vec4 iColor; in vec2 iSizeType;
  uniform mat4 uVP; uniform float uScale;
  out vec4 vColor; flat out float vType;
  void main(){ vec4 p = uVP * vec4(iPos, 1.0); gl_Position = p; gl_PointSize = max(1.0, iSizeType.x * uScale / p.w); vColor = iColor; vType = iSizeType.y; }`;
  const PT_FS = `#version 300 es
  precision highp float;
  in vec4 vColor; flat in float vType; out vec4 o;
  float box(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
  void main(){
    vec2 p = gl_PointCoord; p.y = 1.0 - p.y;
    float I;
    if (vType < 0.5) {
      vec2 d = p - 0.5; float r = dot(d, d) * 4.0;
      I = exp(-r * 3.0) + exp(-r * 16.0) * 0.8;
    } else {
      // 음표 ♪: 기운 타원 머리 + 기둥 + 깃발
      vec2 h = p - vec2(0.36, 0.26); h = mat2(0.86, 0.5, -0.5, 0.86) * h;
      float head = length(h / vec2(0.17, 0.12)) - 1.0;
      float stem = box(p - vec2(0.505, 0.55), vec2(0.035, 0.3));
      vec2 fq = p - vec2(0.54, 0.8);
      float flag = box(mat2(0.8, -0.6, 0.6, 0.8) * fq - vec2(0.1, -0.02), vec2(0.13, 0.05));
      float dmin = min(min(head * 0.12, stem), flag);
      float body = smoothstep(0.02, -0.01, dmin);
      float glow = exp(-max(dmin, 0.0) * 18.0) * 0.6;
      I = body * 1.2 + glow;
    }
    o = vec4(vColor.rgb * I * vColor.a, 0.0);
  }`;

  function compile(gl, vs, fs) {
    const mk = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader"); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, info.name); }
    return { p, u, a: nm => gl.getAttribLocation(p, nm) };
  }

  // ---- 악기 15종 모델 ----
  // 부품: g=도형(box/cyl/sph/cone/disc), p=위치, s=크기, r=회전(도), c=색, m=금속감, a=연주 동작 이름, k=번호
  const WOOD = "#7a4a28", WOOD_D = "#4e2c16", WOOD_L = "#b07a45", GOLD = "#d8b25a", SILVER = "#c9ced8", BLACK = "#121318", IVORY = "#f2eee4", BRASS = "#caa04a", COPPER = "#b8693e";
  const P = (g, p, s, c, extra = {}) => ({ g, p, s, c, r: extra.r || [0, 0, 0], m: extra.m || 0, a: extra.a || "", k: extra.k || 0, pivot: extra.pivot || null });
  const stand = (h = 1.1, c = "#2a2d36") => [P("cyl", [0, h / 2, 0], [0.06, h, 0.06], c, { m: 0.6 }), P("cyl", [0, 0.03, 0], [0.7, 0.06, 0.7], c, { m: 0.6 })];
  const strings = (n, x0, dx, y, len, z, rot = [0, 0, 0], c = "#e8e2cf") => Array.from({ length: n }, (_, i) => P("box", [x0 + i * dx, y, z], [0.012, len, 0.012], c, { r: rot, m: 0.8, a: "str", k: i }));

  function buildModels() {
    const M = {};
    // 0 피아노(그랜드)
    M[0] = { h: 2.1, parts: [
      P("box", [0, 1.02, -0.1], [2.3, 0.42, 1.6], BLACK, { m: 0.7 }),
      P("box", [0, 1.05, -1.05], [1.4, 0.4, 0.5], BLACK, { m: 0.7 }),
      P("box", [0, 1.5, -0.45], [2.2, 0.04, 1.75], BLACK, { m: 0.75, r: [-28, 0, 0], a: "lid" }),
      P("cyl", [0.8, 1.45, 0.2], [0.03, 0.7, 0.03], GOLD, { m: 0.9, r: [10, 0, 0] }),
      ...[[-0.95, 0.55], [0.95, 0.55], [0, -1.15]].map(([x, z]) => P("cyl", [x, 0.4, z], [0.16, 0.8, 0.16], BLACK, { m: 0.6 })),
      P("box", [0, 1.07, 0.78], [2.05, 0.1, 0.32], "#1b1b22", { m: 0.4 }),
      ...Array.from({ length: 14 }, (_, i) => P("box", [-0.9 + i * 0.138, 1.13, 0.82], [0.125, 0.05, 0.28], IVORY, { m: 0.2, a: "key", k: i })),
      ...[0, 1, 3, 4, 5, 7, 8, 10, 11, 12].map(i => P("box", [-0.9 + i * 0.138 + 0.069, 1.17, 0.74], [0.07, 0.05, 0.16], BLACK, { m: 0.5 })),
      P("box", [0, 0.48, 1.25], [1.0, 0.1, 0.35], BLACK, { m: 0.5 }),
      ...[[-0.4, 1.1], [0.4, 1.1], [-0.4, 1.4], [0.4, 1.4]].map(([x, z]) => P("cyl", [x, 0.22, z], [0.05, 0.44, 0.05], BLACK)),
    ] };
    // 1 샬루모(초기 클라리넷): 받침대에 세운 목관
    M[1] = { h: 1.9, sway: 1, parts: [
      ...stand(0.3),
      P("cone", [0, 0.42, 0], [0.26, 0.22, 0.26], WOOD_D, { m: 0.2 }),
      P("cyl", [0, 1.05, 0], [0.11, 1.2, 0.11], WOOD, { m: 0.25 }),
      P("cyl", [0, 1.72, 0], [0.08, 0.18, 0.08], BLACK, { m: 0.5 }),
      ...[0.62, 1.0, 1.42].map(y => P("cyl", [0, y, 0], [0.135, 0.04, 0.135], BRASS, { m: 0.9 })),
      ...[0.75, 0.9, 1.1, 1.25, 1.35].map((y, i) => P("sph", [0, y, 0.055], [0.04, 0.04, 0.02], BLACK, { a: "hole", k: i })),
    ] };
    // 2 플루트: 받침대 위 가로 은색 관
    M[2] = { h: 1.6, sway: 1, parts: [
      ...stand(1.15),
      P("box", [0, 1.18, 0], [0.12, 0.06, 0.12], "#2a2d36", { m: 0.6 }),
      P("cyl", [0, 1.3, 0], [0.07, 1.9, 0.07], SILVER, { m: 0.95, r: [0, 0, 84] }),
      P("cyl", [-0.88, 1.39, 0], [0.09, 0.14, 0.09], SILVER, { m: 0.95, r: [0, 0, 84] }),
      ...Array.from({ length: 7 }, (_, i) => P("cyl", [-0.45 + i * 0.16, 1.3 + (-0.45 + i * 0.16) * 0.1, 0.045], [0.06, 0.02, 0.06], "#e9edf5", { m: 1, r: [90, 0, 0], a: "hole", k: i })),
    ] };
    // 3 하프
    M[3] = { h: 2.6, parts: [
      P("box", [0, 0.08, 0], [0.9, 0.16, 0.5], WOOD_D, { m: 0.2 }),
      P("cyl", [0.42, 1.3, 0], [0.12, 2.3, 0.12], GOLD, { m: 0.85 }),
      P("sph", [0.42, 2.48, 0], [0.2, 0.2, 0.2], GOLD, { m: 0.85 }),
      P("box", [-0.25, 1.25, 0], [0.32, 2.2, 0.36], WOOD, { m: 0.25, r: [0, 0, -16] }),
      P("box", [0.05, 2.36, 0], [0.95, 0.14, 0.12], WOOD_L, { m: 0.3, r: [0, 0, -9] }),
      ...Array.from({ length: 9 }, (_, i) => { const x = -0.14 + i * 0.065, top = 2.29 - (x + 0.2) * 0.17, bot = 0.45 + (0.4 - x) * 0.0 + (x + 0.14) * 2.6; const len = Math.max(0.3, top - Math.min(bot, top - 0.3)); return P("box", [x, top - len / 2, 0], [0.012, len, 0.012], i % 3 === 0 ? "#d9534f" : "#efe6c8", { m: 0.7, a: "str", k: i }); }),
    ] };
    // 4 류트: 서양배 모양 몸통, 뒤로 꺾인 줄감개
    M[4] = { h: 1.9, sway: 1, parts: [
      ...stand(0.55),
      P("sph", [0, 1.0, 0], [0.72, 0.9, 0.42], WOOD_L, { m: 0.3, a: "body" }),
      P("cyl", [0, 1.06, 0.2], [0.18, 0.02, 0.18], "#2b170b", { r: [90, 0, 0] }),
      P("box", [0, 1.65, 0.1], [0.12, 0.62, 0.06], WOOD_D, { m: 0.2 }),
      P("box", [0, 2.0, -0.02], [0.13, 0.3, 0.06], WOOD_D, { r: [-60, 0, 0] }),
      ...strings(5, -0.04, 0.02, 1.42, 1.05, 0.22),
    ] };
    // 5 만돌린: 둥글고 작은 몸통
    M[5] = { h: 1.7, sway: 1, parts: [
      ...stand(0.6),
      P("sph", [0, 1.0, 0], [0.56, 0.62, 0.3], "#9c5a2c", { m: 0.35, a: "body" }),
      P("box", [0, 1.02, 0.15], [0.42, 0.42, 0.02], "#d8a868", { m: 0.2 }),
      P("cyl", [0, 1.04, 0.165], [0.12, 0.02, 0.12], "#22130a", { r: [90, 0, 0] }),
      P("box", [0, 1.5, 0.08], [0.1, 0.6, 0.06], WOOD_D, { m: 0.2 }),
      P("box", [0, 1.88, 0.08], [0.16, 0.2, 0.05], WOOD_D),
      ...strings(4, -0.03, 0.02, 1.36, 0.95, 0.17),
    ] };
    // 6 바이올린: 세워 둔 몸통 + 움직이는 활
    M[6] = { h: 1.9, parts: [
      ...stand(0.55),
      P("sph", [0, 0.85, 0], [0.5, 0.42, 0.16], "#a34a1c", { m: 0.45 }),
      P("sph", [0, 1.22, 0], [0.42, 0.36, 0.16], "#a34a1c", { m: 0.45 }),
      P("box", [0, 1.03, 0], [0.3, 0.2, 0.14], "#a34a1c", { m: 0.45 }),
      P("box", [0, 1.55, 0.04], [0.06, 0.55, 0.05], BLACK, { m: 0.4 }),
      P("sph", [0, 1.86, 0.02], [0.1, 0.12, 0.08], "#7a3010", { m: 0.4 }),
      P("box", [0, 0.95, 0.09], [0.14, 0.03, 0.03], "#e0c890"),
      ...strings(4, -0.03, 0.02, 1.25, 0.95, 0.09),
      P("box", [0, 1.05, 0.2], [1.25, 0.02, 0.02], "#5b2e14", { r: [0, 0, 12], a: "bow" }),
      P("box", [0, 1.0, 0.2], [1.15, 0.015, 0.012], "#f3ecd8", { r: [0, 0, 12], a: "bow" }),
    ] };
    // 7 실로폰: 나무 건반 + 공명관 + 말렛 둘
    const XC = ["#e45757", "#f08a3c", "#f2c94c", "#7ccf6a", "#4fb3d9", "#5b7fe0", "#9b6be0", "#d86bb5", "#e45757"];
    M[7] = { h: 1.4, parts: [
      P("box", [0, 0.45, -0.32], [2.2, 0.08, 0.08], WOOD_D), P("box", [0, 0.45, 0.32], [2.2, 0.08, 0.08], WOOD_D),
      ...[[-1, -0.32], [1, -0.32], [-1, 0.32], [1, 0.32]].map(([x, z]) => P("cyl", [x, 0.22, z], [0.06, 0.44, 0.06], "#2a2d36", { m: 0.6 })),
      ...Array.from({ length: 9 }, (_, i) => P("box", [-0.92 + i * 0.23, 0.53, 0], [0.18, 0.06, 0.9 - i * 0.05], XC[i], { m: 0.15, a: "bar", k: i })),
      ...Array.from({ length: 9 }, (_, i) => P("cyl", [-0.92 + i * 0.23, 0.3, 0], [0.09, 0.4 - i * 0.02, 0.09], SILVER, { m: 0.9 })),
      P("cyl", [-0.35, 0.82, 0.25], [0.035, 0.6, 0.035], WOOD_L, { r: [55, 0, 0], a: "malletL", pivot: [-0.35, 0.82, 0.55] }),
      P("sph", [-0.35, 0.68, 0.06], [0.11, 0.11, 0.11], "#f5f0e6", { a: "malletL", pivot: [-0.35, 0.82, 0.55] }),
      P("cyl", [0.35, 0.82, 0.25], [0.035, 0.6, 0.035], WOOD_L, { r: [55, 0, 0], a: "malletR", pivot: [0.35, 0.82, 0.55] }),
      P("sph", [0.35, 0.68, 0.06], [0.11, 0.11, 0.11], "#f5f0e6", { a: "malletR", pivot: [0.35, 0.82, 0.55] }),
    ] };
    // 8 뮤직박스: 열린 나무 상자, 도는 원통, 손잡이, 회전하는 작은 인형
    M[8] = { h: 1.5, parts: [
      P("box", [0, 0.45, 0], [1.1, 0.5, 0.75], "#6b3a1e", { m: 0.35 }),
      P("box", [0, 0.71, 0], [1.14, 0.04, 0.79], GOLD, { m: 0.9 }),
      P("box", [0, 0.98, -0.42], [1.1, 0.04, 0.72], "#6b3a1e", { m: 0.35, r: [-75, 0, 0] }),
      P("box", [0, 1.0, -0.4], [0.9, 0.02, 0.52], "#c9b48a", { m: 0.6, r: [-75, 0, 0] }),
      P("cyl", [0, 0.78, 0.05], [0.16, 0.7, 0.16], GOLD, { m: 0.95, r: [0, 0, 90], a: "roll" }),
      P("box", [0, 0.8, 0.2], [0.72, 0.02, 0.1], SILVER, { m: 0.95 }),
      P("cyl", [0.6, 0.55, 0], [0.04, 0.2, 0.04], GOLD, { m: 0.9, r: [0, 0, 90] }),
      P("box", [0.72, 0.55, 0.1], [0.04, 0.04, 0.24], GOLD, { m: 0.9, a: "crank", pivot: [0.72, 0.55, 0] }),
      P("sph", [0.72, 0.55, 0.24], [0.08, 0.08, 0.08], "#3a1d0c", { a: "crank", pivot: [0.72, 0.55, 0] }),
      P("cyl", [-0.3, 0.76, 0.18], [0.12, 0.04, 0.12], GOLD, { m: 0.9 }),
      P("cone", [-0.3, 0.92, 0.18], [0.16, 0.22, 0.16], "#f2a7c3", { m: 0.2, a: "spin" }),
      P("sph", [-0.3, 1.1, 0.18], [0.12, 0.16, 0.1], "#f7d9c4", { a: "spin" }),
      P("sph", [-0.3, 1.22, 0.18], [0.09, 0.09, 0.09], "#f7d9c4", { a: "spin" }),
    ] };
    // 9 기타
    M[9] = { h: 2.0, sway: 1, parts: [
      ...stand(0.4),
      P("sph", [0, 0.72, 0], [0.7, 0.62, 0.22], "#d8913f", { m: 0.35, a: "body" }),
      P("sph", [0, 1.12, 0], [0.56, 0.5, 0.22], "#d8913f", { m: 0.35, a: "body" }),
      P("cyl", [0, 0.98, 0.1], [0.2, 0.02, 0.2], "#1a0f08", { r: [90, 0, 0] }),
      P("box", [0, 0.68, 0.11], [0.24, 0.05, 0.03], "#2b170b"),
      P("box", [0, 1.62, 0.06], [0.12, 0.85, 0.06], "#3a2312", { m: 0.2 }),
      P("box", [0, 2.08, 0.06], [0.18, 0.24, 0.05], "#2b170b"),
      ...strings(6, -0.05, 0.02, 1.38, 1.4, 0.12),
    ] };
    // 10 하모니카: 받침대 위 은빛 상자
    M[10] = { h: 1.5, sway: 1, parts: [
      ...stand(1.05),
      P("box", [0, 1.18, 0], [0.9, 0.06, 0.26], SILVER, { m: 0.95 }),
      P("box", [0, 1.1, 0], [0.86, 0.1, 0.24], "#8a4b2a", { m: 0.2 }),
      P("box", [0, 1.02, 0], [0.9, 0.06, 0.26], SILVER, { m: 0.95 }),
      ...Array.from({ length: 10 }, (_, i) => P("box", [-0.38 + i * 0.085, 1.1, 0.125], [0.05, 0.05, 0.01], BLACK, { a: "hole", k: i })),
    ] };
    // 11 고양이(노래): 앉아서 노래하는 고양이
    M[11] = { h: 1.6, parts: [
      P("sph", [0, 0.45, 0], [0.8, 0.85, 0.7], "#f0a35e", { m: 0.1, a: "catBody" }),
      P("sph", [0, 0.4, 0.22], [0.5, 0.6, 0.35], "#fbe3c8", { m: 0.05, a: "catBody" }),
      P("sph", [0, 1.12, 0.05], [0.66, 0.58, 0.58], "#f0a35e", { m: 0.1, a: "catHead" }),
      P("cone", [-0.2, 1.48, 0.02], [0.2, 0.26, 0.14], "#f0a35e", { r: [0, 0, 18], a: "earL" }),
      P("cone", [0.2, 1.48, 0.02], [0.2, 0.26, 0.14], "#f0a35e", { r: [0, 0, -18], a: "earR" }),
      P("sph", [-0.14, 1.18, 0.31], [0.1, 0.12, 0.06], "#1d1d24", { a: "catHead" }),
      P("sph", [0.14, 1.18, 0.31], [0.1, 0.12, 0.06], "#1d1d24", { a: "catHead" }),
      P("sph", [0, 1.07, 0.34], [0.06, 0.045, 0.04], "#e8758a", { a: "catHead" }),
      P("sph", [0, 0.97, 0.31], [0.13, 0.06, 0.06], "#5a1f2a", { a: "mouth" }),
      ...Array.from({ length: 5 }, (_, i) => P("sph", [0.42 + i * 0.07, 0.15 + i * 0.13, -0.25 - i * 0.03], [0.13, 0.13, 0.13], "#e8914a", { a: "tail", k: i })),
    ] };
    // 12 큰북(팀파니): 구리 가마솥 + 북면 + 말렛
    M[12] = { h: 1.4, parts: [
      ...[0, 120, 240].map(a => P("cyl", [Math.sin(a * D) * 0.55, 0.3, Math.cos(a * D) * 0.55], [0.06, 0.6, 0.06], "#2a2d36", { m: 0.6 })),
      P("sph", [0, 0.78, 0], [1.25, 0.9, 1.25], COPPER, { m: 0.95 }),
      P("cyl", [0, 1.02, 0], [1.3, 0.08, 1.3], "#3a3d46", { m: 0.85 }),
      P("cyl", [0, 1.07, 0], [1.2, 0.03, 1.2], "#efe8d6", { m: 0.05, a: "head" }),
      P("cyl", [-0.3, 1.38, 0.35], [0.035, 0.62, 0.035], WOOD_L, { r: [50, 0, -15], a: "dmalletL", pivot: [-0.3, 1.45, 0.7] }),
      P("sph", [-0.22, 1.18, 0.12], [0.13, 0.13, 0.13], "#f5f0e6", { a: "dmalletL", pivot: [-0.3, 1.45, 0.7] }),
      P("cyl", [0.3, 1.38, 0.35], [0.035, 0.62, 0.035], WOOD_L, { r: [50, 0, 15], a: "dmalletR", pivot: [0.3, 1.45, 0.7] }),
      P("sph", [0.22, 1.18, 0.12], [0.13, 0.13, 0.13], "#f5f0e6", { a: "dmalletR", pivot: [0.3, 1.45, 0.7] }),
    ] };
    // 13 심벌즈: 스탠드 위 크래시 심벌 + 하이햇
    M[13] = { h: 2.0, parts: [
      P("cyl", [-0.3, 0.85, 0], [0.05, 1.7, 0.05], "#3a3d46", { m: 0.8 }),
      ...[0, 120, 240].map(a => P("cyl", [-0.3 + Math.sin(a * D) * 0.25, 0.15, Math.cos(a * D) * 0.25], [0.04, 0.4, 0.04], "#3a3d46", { m: 0.8, r: [Math.cos(a * D) * 30, 0, -Math.sin(a * D) * 30] })),
      P("cone", [-0.3, 1.74, 0], [1.1, 0.08, 1.1], GOLD, { m: 1, a: "cymA", pivot: [-0.3, 1.72, 0] }),
      P("sph", [-0.3, 1.79, 0], [0.12, 0.06, 0.12], GOLD, { m: 1, a: "cymA", pivot: [-0.3, 1.72, 0] }),
      P("cyl", [0.55, 0.55, 0.1], [0.04, 1.1, 0.04], "#3a3d46", { m: 0.8 }),
      P("cone", [0.55, 1.14, 0.1], [0.7, 0.06, 0.7], GOLD, { m: 1, a: "cymB", r: [180, 0, 0] }),
      P("cone", [0.55, 1.2, 0.1], [0.7, 0.06, 0.7], GOLD, { m: 1, a: "cymB2" }),
    ] };
    // 14 축음기: 나무 상자, 도는 음반, 톤암, 큰 나팔
    M[14] = { h: 2.3, parts: [
      P("box", [0, 0.35, 0], [1.0, 0.7, 0.9], "#5a2f17", { m: 0.35 }),
      P("box", [0, 0.72, 0], [1.04, 0.04, 0.94], GOLD, { m: 0.9 }),
      P("cyl", [0, 0.76, 0.05], [0.78, 0.03, 0.78], "#141418", { m: 0.6, a: "disc" }),
      P("cyl", [0, 0.78, 0.05], [0.24, 0.02, 0.24], "#c0392b", { a: "disc" }),
      P("cyl", [0.38, 0.9, -0.3], [0.08, 0.3, 0.08], BRASS, { m: 0.95 }),
      P("cyl", [0.2, 1.02, -0.1], [0.05, 0.6, 0.05], BRASS, { m: 0.95, r: [60, 0, 30] }),
      P("cyl", [0.3, 1.4, -0.32], [0.09, 0.9, 0.09], BRASS, { m: 0.95, r: [-20, 0, 0] }),
      P("cone", [0.3, 1.95, -0.05], [1.2, 0.85, 1.2], BRASS, { m: 1, r: [-150, 0, 0], a: "horn", pivot: [0.3, 1.75, -0.2] }),
      P("cyl", [0.3, 2.3, 0.2], [1.24, 0.04, 1.24], "#e3c06a", { m: 1, r: [-60, 0, 0], a: "horn", pivot: [0.3, 1.75, -0.2] }),
    ] };
    return M;
  }

  const ACCENT = ["#cfe0ff", "#c79bff", "#8fe3ff", "#ffe08a", "#ffb36b", "#ff9a6b", "#ff6b81", "#7cf2a2", "#ffb8e0", "#ffc061", "#9fd3ff", "#ffa94d", "#ff7a59", "#ffe35c", "#e9c46a"].map(hex);
  // 뒤쪽 줄에 서는 큰 악기·타악기
  const BACK_ROW = new Set([0, 3, 7, 12, 13, 14]);

  function create(gl, host) {
    const mesh = compile(gl, MESH_VS, MESH_FS);
    const pts = compile(gl, PT_VS, PT_FS);
    const geos = {};
    const makeGeo = (name, data) => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(mesh.a("aPos")); gl.vertexAttribPointer(mesh.a("aPos"), 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(mesh.a("aNormal")); gl.vertexAttribPointer(mesh.a("aNormal"), 3, gl.FLOAT, false, 24, 12);
      geos[name] = { vao, count: data.length / 6 };
    };
    makeGeo("box", geoBox()); makeGeo("cyl", geoCyl()); makeGeo("sph", geoSphere()); makeGeo("cone", geoCyl(24, 0, 0.5)); makeGeo("plane", geoPlane());
    makeGeo("beam", geoCyl(32, 0.02, 0.5, false));
    const PT_STRIDE = 9, MAX_PT = 3000;
    const ptData = new Float32Array(PT_STRIDE * MAX_PT);
    const ptVao = gl.createVertexArray(); gl.bindVertexArray(ptVao);
    const ptBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf);
    [["iPos", 3, 0], ["iColor", 4, 3], ["iSizeType", 2, 7]].forEach(([n, sz, off]) => { const l = pts.a(n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, PT_STRIDE * 4, off * 4); gl.vertexAttribDivisor(l, 1); });
    gl.bindVertexArray(null);

    const MODELS = buildModels();
    for (const m of Object.values(MODELS)) for (const part of m.parts) { part.col = hex(part.c); part.base = mul(mul(T(...part.p), mul(RY(part.r[1] * D), mul(RX(part.r[0] * D), RZ(part.r[2] * D)))), S(...part.s)); }

    let players = [];        // 무대 위 악기: { preset, x, z, yaw, scale, notes, st }
    let stageR = 6, vp = null, eye = [0, 5, 12], width = 1, height = 1;
    const particles = [];
    let accent = [0.5, 0.6, 1.0], energy = 0;

    function setNotes(list) {
      const by = new Map();
      for (const n of list) { const k = Math.max(0, Math.min(14, n.preset | 0)); if (!by.has(k)) by.set(k, []); by.get(k).push(n); }
      const presets = [...by.keys()].sort((a, b) => a - b);
      // 앞줄: 작은 선율 악기 / 뒷줄: 피아노·하프·타악기 등. 한쪽이 비면 나머지가 앞줄로.
      let front = presets.filter(p => !BACK_ROW.has(p)), back = presets.filter(p => BACK_ROW.has(p));
      if (!front.length) { front = back; back = []; }
      while (front.length > 6) back.push(front.pop());
      const place = (row, radius) => row.map((preset, i) => {
        const spread = Math.min(Math.PI * 0.9, (row.length - 1) * 3.0 / radius);
        const a = row.length > 1 ? -spread / 2 + spread * i / (row.length - 1) : 0;
        return { preset, x: Math.sin(a) * radius, z: radius * 0.55 - Math.cos(a) * radius * 0.85, yaw: -a * 0.7 };
      });
      const r1 = Math.max(3.2, front.length * 1.3), r2 = r1 + 3.0;
      players = [...place(front, r1).map(p => ({ ...p, z: p.z + 1.2 })), ...place(back, r2).map(p => ({ ...p, z: p.z - 0.4 }))].map(p => {
        const notes = by.get(p.preset).slice().sort((a, b) => a.start - b.start);
        return { ...p, scale: p.preset === 0 ? 1.15 : 1, notes, maxDur: notes.reduce((m, n) => Math.max(m, n.end - n.start), 0), st: { I: 0, hit: 0, phase: 0, count: 0 } };
      });
      // 무대 중심을 악기들 가운데로 옮긴다.
      if (players.length) {
        let cx = 0, cz = 0; for (const p of players) { cx += p.x; cz += p.z; } cx /= players.length; cz /= players.length;
        for (const p of players) { p.x -= cx; p.z -= cz; }
      }
      stageR = Math.max(players.length <= 2 ? 3.0 : 4.5, ...players.map(p => Math.hypot(p.x, p.z) + 2.2));
      particles.length = 0;
    }

    function layout(w, h, orbit) {
      width = w; height = h;
      const aspect = w / h, fov = 40 * D;
      const proj = host.perspective(fov, aspect, 0.2, 400);
      const target = [0, 1.0, 0];
      const basePitch = 24 * D;
      const need = stageR + 0.6;
      const dH = need / (Math.tan(fov / 2) * aspect), dV = (need * 0.75 + 1.4) / Math.tan(fov / 2);
      const base = Math.max(dH, dV) * 1.02;
      const yaw = Math.max(-1.6, Math.min(1.6, orbit.yaw || 0));
      const pitch = Math.max(2 * D, Math.min(85 * D, basePitch + (orbit.pitch || 0)));
      const d = base * Math.max(0.35, Math.min(2.6, orbit.zoom || 1));
      eye = [target[0] + d * Math.sin(yaw) * Math.cos(pitch), target[1] + d * Math.sin(pitch), target[2] + d * Math.cos(yaw) * Math.cos(pitch)];
      vp = host.mul(proj, host.lookAt(eye, target, [0, 1, 0]));
    }

    function spawn(p, color, glyphs, sparks, top) {
      const S0 = p.scale;
      for (let i = 0; i < glyphs + sparks && particles.length < MAX_PT; i++) {
        const glyph = i < glyphs;
        const a = Math.random() * Math.PI * 2, r = Math.random() * 0.5 * S0;
        particles.push({
          x: p.x + Math.cos(a) * r, y: top * S0 + (glyph ? 0.1 : 0), z: p.z + Math.sin(a) * r,
          vx: (Math.random() - 0.5) * (glyph ? 0.5 : 2.2), vy: glyph ? 0.7 + Math.random() * 0.6 : 1.2 + Math.random() * 2.6, vz: (Math.random() - 0.5) * (glyph ? 0.5 : 2.2),
          life: 0, max: glyph ? 1.6 + Math.random() * 0.8 : 0.5 + Math.random() * 0.6, size: glyph ? 0.55 + Math.random() * 0.25 : 0.12 + Math.random() * 0.2,
          type: glyph ? 1 : 0, c: color, wob: Math.random() * 6,
        });
      }
    }

    // 연주 동작: 부품마다 위치·회전·크기 변화와 추가 발광
    function animate(part, st, t, preset) {
      const I = st.I, hit = st.hit;
      let dp = null, rot = null, sc = null, em = 0;
      switch (part.a) {
        case "key": { const on = I > 0.05 && Math.sin(t * 13 + part.k * 2.3) > 0.35; dp = [0, on ? -0.035 : 0, 0]; em = on ? 0.35 : 0; break; }
        case "lid": rot = [-hit * 3 * D, 0, 0]; break;
        case "str": sc = [1 + I * 1.2 * (0.5 + 0.5 * Math.sin(t * 95 + part.k * 1.7)), 1, 1]; em = I * 0.9; break;
        case "bow": dp = [Math.sin(t * 4.2) * 0.32 * (0.25 + I), 0, 0]; break;
        case "hole": em = I > 0.05 && Math.sin(t * 9 + part.k * 1.9) > 0.2 ? 0.8 : 0; break;
        case "bar": { const on = hit > 0.05 && ((st.count + part.k * 3) % 9) < 2; em = on ? hit * 0.9 : I * 0.1; dp = [0, on ? -hit * 0.02 : 0, 0]; break; }
        case "malletL": rot = [(-Math.abs(Math.sin(t * 7)) * 22 * I - hit * 18) * D, 0, 0]; break;
        case "malletR": rot = [(-Math.abs(Math.sin(t * 7 + 1.6)) * 22 * I - hit * 14) * D, 0, 0]; break;
        case "dmalletL": rot = [(-hit * 26 - Math.abs(Math.sin(t * 6)) * 10 * I) * D, 0, 0]; break;
        case "dmalletR": rot = [(-hit * 18 - Math.abs(Math.sin(t * 6 + 1.3)) * 10 * I) * D, 0, 0]; break;
        case "head": sc = [1 + hit * 0.03, 1 + hit * 2.2, 1 + hit * 0.03]; em = hit * 0.6; break;
        case "cymA": rot = [(Math.sin(t * 22) * 9 * hit + Math.sin(t * 6) * 1.5 * I) * D, 0, Math.cos(t * 19) * 7 * hit * D]; em = hit * 0.5; break;
        case "cymB": dp = [0, -hit * 0.03, 0]; em = hit * 0.4; break;
        case "cymB2": dp = [0, -hit * 0.05, 0]; em = hit * 0.4; break;
        case "roll": rot = [st.phase * 4, 0, 0]; em = I * 0.25; break;
        case "crank": rot = [st.phase * 3, 0, 0]; break;
        case "spin": rot = [0, st.phase * 5, 0]; break;
        case "disc": rot = [0, -st.phase * 6, 0]; break;
        case "horn": sc = [1 + hit * 0.1 + I * 0.03 * Math.sin(t * 9), 1 + hit * 0.1, 1 + hit * 0.1 + I * 0.03 * Math.sin(t * 9)]; em = I * 0.25 + hit * 0.3; break;
        case "body": sc = [1 + hit * 0.04, 1 + hit * 0.04, 1 + hit * 0.04]; break;
        case "catBody": sc = [1 + hit * 0.04, 1 - hit * 0.05 + I * 0.03 * Math.sin(t * 8), 1 + hit * 0.04]; break;
        case "catHead": rot = [Math.sin(t * 5) * 4 * I * D, 0, Math.sin(t * 3.3) * 10 * I * D]; dp = [0, hit * 0.06, 0]; break;
        case "mouth": sc = [1, 0.4 + I * 1.8 * (0.5 + 0.5 * Math.sin(t * 15)), 1]; rot = [Math.sin(t * 5) * 4 * I * D, 0, Math.sin(t * 3.3) * 10 * I * D]; dp = [0, hit * 0.06, 0]; break;
        case "earL": rot = [0, 0, Math.sin(t * 18) * 12 * hit * D]; dp = [0, hit * 0.06, 0]; break;
        case "earR": rot = [0, 0, -Math.sin(t * 18) * 12 * hit * D]; dp = [0, hit * 0.06, 0]; break;
        case "tail": rot = [0, 0, Math.sin(t * 3 - part.k * 0.5) * (8 + 18 * I) * D]; break;
        default: break;
      }
      return { dp, rot, sc, em };
    }

    function partMatrix(part, an, root) {
      let m = part.base;
      if (an.rot || an.sc || an.dp) {
        const piv = part.pivot || part.p;
        // 회전·크기는 부품(또는 지정한 축점)을 중심으로
        let local = mul(T(-piv[0], -piv[1], -piv[2]), m);
        if (an.sc) local = mul(mul(T(part.p[0] - piv[0], part.p[1] - piv[1], part.p[2] - piv[2]), mul(S(...an.sc), T(-(part.p[0] - piv[0]), -(part.p[1] - piv[1]), -(part.p[2] - piv[2])))), local);
        if (an.rot) local = mul(mul(RY(an.rot[1]), mul(RX(an.rot[0]), RZ(an.rot[2]))), local);
        m = mul(T(piv[0] + (an.dp ? an.dp[0] : 0), piv[1] + (an.dp ? an.dp[1] : 0), piv[2] + (an.dp ? an.dp[2] : 0)), local);
      }
      return mul(root, m);
    }

    function render(time, playing, now, realDt, jumped, t0) {
      const dt = realDt;
      // ---- 악기별 상태 ----
      let sumI = 0, ar = 0, ag = 0, ab = 0, nAct = 0;
      for (const p of players) {
        const st = p.st, list = p.notes;
        let active = 0, onsets = 0;
        let a = 0, b = list.length; const from = time - p.maxDur - 0.05;
        while (a < b) { const m = (a + b) >> 1; if (list[m].start < from) a = m + 1; else b = m; }
        for (let i = a; i < list.length; i++) {
          const n = list[i]; if (n.start > time) break;
          if (n.end > time) active++;
          if (!jumped && n.start > t0 && n.start <= time) onsets++;
        }
        const target = active ? Math.min(1, 0.55 + active * 0.15) : 0;
        st.I += (target - st.I) * Math.min(1, dt * (target > st.I ? 14 : 4));
        st.hit *= Math.exp(-dt * 5.5);
        if (onsets && playing) { st.hit = Math.min(1, st.hit + 0.75 + 0.1 * onsets); st.count += onsets; st.ringT = 0; }
        st.ringT = (st.ringT ?? 9) + dt;
        st.phase += dt * (0.4 + st.I * 2.2) * (playing ? 1 : 0.2);
        const col = ACCENT[p.preset], model = MODELS[p.preset];
        // 음표는 악기마다 0.28초에 하나까지만(빽빽한 곳에서 뭉치지 않게), 반짝이는 불꽃은 소리마다
        st.glyphT = (st.glyphT ?? 9) + dt;
        if (onsets && playing) {
          const g = st.glyphT > 0.28 ? 1 : 0; if (g) st.glyphT = 0;
          spawn(p, col, g, 5 + Math.min(8, onsets * 2), model.h + 0.2);
        }
        if (playing && st.I > 0.1 && st.glyphT > 0.9 && Math.random() < dt * 1.5) { st.glyphT = 0; spawn(p, col, 1, 0, model.h + 0.2); }
        sumI += st.I;
        if (st.I > 0.05) { ar += col[0] * st.I; ag += col[1] * st.I; ab += col[2] * st.I; nAct += st.I; }
      }
      energy += (Math.min(1, sumI / 3) - energy) * Math.min(1, dt * 3);
      if (nAct > 0) accent = accent.map((v, i) => v + ([ar, ag, ab][i] / nAct - v) * Math.min(1, dt * 2));

      // ---- 입자 ----
      let pc = 0;
      for (let i = particles.length - 1; i >= 0; i--) {
        const q = particles[i];
        q.life += dt;
        if (q.life >= q.max) { particles.splice(i, 1); continue; }
        if (q.type === 1) { q.x += Math.sin(q.life * 3 + q.wob) * 0.25 * dt; q.vy *= 0.995; }
        else q.vy -= 2.6 * dt;
        q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
        const k = 1 - q.life / q.max, fadeIn = Math.min(1, q.life * 6);
        const o = pc * PT_STRIDE;
        ptData[o] = q.x; ptData[o + 1] = q.y; ptData[o + 2] = q.z;
        ptData[o + 3] = Math.min(1, q.c[0] * 0.85 + 0.2); ptData[o + 4] = Math.min(1, q.c[1] * 0.85 + 0.2); ptData[o + 5] = Math.min(1, q.c[2] * 0.85 + 0.2);
        ptData[o + 6] = (q.type === 1 ? k : k * k) * fadeIn; ptData[o + 7] = q.size * (q.type === 1 ? 1 : 0.6 + 0.4 * k); ptData[o + 8] = q.type;
        pc++;
      }

      // ---- 그리기 ----
      host.drawBackground(now, accent, energy);
      gl.viewport(0, 0, width, height);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.useProgram(mesh.p);
      gl.uniformMatrix4fv(mesh.u.uVP, false, vp); gl.uniform3f(mesh.u.uEye, eye[0], eye[1], eye[2]);
      gl.uniform1f(mesh.u.uTime, now); gl.uniform3f(mesh.u.uAccent, accent[0], accent[1], accent[2]);
      const draw = (geo, m, col, opt = {}) => {
        const g = geos[geo];
        gl.uniformMatrix4fv(mesh.u.uModel, false, m); gl.uniformMatrix3fv(mesh.u.uNormal, false, normalMat(m));
        gl.uniform3f(mesh.u.uColor, col[0], col[1], col[2]);
        const em = opt.em || [0, 0, 0], rim = opt.rim || [0, 0, 0];
        gl.uniform3f(mesh.u.uEmissive, em[0], em[1], em[2]); gl.uniform3f(mesh.u.uRim, rim[0], rim[1], rim[2]);
        gl.uniform1f(mesh.u.uMetal, opt.metal || 0); gl.uniform1f(mesh.u.uMode, opt.mode || 0); gl.uniform1f(mesh.u.uAlpha, opt.alpha || 0);
        gl.uniform1f(mesh.u.uSpot, opt.spot ?? 1); gl.uniform2f(mesh.u.uRing, (opt.ring || [0, 0])[0], (opt.ring || [0, 0])[1]);
        gl.bindVertexArray(g.vao); gl.drawArrays(gl.TRIANGLES, 0, g.count);
      };
      // 무대 바닥(원판)과 받침
      draw("cyl", mul(T(0, -0.25, 0), S(stageR * 2 + 0.3, 0.5, stageR * 2 + 0.3)), [0.06, 0.06, 0.09], { metal: 0.5, spot: 0.6 });
      draw("plane", mul(T(0, 0.002, 0), S(stageR * 2, 1, stageR * 2)), [0, 0, 0], { mode: 3 });
      // 악기
      for (const p of players) {
        const st = p.st, model = MODELS[p.preset], col = ACCENT[p.preset];
        const bob = st.hit * 0.07 + st.I * 0.03 * Math.sin(now * 5 + p.x);
        const sway = model.sway ? Math.sin(now * 2.6 + p.x) * 4 * st.I * D : 0;
        const pulse = 1 + st.hit * 0.05;
        const root = mul(T(p.x, bob, p.z), mul(RY(p.yaw), mul(RZ(sway), S(p.scale * pulse, p.scale * pulse, p.scale * pulse))));
        const spot = 0.25 + 0.75 * Math.max(st.I, st.hit);
        const rk = 0.05 + 0.35 * st.I + 0.2 * st.hit;
        const rim = [col[0] * rk, col[1] * rk, col[2] * rk];
        for (const part of model.parts) {
          const an = animate(part, st, now, p.preset);
          const glow = 0.04 * st.I + 0.12 * st.hit + an.em;
          const em = [col[0] * glow, col[1] * glow, col[2] * glow];
          if (an.em > 0.3) { em[0] += an.em * 0.25; em[1] += an.em * 0.25; em[2] += an.em * 0.25; }
          draw(part.g, partMatrix(part, an, root), part.col, { metal: part.m, rim, em, spot });
        }
      }
      // 더하기 효과: 발밑 빛 웅덩이·빛 고리, 위에서 내리꽂는 조명
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
      for (const p of players) {
        const st = p.st, col = ACCENT[p.preset], R = 2.6 * p.scale;
        const ringR = 0.12 + Math.min(1, st.ringT / 0.7) * 0.85, ringA = Math.max(0, 1 - st.ringT / 0.7) * 1.1;
        draw("plane", mul(T(p.x, 0.01, p.z), S(R * 2, 1, R * 2)), col, { mode: 2, alpha: 0.12 + 0.55 * st.I + 0.4 * st.hit, ring: [ringR, ringA] });
      }
      for (const p of players) {
        const st = p.st, col = ACCENT[p.preset];
        const I = 0.06 + 0.5 * st.I + 0.35 * st.hit;
        const h = 9;
        draw("beam", mul(T(p.x, h / 2, p.z), S(2.4 * p.scale, h, 2.4 * p.scale)), [col[0] * 0.6 + 0.4, col[1] * 0.6 + 0.4, col[2] * 0.6 + 0.4], { mode: 1, alpha: I * 0.55 });
      }
      if (pc) {
        gl.useProgram(pts.p);
        gl.uniformMatrix4fv(pts.u.uVP, false, vp); gl.uniform1f(pts.u.uScale, height * 1.1);
        gl.bindVertexArray(ptVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf); gl.bufferData(gl.ARRAY_BUFFER, ptData.subarray(0, pc * PT_STRIDE), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.POINTS, 0, 1, pc);
      }
      gl.depthMask(true); gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    }

    return { setNotes, layout, render, get count() { return players.length; } };
  }

  window.MobiTheaterStage = Object.freeze({ create, NAMES: ["Piano", "Chalumeau", "Flute", "Harp", "Lute", "Mandolin", "Violin", "Xylophone", "MusicBox", "Guitar", "Harmonica", "Cat", "BigDrum", "Cymbals", "Gramophone"] });
})();
