// 모비시어터 화면: 위에서 떨어지는 노트(빛 번짐 셰이더)와 노트가 닿는 곳의 3D 피아노 건반을 WebGL2로 그린다.
// 좌표: x = 흰 건반 1개 폭이 1, y = 위쪽(노트가 떨어지는 높이, 0이 건반 윗면 = 노트가 사라지는 선), z = 화면 앞쪽.
// 건반은 z 0(뒤, 노트 쪽)~6(앞, 카메라 쪽)에 누워 있고, 노트는 건반 바로 뒤의 세로 평면(z = NOTE_Z)에서 내려온다.
(() => {
  "use strict";

  const NOTE_Z = -0.32;
  const WHITE_LEN = 6.0, WHITE_H = 0.9, BLACK_LEN = 3.9, BLACK_H = 0.62, BLACK_W = 0.58;
  const WHITE_PC = [true, false, true, false, true, true, false, true, false, true, false, true];
  // 검은 건반은 흰 건반 경계에서 실제 피아노처럼 조금씩 비켜 앉는다.
  const BLACK_SHIFT = { 1: -0.1, 3: 0.1, 6: -0.12, 8: 0, 10: 0.12 };
  const PALETTE = ["#4fd1ff", "#ff5fa2", "#7dff8a", "#ffb84d", "#b38cff", "#ffe45c", "#5cffd6", "#ff7a5c", "#6f8cff", "#ff9ef0", "#c6ff5c", "#ffd1a1", "#59e1ff", "#ff6b81", "#9dffb0", "#d9b3ff"];
  const MAX_PARTICLES = 2400;

  const hexRgb = hex => { const v = parseInt(hex.slice(1), 16); return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };
  const PALETTE_RGB = PALETTE.map(hexRgb);
  const isWhite = midi => WHITE_PC[((midi % 12) + 12) % 12];

  // ---- 작은 행렬 도우미 ----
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
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function project(m, x, y, z) {
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [cx / cw, cy / cw];
  }

  // ---- 셰이더 ----
  const BG_VS = `#version 300 es
  in vec2 aPos; out vec2 vUv;
  void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;
  const BG_FS = `#version 300 es
  precision highp float;
  in vec2 vUv; out vec4 o;
  uniform float uTime; uniform vec2 uRes; uniform vec3 uAccent; uniform float uEnergy;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y); }
  float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
  void main(){
    vec2 p = vUv; float asp = uRes.x / max(uRes.y, 1.0);
    vec3 col = mix(vec3(0.012, 0.014, 0.03), vec3(0.03, 0.035, 0.075), p.y);
    // 은은하게 흐르는 안개 빛(건반 쪽에서 피어오른다)
    float t = uTime * 0.035;
    float f = fbm(vec2(p.x * asp * 1.6 + t, p.y * 2.2 - t * 1.7));
    float g = fbm(vec2(p.x * asp * 3.1 - t * 1.3, p.y * 3.7 + t));
    float rise = smoothstep(0.95, 0.15, p.y);
    col += uAccent * pow(f, 3.0) * 0.32 * rise * (0.65 + uEnergy * 0.7);
    col += vec3(0.25, 0.4, 0.9) * pow(g, 4.0) * 0.12 * rise;
    // 비네트
    vec2 q = (p - 0.5) * vec2(asp, 1.0);
    col *= 1.0 - 0.55 * smoothstep(0.35, 1.25, length(q));
    col += (hash(p * uRes + uTime) - 0.5) * 0.008;
    o = vec4(col, 1.0);
  }`;

  const BOX_VS = `#version 300 es
  in vec3 aPos; in vec3 aNormal;
  in vec3 iMin; in vec3 iSize; in vec3 iColor; in vec4 iGlow;
  uniform mat4 uVP;
  out vec3 vN; out vec3 vW; out vec3 vColor; out vec4 vGlow; out vec3 vLocal;
  void main(){
    vec3 w = iMin + aPos * iSize;
    // 눌림: 뒤쪽 모서리를 축으로 앞이 더 내려간다.
    // (노트 상자는 glow.a를 음수로 보내 눌림 기울기를 받지 않는다)
    w.y -= max(iGlow.a, 0.0) * 0.3 * aPos.z;
    vN = aNormal; vW = w; vColor = iColor; vGlow = iGlow; vLocal = aPos;
    gl_Position = uVP * vec4(w, 1.0);
  }`;
  const BOX_FS = `#version 300 es
  precision highp float;
  in vec3 vN; in vec3 vW; in vec3 vColor; in vec4 vGlow; in vec3 vLocal;
  uniform vec3 uEye;
  out vec4 o;
  void main(){
    vec3 n = normalize(vN);
    float isKey = step(0.0, vGlow.a);
    vec3 L = normalize(vec3(-0.25, 1.0, 0.55));
    vec3 V = normalize(uEye - vW);
    float diff = max(dot(n, L), 0.0);
    float spec = pow(max(dot(n, normalize(L + V)), 0.0), 48.0);
    float top = step(0.5, n.y);
    float gloss = smoothstep(0.15, 0.0, max(max(vColor.r, vColor.g), vColor.b)); // 검은 건반은 더 반짝인다
    vec3 base = vColor;
    // 윗면은 뒤로 갈수록 살짝 어둡게(깊이감)
    base *= mix(1.0, 0.82 + 0.18 * vLocal.z, top);
    vec3 col = base * (0.32 + 0.78 * diff) + vec3(1.0) * spec * (0.18 + 0.7 * gloss);
    // 눌린 건반: 채널 색으로 물든다(윗면은 강하게, 옆면은 약하게)
    float press = abs(vGlow.a);
    vec3 glow = vGlow.rgb;
    col = mix(col, glow * (0.55 + 0.55 * diff) + vec3(1.0) * spec * 0.35, press * mix(0.45, 0.9, top));
    col += glow * press * 0.35 * (1.0 - vLocal.z) * top * isKey;
    // 노트가 닿는 건반 뒤쪽 끝은 하얗게 달아오르고, 빛이 앞쪽으로 번져 내려온다.
    col += mix(glow, vec3(1.0), 0.55) * press * (exp(-vLocal.z * 9.0) * 1.1 + exp(-vLocal.z * 2.5) * 0.25) * top * isKey;
    // 앞쪽 끝 가장자리 하이라이트
    col += vec3(0.08) * smoothstep(0.96, 1.0, vLocal.z) * top * isKey;
    o = vec4(col, 1.0);
  }`;

  // 노트·빛기둥·판정선은 같은 사각형 셰이더로 모드만 바꿔 그린다(미리 곱한 알파: 빛 번짐은 알파 0으로 더해진다).
  const QUAD_VS = `#version 300 es
  in vec2 aPos;
  in vec4 iRect; in vec4 iColor; in vec4 iParam;
  uniform mat4 uVP; uniform vec3 uOrigin; uniform vec3 uAxisU; uniform vec3 uAxisV; uniform vec3 uAxisN;
  out vec2 vLocal; out vec2 vHalf; out vec4 vColor; out vec4 vParam; out float vWorldY;
  void main(){
    float margin = iParam.y;
    vec2 c = (iRect.xy + iRect.zw) * 0.5;
    vec2 h = (iRect.zw - iRect.xy) * 0.5;
    vec2 local = aPos * (h + margin);
    vec2 w = c + local;
    vLocal = local; vHalf = h; vColor = iColor; vParam = iParam; vWorldY = w.y;
    // 노트 평면은 카메라를 정면으로 바라보도록 뒤로 기울어 있다(세로줄이 비스듬히 모이지 않게).
    // 사각형은 (U=가로, V=노트가 오는 방향) 평면 위에 놓이고, N 방향으로 iParam.w만큼 띄운다.
    gl_Position = uVP * vec4(uOrigin + w.x * uAxisU + w.y * uAxisV + iParam.w * uAxisN, 1.0);
  }`;
  const QUAD_FS = `#version 300 es
  precision highp float;
  in vec2 vLocal; in vec2 vHalf; in vec4 vColor; in vec4 vParam; in float vWorldY;
  uniform float uTop; uniform float uTime;
  out vec4 o;
  void main(){
    int mode = int(vParam.x + 0.5);
    vec3 c = vColor.rgb;
    float act = vColor.a;
    if (mode == 0) {
      // 노트: 둥근 막대 + 테두리 빛 + 바깥 번짐
      if (vWorldY < 0.0) discard;
      vec2 hs = vHalf;
      float r = min(0.17, min(hs.x, hs.y));
      vec2 q = abs(vLocal) - hs + r;
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      float aa = max(fwidth(d), 1e-4);
      float body = 1.0 - smoothstep(-aa, aa, d);
      float gy = clamp((vLocal.y + hs.y) / max(2.0 * hs.y, 1e-3), 0.0, 1.0);
      vec3 base = c * (0.62 + 0.5 * (1.0 - gy));
      float stripe = exp(-pow(vLocal.x / max(hs.x * 0.5, 1e-3), 2.0)) * 0.28;
      float rim = 1.0 - smoothstep(0.0, 0.07, -d);
      vec3 col = base + c * stripe + mix(c, vec3(1.0), 0.6) * rim * 0.55;
      // 건반에 닿는 아래쪽 끝이 밝게 타오른다
      col += vec3(1.0) * act * 0.55 * exp(-max(vWorldY, 0.0) * 2.2);
      float halo = exp(-max(d, 0.0) * 4.2) * (1.0 - body) * (0.32 + 0.5 * act) * smoothstep(vParam.y, vParam.y * 0.35, d);
      float fade = smoothstep(uTop, uTop - 2.5, vWorldY) * smoothstep(-0.02, 0.06, vWorldY);
      float a = body * 0.93;
      o = vec4((col * a + c * halo) * fade, a * fade);
    } else if (mode == 1) {
      // 눌린 건반 위로 솟는 빛기둥
      float yy = clamp((vLocal.y + vHalf.y) / max(2.0 * vHalf.y, 1e-3), 0.0, 1.0);
      float side = exp(-pow(vLocal.x / max(vHalf.x, 1e-3), 2.0) * 2.4);
      float I = side * pow(1.0 - yy, 2.0) * act * 0.85;
      I *= 0.85 + 0.15 * sin(uTime * 23.0 + vLocal.x * 9.0);
      o = vec4(c * I, 0.0);
    } else if (mode == 2) {
      // 판정선(노트가 사라지는 선)
      float core = exp(-abs(vLocal.y) * 34.0);
      float wide = exp(-abs(vLocal.y) * 6.0) * 0.35;
      float edge = smoothstep(vHalf.x + 0.6, vHalf.x - 2.0, abs(vLocal.x));
      o = vec4(c * (core * 0.9 + wide) * edge * act, 0.0);
    } else if (mode == 4) {
      // 노트와 눌린 건반이 맞닿는 곳의 빛: 흰 심 + 노트 색 번짐 + 판정선을 따라 가로로 뻗는 줄기
      vec2 p = vLocal; float w = max(vHalf.x, 1e-3), h = max(vHalf.y, 1e-3);
      float core = exp(-(p.x * p.x) / (w * w * 0.03) - (p.y * p.y) / (h * h * 0.022));
      float mid = exp(-(p.x * p.x) / (w * w * 0.09) - (p.y * p.y) / (h * h * 0.07));
      float halo = exp(-(p.x * p.x) / (w * w * 0.3) - (p.y * p.y) / (h * h * 0.24));
      float streak = exp(-abs(p.y) / (h * 0.045)) * exp(-abs(p.x) / (w * 0.4));
      float flick = 0.92 + 0.08 * sin(uTime * 37.0 + p.x * 4.0) * sin(uTime * 23.0);
      vec3 col = vec3(1.0) * core * 2.2 + mix(c, vec3(1.0), 0.6) * mid * 1.1 + c * halo * 1.0 + mix(c, vec3(1.0), 0.55) * streak * 0.9;
      // 사각형 가장자리에서 잘린 티가 나지 않게 부드럽게 줄인다.
      float win = smoothstep(w, w * 0.55, abs(p.x)) * smoothstep(h, h * 0.6, abs(p.y));
      o = vec4(col * act * flick * win, 0.0);
    } else {
      // 옥타브 안내선
      float l = exp(-abs(vLocal.x) * 40.0) * act;
      float fade = smoothstep(uTop, uTop * 0.4, vWorldY) * smoothstep(0.0, 1.5, vWorldY);
      o = vec4(c * l * fade, 0.0);
    }
  }`;

  const PT_VS = `#version 300 es
  in vec3 iPos; in vec4 iColor; in float iSize;
  uniform mat4 uVP; uniform float uScale;
  out vec4 vColor;
  void main(){
    vec4 p = uVP * vec4(iPos, 1.0);
    gl_Position = p;
    gl_PointSize = max(1.0, iSize * uScale / p.w);
    vColor = iColor;
  }`;
  const PT_FS = `#version 300 es
  precision highp float;
  in vec4 vColor; out vec4 o;
  void main(){
    vec2 d = gl_PointCoord - 0.5;
    float r = dot(d, d) * 4.0;
    float I = exp(-r * 3.2) + exp(-r * 18.0) * 0.8;
    o = vec4(vColor.rgb * I * vColor.a, 0.0);
  }`;

  function compile(gl, vs, fs) {
    const make = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, vs)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, u, a: name => gl.getAttribLocation(p, name) };
  }

  // 정육면체(0..1) 꼭짓점과 법선
  function cubeData() {
    const f = [
      [[0, 1, 0], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]]],
      [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]],
      [[-1, 0, 0], [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]],
      [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
      [[0, 0, -1], [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]],
      [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
    ];
    const out = [];
    for (const [n, v] of f) for (const i of [0, 1, 2, 0, 2, 3]) out.push(...v[i], ...n);
    return new Float32Array(out);
  }

  // options.size = [가로, 세로]: 화면 크기 대신 고정 픽셀 크기로 그린다(영상 녹화용).
  function create(canvas, options = {}) {
    const fixedSize = Array.isArray(options.size) ? options.size : null;
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, premultipliedAlpha: true, powerPreference: "high-performance", preserveDrawingBuffer: Boolean(options.preserveDrawingBuffer) });
    if (!gl) return null;
    const bg = compile(gl, BG_VS, BG_FS);
    const box = compile(gl, BOX_VS, BOX_FS);
    const quad = compile(gl, QUAD_VS, QUAD_FS);
    const pts = compile(gl, PT_VS, PT_FS);

    // ---- 버퍼 ----
    const bgVao = gl.createVertexArray(); gl.bindVertexArray(bgVao);
    const bgBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(bg.a("aPos")); gl.vertexAttribPointer(bg.a("aPos"), 2, gl.FLOAT, false, 0, 0);

    const boxVao = gl.createVertexArray(); gl.bindVertexArray(boxVao);
    const cube = cubeData();
    const cubeBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuf); gl.bufferData(gl.ARRAY_BUFFER, cube, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(box.a("aPos")); gl.vertexAttribPointer(box.a("aPos"), 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(box.a("aNormal")); gl.vertexAttribPointer(box.a("aNormal"), 3, gl.FLOAT, false, 24, 12);
    const BOX_STRIDE = 13;
    const boxInst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, boxInst);
    [["iMin", 3, 0], ["iSize", 3, 3], ["iColor", 3, 6], ["iGlow", 4, 9]].forEach(([name, size, off]) => {
      const loc = box.a(name); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, BOX_STRIDE * 4, off * 4); gl.vertexAttribDivisor(loc, 1);
    });

    const quadVao = gl.createVertexArray(); gl.bindVertexArray(quadVao);
    const quadBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(quad.a("aPos")); gl.vertexAttribPointer(quad.a("aPos"), 2, gl.FLOAT, false, 0, 0);
    const QUAD_STRIDE = 12;
    const quadInst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quadInst);
    [["iRect", 0], ["iColor", 4], ["iParam", 8]].forEach(([name, off]) => {
      const loc = quad.a(name); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, QUAD_STRIDE * 4, off * 4); gl.vertexAttribDivisor(loc, 1);
    });

    const ptVao = gl.createVertexArray(); gl.bindVertexArray(ptVao);
    const PT_STRIDE = 8;
    const ptInst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ptInst);
    [["iPos", 3, 0], ["iColor", 4, 3], ["iSize", 1, 7]].forEach(([name, size, off]) => {
      const loc = pts.a(name); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, PT_STRIDE * 4, off * 4); gl.vertexAttribDivisor(loc, 1);
    });
    gl.bindVertexArray(null);

    // ---- 상태 ----
    let notes = [];          // { midi, start, end, part }
    let maxDur = 0;
    let lo = 21, hi = 108;   // 보여줄 건반 범위
    let keyX = new Map();    // midi -> { x, w, white }
    let nWhite = 52;
    let width = 1, height = 1, dpr = 1;
    // 화면 해상도 옵션: "auto"(원본에서 시작, 1초 평균 40fps 미만이면 단계적으로 낮추고 여유가 생기면 되돌림),
    // "native"(화면 픽셀 그대로), 2160·1440·1080·720(짧은 변 기준 상한). 낮춘 만큼 캔버스는 CSS로 늘려 보인다. 녹화(고정 크기)는 영향 없음.
    let resMode = "auto";
    let dynScale = 1, dynCeil = 1;
    const perf = { acc: 0, n: 0, good: 0, bad: 0, cool: 0, sinceRaise: 99, last: 0 };
    // 자동: 곡이 연주를 시작할 때마다 원본 해상도에서 다시 평가한다. 연주 중에만 재고(로딩·정지 중에는 재지 않음),
    // 40fps 아래로 떨어지면 낮추고, 여유가 생기면 원본까지 다시 올린다.
    function perfRestart() {
      perf.acc = 0; perf.n = 0; perf.good = 0; perf.bad = 0; perf.cool = 2; perf.sinceRaise = 99; perf.last = 0;
      if (dynScale !== 1 || dynCeil !== 1) { dynScale = 1; dynCeil = 1; layout(); }
    }
    function watchPerf(playing, time) {
      if (fixedSize || resMode !== "auto") return;
      const startNow = playing && (!perf.wasPlaying && time < 0.5 || perf.pending);
      perf.wasPlaying = playing;
      if (startNow) { perf.pending = false; perfRestart(); }
      if (!playing || (typeof document !== "undefined" && document.hidden)) { perf.last = 0; return; }
      const t = performance.now() / 1000, dt = perf.last ? t - perf.last : 0;
      perf.last = t;
      if (!(dt > 0) || dt > 2) return;              // 탭 전환 등으로 크게 멈춘 프레임은 빼고 잰다
      perf.acc += Math.min(dt, 0.2); perf.n++;      // 한 번 크게 멈춘 것만으로 해상도를 낮추지 않도록 상한을 둔다
      if (perf.acc < 1) return;
      const avg = perf.acc / perf.n;
      perf.acc = 0; perf.n = 0; perf.sinceRaise++;
      if (perf.cool > 0) { perf.cool--; return; }   // 해상도를 바꾼 직후(버퍼 재생성)는 건너뛴다
      if (avg > 0.025 && dynScale > 0.5) {
        // 잠깐 끊긴 것으로는 낮추지 않는다: 3초 연속 40fps 미만일 때만 한 단계 낮춘다
        perf.good = 0;
        if (++perf.bad >= 3) {
          if (perf.sinceRaise < 8) dynCeil = Math.max(0.5, dynScale * 0.8);   // 올렸다가 곧 다시 느려지면 그 아래로 고정
          dynScale = Math.max(0.5, dynScale * 0.8); perf.bad = 0; perf.cool = 2; layout();
        }
      } else if (avg < 0.0185 && dynScale < dynCeil) {
        if (++perf.good >= 6) { dynScale = Math.min(dynCeil, dynScale / 0.8); perf.good = 0; perf.cool = 2; perf.sinceRaise = 0; layout(); }
      } else perf.good = 0;
      if (!(avg > 0.025)) perf.bad = 0;
    }
    let vp = null, eye = [0, 0, 0], laneTop = 20, unitsPerSec = 8, tilt = [1, 0];
    let lookahead = 2.6;
    // 플레이 방식: "keys" = 위에서 떨어지는 노트, "stage" · "pianist" · "guitarist" · "organ" · "foto" · "electone" = 3D 장면(각각 별도 모듈)
    const STYLES = ["keys", "stage", "pianist", "guitarist", "organ", "foto", "electone"];
    let style = STYLES.includes(options.style) ? options.style : "keys";
    // 오케스트라 스테이지(stage.js): 같은 WebGL 컨텍스트를 나눠 쓴다. 처음 고를 때 만든다.
    let stageSys = null, rawNotes = [];
    function ensureStage() {
      if (stageSys || !window.MobiTheaterStage) return stageSys;
      stageSys = window.MobiTheaterStage.create(gl, { perspective, lookAt, mul, drawBackground });
      stageSys.setNotes(rawNotes);
      return stageSys;
    }
    // 1인칭 피아니스트(pianist.js): 같은 WebGL 컨텍스트를 나눠 쓴다. 처음 고를 때 만든다.
    let pianistSys = null;
    // 스트릿 오르간(organ.js): 같은 WebGL 컨텍스트를 나눠 쓴다. 처음 고를 때 만든다.
    let organSys = null;
    function ensureOrgan() {
      if (organSys || !window.MobiTheaterOrgan) return organSys;
      try { organSys = window.MobiTheaterOrgan.create(gl, { partColor: p => partColor(p) }); }
      catch (err) { console.error(err); organSys = null; return null; }
      organSys.setNotes(rawNotes);
      return organSys;
    }
    // 엘렉톤(electone.js): 같은 WebGL 컨텍스트를 나눠 쓴다. 처음 고를 때 만든다.
    let elecSys = null;
    function ensureElectone() {
      if (elecSys || !window.MobiTheaterElectone) return elecSys;
      try { elecSys = window.MobiTheaterElectone.create(gl, { partColor: p => partColor(p) }); }
      catch (err) { console.error(err); elecSys = null; return null; }
      elecSys.setNotes(rawNotes);
      return elecSys;
    }
    // 포토플레이어(fotoplayer.js): 같은 WebGL 컨텍스트를 나눠 쓴다. 처음 고를 때 만든다.
    let fotoSys = null;
    function ensureFoto() {
      if (fotoSys || !window.MobiTheaterFoto) return fotoSys;
      try { fotoSys = window.MobiTheaterFoto.create(gl, { partColor: p => partColor(p) }); }
      catch (err) { console.error(err); fotoSys = null; return null; }
      fotoSys.setNotes(rawNotes);
      return fotoSys;
    }
    // 1인칭 기타리스트(guitarist.js): 같은 WebGL 컨텍스트를 나눠 쓴다. 처음 고를 때 만든다.
    let guitarSys = null;
    function ensureGuitarist() {
      if (guitarSys || !window.MobiTheaterGuitarist) return guitarSys;
      try { guitarSys = window.MobiTheaterGuitarist.create(gl, { partColor: p => partColor(p) }); }
      catch (err) { console.error(err); guitarSys = null; return null; }
      guitarSys.setNotes(rawNotes);
      return guitarSys;
    }
    function ensurePianist() {
      if (pianistSys || !window.MobiTheaterPianist) return pianistSys;
      try { pianistSys = window.MobiTheaterPianist.create(gl, { partColor: p => partColor(p) }); }
      catch (err) { console.error(err); pianistSys = null; return null; }
      pianistSys.setNotes(rawNotes, pedalPlan);
      return pianistSys;
    }
    // 3D 장면 시점(마우스로 돌리기·확대): yaw/pitch는 라디안, zoom은 거리 배율
    const ORBIT_DEFAULT = { yaw: 0, pitch: 0, zoom: 1 };
    // 좌우 끌기 범위: 화면 각도가 정면(0) 기준 좌우 대칭이 되도록, 기본 시점이 비스듬한 장면은
    // (기본 yaw - 한계) ~ (기본 yaw + 한계)로 잡는다. 기본 yaw · 한계는 각 장면 파일의 카메라 값과 같아야 한다.
    const YAW_VIEW = { stage: [0, 1.4], pianist: [0, 0.65], guitarist: [0, 1.2], organ: [0.40, 1.4], foto: [0.18, 1.4], electone: [0.78, 1.6] };
    // 위아래 끌기 범위: 피아니스트는 위 35°·아래 15°, 기타리스트는 넥에서 관객석까지 고개를 든다
    const pitchRange = () => (style === "pianist" ? [-0.62, 0.55] : style === "guitarist" ? [-1.35, 0.45] : [-0.42, 0.94]);
    const clampOrbitYaw = (v) => { const [b, l] = YAW_VIEW[style] || [0, 1.4]; return Math.max(b - l, Math.min(b + l, v)); };

    // ---- 카메라 연출: "fixed" = 사용자가 정한 시점 그대로, "auto" = 곡 흐름에 맞춰 여러 각도로 천천히 옮겨 다닌다 ----
    // 3D 장면 모듈에는 viewOrbit을 넘긴다(모듈은 이 객체를 매 프레임 읽는다). 고정이면 orbit과 같고, 자동이면 연출 시점 + 사용자 조작.
    let camMode = "fixed";
    const viewOrbit = { yaw: 0, pitch: 0, zoom: 1 };
    // 장면별 시점 목록 [정면 기준 좌우 각(rad), 높이(+ 위에서), 거리 배율(작을수록 가까이)]. 첫 칸은 기본 시점.
    const SHOT_TABLE = {
      stage:    [[0, 0, 1], [0.70, 0.12, 0.80], [-0.70, 0.12, 0.80], [0.25, 0.45, 1.15], [-0.30, -0.12, 0.70], [0, 0.25, 0.75]],
      organ:    [[0.40, 0, 1], [-0.60, 0.10, 0.88], [0.95, 0.05, 0.85], [0, 0.38, 1.20], [0.20, -0.12, 0.80], [-0.25, 0.05, 0.82]],
      foto:     [[0.18, 0, 1], [0.80, 0.10, 0.75], [-0.80, 0.10, 0.75], [0, 0.32, 1.18], [0.30, -0.12, 0.66], [-0.40, 0, 0.68]],
      electone: [[0.78, 0, 1], [0, 0.10, 0.90], [1.30, 0.05, 0.80], [-0.70, 0.15, 0.82], [0.40, 0.35, 1.15], [0.95, -0.10, 0.68]],
      // 자동 시점은 건반 · 손 위주(발아래 페달은 손으로 고개를 내려야 보인다)
      pianist:  [[0, 0, 1], [-0.30, -0.10, 0.92], [0.30, -0.10, 0.92], [0, -0.30, 1.15], [-0.15, 0.12, 0.85]],
      // 기타리스트: 넥을 보다가 가끔 고개를 들어 관객석을 본다(높이 -0.95 ~ -1.05)
      guitarist: [[0, 0, 1], [0.20, -0.95, 1], [-0.25, 0.10, 0.88], [-0.45, -1.05, 1], [0.15, -0.18, 1.1], [0.35, 0.05, 0.9]],
    };
    const SHOT_MIN = 6, SHOT_MAX = 10, SHOT_MOVE = 1.8;   // 한 시점 6~10초, 옮겨 가는 데 1.8초
    let shotCuts = [0];
    // 시점을 바꿀 때: 앞 시점에서 6~10초 사이 중 화음이 가장 두꺼운(가장 많은 음이 함께 시작하는) 순간. 없으면 8초마다.
    function buildShotCuts(notes) {
      shotCuts = [0];
      if (!notes.length) return;
      const end = notes.reduce((m, n) => Math.max(m, n.end), 0);
      const onset = new Map();
      for (const n of notes) { const k = Math.round(n.start * 20) / 20; onset.set(k, (onset.get(k) || 0) + 1); }
      const list = [...onset].sort((a, b) => a[0] - b[0]);
      let t = 0;
      for (let guard = 0; guard < 2000; guard++) {
        if (t + SHOT_MIN >= end - 3) break;
        let best = null;
        for (const [time, count] of list) {
          if (time < t + SHOT_MIN) continue;
          if (time > t + SHOT_MAX) break;
          if (!best || count > best[1] || (count === best[1] && Math.abs(time - t - 8) < Math.abs(best[0] - t - 8))) best = [time, count];
        }
        t = best ? best[0] : t + 8;
        shotCuts.push(t);
      }
    }
    // k번째 시점이 쓸 목록 칸: 첫 시점은 기본 시점, 그다음은 바로 앞과 겹치지 않게 정해진 순서로 고른다(녹화마다 같다).
    function shotSlot(k, n) {
      if (k <= 0 || n < 2) return 0;
      const prev = shotSlot(k - 1, n);
      let h = Math.imul(k + 7, 2654435761) >>> 0;
      const pick = 1 + (h % (n - 1));
      return pick === prev ? (pick % (n - 1)) + 1 : pick;
    }
    function shotPose(k, p) {
      const table = SHOT_TABLE[style];
      const [yaw, pitch, zoom] = table[shotSlot(k, table.length)];
      const dir = k % 2 ? 1 : -1;
      return [yaw + dir * 0.06 * (p - 0.5), pitch, zoom * (1 - 0.05 * p)];   // 한 시점 안에서도 살짝 돌며 다가간다
    }
    const smoother = x => x * x * x * (x * (x * 6 - 15) + 10);
    function updateAutoCamera(time) {
      const table = SHOT_TABLE[style];
      if (!table) { Object.assign(viewOrbit, orbit); return; }
      const t = Math.max(0, Number(time) || 0);
      let lo = 0, hi = shotCuts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (shotCuts[mid] <= t) lo = mid; else hi = mid - 1; }
      const k = lo, start = shotCuts[k], next = shotCuts[k + 1] ?? start + SHOT_MAX;
      const p = Math.max(0, Math.min(1, (t - start) / Math.max(1, next - start)));
      let pose = shotPose(k, p);
      if (k > 0 && t - start < SHOT_MOVE) {
        const from = shotPose(k - 1, 1), e = smoother((t - start) / SHOT_MOVE);
        pose = pose.map((v, i) => from[i] + (v - from[i]) * e);
      }
      const base = (YAW_VIEW[style] || [0])[0];
      const shotYaw = style === "stage" ? pose[0] : base - pose[0];   // 오케스트라만 orbit.yaw가 곧 화면 각, 나머지는 기본 각 - orbit.yaw
      const [pMin, pMax] = pitchRange();
      viewOrbit.yaw = clampOrbitYaw(shotYaw + (orbit.yaw || 0));
      viewOrbit.pitch = Math.max(pMin, Math.min(pMax, pose[1] + (orbit.pitch || 0)));
      viewOrbit.zoom = Math.max(0.35, Math.min(2.6, pose[2] * (orbit.zoom || 1)));
    }
    let orbit = { ...ORBIT_DEFAULT };
    let keyData = new Float32Array(0);
    let quadData = new Float32Array(QUAD_STRIDE * 4096);
    const ptData = new Float32Array(PT_STRIDE * MAX_PARTICLES);
    const particles = [];
    const partColor = part => PALETTE_RGB[((part % PALETTE_RGB.length) + PALETTE_RGB.length) % PALETTE_RGB.length];
    let prevTime = null, energy = 0, accent = [0.3, 0.55, 1.0];
    const keyPress = new Map(); // midi -> {amount, color}

    function buildKeys() {
      keyX = new Map(); let w = 0;
      for (let m = lo; m <= hi; m++) {
        if (isWhite(m)) { keyX.set(m, { x: w + 0.5, w: 1, white: true }); w++; }
      }
      nWhite = Math.max(1, w);
      for (let m = lo; m <= hi; m++) {
        if (isWhite(m)) continue;
        const left = keyX.get(m - 1);
        const bx = left ? left.x + 0.5 + (BLACK_SHIFT[((m % 12) + 12) % 12] || 0) : 0;
        keyX.set(m, { x: bx, w: BLACK_W, white: false });
      }
      layout();
    }

    let fullKeys = false, rangeMin = NaN, rangeMax = NaN;
    // 건반 범위: 기본은 곡에 쓰인 음역에 맞춰 좁히고, fullKeys면 88건반(A0~C8) 전체를 보여 준다.
    function setRange(minMidi, maxMidi) {
      rangeMin = minMidi; rangeMax = maxMidi;
      if (fullKeys) { lo = 21; hi = 108; buildKeys(); return; }
      let a = Number.isFinite(minMidi) ? minMidi - 2 : 21, b = Number.isFinite(maxMidi) ? maxMidi + 2 : 108;
      const minSpan = 36;
      if (b - a < minSpan) { const c = (a + b) / 2; a = Math.round(c - minSpan / 2); b = a + minSpan; }
      a = Math.max(21, a); b = Math.min(108, b);
      while (a > 21 && !isWhite(a)) a--;
      while (b < 108 && !isWhite(b)) b++;
      lo = a; hi = b; buildKeys();
    }

    // pedals: 파일의 페달 기록({ sustain, sostenuto, soft }) 또는 null(페달 지시가 없으면 연주 규칙으로 정한다).
    // end = 소리 끝(빛 효과), keyEnd = 건반을 뗀 시각(건반 눌림). 그 사이는 페달이 소리를 잇는다.
    let pedalPlan = { source: "none", sustain: [], sostenuto: [], soft: [] };
    function setNotes(list, pedals = null) {
      notes = (Array.isArray(list) ? list : []).map(n => {
        const end = n.start + Math.max(0.03, n.durationSec || 0.03);
        const keyEnd = n.keyDurationSec > 0 ? Math.min(end, n.start + Math.max(0.01, n.keyDurationSec)) : undefined;
        return { midi: n.midi, start: n.start, end, ...(keyEnd != null ? { keyEnd } : {}), part: n.part | 0, preset: n.preset | 0, vol: n.volume, drum: Boolean(n.drum) };
      })
        .filter(n => Number.isFinite(n.start) && Number.isFinite(n.midi))
        .sort((a, b) => a.start - b.start || a.midi - b.midi);
      pedalPlan = window.MobiTheaterPedal ? window.MobiTheaterPedal.plan(notes, pedals) : pedalPlan;
      for (const n of notes) if (!(n.keyEnd > n.start)) n.keyEnd = n.end;
      maxDur = notes.reduce((m, n) => Math.max(m, n.end - n.start), 0);
      let mn = Infinity, mx = -Infinity;
      for (const n of notes) { if (n.midi < mn) mn = n.midi; if (n.midi > mx) mx = n.midi; }
      rawNotes = notes;
      buildShotCuts(notes);
      stageSys?.setNotes(notes);
      pianistSys?.setNotes(notes, pedalPlan);
      guitarSys?.setNotes(notes);
      organSys?.setNotes(notes);
      fotoSys?.setNotes(notes);
      elecSys?.setNotes(notes);
      setRange(notes.length ? mn : NaN, notes.length ? mx : NaN);
      particles.length = 0; keyPress.clear(); prevTime = null;
      perf.pending = true;   // 새 곡: 연주를 시작하면 해상도를 다시 평가한다
    }

    function layout() {
      if (fixedSize) { dpr = 1; width = Math.max(1, fixedSize[0] | 0); height = Math.max(1, fixedSize[1] | 0); }
      else {
        const cw = canvas.clientWidth || 1, ch = canvas.clientHeight || 1;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cap = Number(resMode);
        if (cap > 0) { const short = Math.min(cw, ch) * dpr; if (short > cap) dpr *= cap / short; }
        else if (resMode === "auto") dpr *= dynScale;
        width = Math.max(1, Math.round(cw * dpr)); height = Math.max(1, Math.round(ch * dpr));
      }
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const aspect = width / height;
      if (camMode !== "auto") Object.assign(viewOrbit, orbit);
      if (style === "stage") { if (ensureStage()) stageSys.layout(width, height, viewOrbit); vp = vp || I_VP; return; }
      if (style === "pianist") { if (ensurePianist()) pianistSys.layout(width, height, viewOrbit); vp = vp || I_VP; return; }
      if (style === "guitarist") { if (ensureGuitarist()) guitarSys.layout(width, height, viewOrbit); vp = vp || I_VP; return; }
      if (style === "organ") { if (ensureOrgan()) organSys.layout(width, height, viewOrbit); vp = vp || I_VP; return; }
      if (style === "foto") { if (ensureFoto()) fotoSys.layout(width, height, viewOrbit); vp = vp || I_VP; return; }
      if (style === "electone") { if (ensureElectone()) elecSys.layout(width, height, viewOrbit); vp = vp || I_VP; return; }
      const fov = 30 * Math.PI / 180;
      const cx = nWhite / 2;
      const elev = 26 * Math.PI / 180;
      tilt = [Math.cos(elev), Math.sin(elev)];
      const proj = perspective(fov, aspect, 0.3, 2000);
      const hitNdc = aspect < 1 ? -0.42 : -0.34;
      // 판정선(y=0)이 화면 아래쪽 정해진 높이에 오도록 바라보는 점의 높이를 찾는다.
      const solveTy = dist => {
        let loY = -60, hiY = 200, ty = 0;
        for (let i = 0; i < 36; i++) {
          ty = (loY + hiY) / 2;
          const e = [cx, ty + dist * Math.sin(elev), dist * Math.cos(elev)];
          const m = mul(proj, lookAt(e, [cx, ty, 0], [0, 1, 0]));
          if (project(m, cx, 0, NOTE_Z)[1] > hitNdc) loY = ty; else hiY = ty;
        }
        return ty;
      };
      // 건반 앞쪽 끝(카메라에 가장 가까워 가장 넓게 보이는 곳)까지 화면 폭에 들어오도록 거리를 찾는다.
      let dLo = 2, dHi = 2000, dist = 50, ty = 0;
      for (let i = 0; i < 30; i++) {
        dist = (dLo + dHi) / 2; ty = solveTy(dist);
        const e = [cx, ty + dist * Math.sin(elev), dist * Math.cos(elev)];
        const m = mul(proj, lookAt(e, [cx, ty, 0], [0, 1, 0]));
        if (project(m, -0.35, 0, WHITE_LEN)[0] < -0.985) dLo = dist; else dHi = dist;
      }
      dist = dHi; ty = solveTy(dist);
      eye = [cx, ty + dist * Math.sin(elev), dist * Math.cos(elev)];
      vp = mul(proj, lookAt(eye, [cx, ty, 0], [0, 1, 0]));
      // 화면 맨 위가 노트 평면의 어느 높이인지 찾는다(그 높이에 도착 lookahead초 전 노트가 나타난다).
      let a = 0, b = 400;
      for (let i = 0; i < 40; i++) { const mid = (a + b) / 2; if (project(vp, cx, mid * tilt[0], NOTE_Z - mid * tilt[1])[1] < 1.02) a = mid; else b = mid; }
      laneTop = a;
      unitsPerSec = laneTop / lookahead;
    }

    function spawn(x, color, count, strong) {
      for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
        particles.push({
          x: x + (Math.random() - 0.5) * 0.7, y: 0.05, z: NOTE_Z + 0.05 + Math.random() * 0.4,
          vx: (Math.random() - 0.5) * (strong ? 3.2 : 1.4), vy: 1.5 + Math.random() * (strong ? 6 : 3.5), vz: (Math.random() - 0.2) * 1.2,
          life: 0, max: 0.45 + Math.random() * (strong ? 0.9 : 0.6), size: 0.2 + Math.random() * (strong ? 0.5 : 0.3), c: color,
        });
      }
    }

    function firstIndexFrom(t) {
      let a = 0, b = notes.length;
      while (a < b) { const m = (a + b) >> 1; if (notes[m].start < t) a = m + 1; else b = m; }
      return a;
    }

    function pushQuad(i, x0, y0, x1, y1, c, act, mode, margin, zOff) {
      const need = (i + 1) * QUAD_STRIDE;
      if (need > quadData.length) { const n = new Float32Array(quadData.length * 2); n.set(quadData); quadData = n; }
      const o = i * QUAD_STRIDE;
      quadData[o] = x0; quadData[o + 1] = y0; quadData[o + 2] = x1; quadData[o + 3] = y1;
      quadData[o + 4] = c[0]; quadData[o + 5] = c[1]; quadData[o + 6] = c[2]; quadData[o + 7] = act;
      quadData[o + 8] = mode; quadData[o + 9] = margin; quadData[o + 10] = 0; quadData[o + 11] = zOff || 0;
    }

    // clock = { now, dt }: 녹화할 때는 실제 시계 대신 프레임 시간으로 움직인다(입자·눌림·배경이 프레임마다 일정하게).
    function render(time, playing, clock) {
      if (!vp) layout();
      if (!clock) watchPerf(playing, time);
      const now = clock ? clock.now : performance.now() / 1000;
      const dt = prevTime == null ? 0 : Math.max(-1, Math.min(0.1, time - prevTime));
      const realDt = clock ? clock.dt : Math.min(0.05, render._last ? now - render._last : 0.016);
      render._last = now;
      const jumped = prevTime != null && (time < prevTime - 0.001 || time > prevTime + 0.25);
      const t0 = prevTime == null || jumped ? time : prevTime;
      if (camMode === "auto" && style !== "keys") {
        updateAutoCamera(time);
        if (style === "stage" && stageSys) stageSys.layout(width, height, viewOrbit);   // 오케스트라는 시점을 layout에서만 읽는다
      }
      if (style === "stage" && ensureStage()) { stageSys.render(time, playing, now, realDt, jumped, t0); prevTime = time; return; }
      if (style === "pianist" && ensurePianist()) { pianistSys.render(time, playing, now, realDt, jumped, t0); prevTime = time; return; }
      if (style === "guitarist" && ensureGuitarist()) { guitarSys.render(time, playing, now, realDt, jumped, t0); prevTime = time; return; }
      if (style === "organ" && ensureOrgan()) { organSys.render(time, playing, now, realDt, jumped, t0); prevTime = time; return; }
      if (style === "foto" && ensureFoto()) { fotoSys.render(time, playing, now, realDt, jumped, t0); prevTime = time; return; }
      if (style === "electone" && ensureElectone()) { elecSys.render(time, playing, now, realDt, jumped, t0); prevTime = time; return; }

      // ---- 노트 · 눌린 건반 ----
      let qi = 0;
      const active = new Map(), sounding = new Map();
      const from = firstIndexFrom(time - maxDur - 0.05);
      const until = time + lookahead + 0.2;
      // 옥타브 안내선(C 건반 왼쪽 경계)
      for (let m = lo; m <= hi; m++) {
        if (m % 12 !== 0) continue;
        const k = keyX.get(m); if (!k) continue;
        pushQuad(qi++, k.x - 0.5, 0, k.x - 0.5, laneTop, [0.55, 0.65, 1.0], 0.12, 3, 0.05, -0.02);
      }
      for (let i = from; i < notes.length; i++) {
        const n = notes[i];
        if (n.start > until) break;
        if (n.end < time) continue;
        const k = keyX.get(n.midi); if (!k) continue;
        const c = partColor(n.part);
        // on = 소리가 나는 중(빛), down = 건반이 눌린 중(손가락). 건반을 뗀 뒤에도 페달로 소리가 날 수 있다.
        const on = n.start <= time && n.end > time;
        const down = n.start <= time && n.keyEnd > time;
        if (on) {
          const cur = sounding.get(n.midi);
          if (!cur || cur.start < n.start) sounding.set(n.midi, { color: c, start: n.start, x: k.x, white: k.white });
          // 이번 프레임에 막 시작한 노트는 불꽃이 튄다
          if (playing && !jumped && n.start > t0 && n.start <= time) spawn(k.x, c, k.white ? 16 : 12, true);
        }
        if (down) {
          const cur = active.get(n.midi);
          if (!cur || cur.start < n.start) active.set(n.midi, { color: c, start: n.start, x: k.x, white: k.white });
        }
        const nw = k.white ? 0.84 : 0.56;
        const y0 = (n.start - time) * unitsPerSec;
        // 건반을 누르는 부분은 굵게, 페달로만 울리는 꼬리는 가늘게 그린다.
        const keyY = (n.keyEnd - time) * unitsPerSec;
        const tail = n.end - n.keyEnd > 0.02;
        // 같은 음이 붙어 이어질 때 한 줄로 보이지 않게 끝을 살짝 띄운다.
        const y1 = tail ? Math.max(y0 + 0.08, keyY) : Math.max(y0 + 0.08, (n.end - time) * unitsPerSec - Math.min(0.14, (n.end - n.start) * unitsPerSec * 0.18));
        pushQuad(qi++, k.x - nw / 2, y0, k.x + nw / 2, y1, c, down ? 1 : 0, 0, 0.55, k.white ? 0 : 0.03);
        if (tail) {
          const tw = nw * 0.34;
          const ty1 = Math.max(y1 + 0.04, (n.end - time) * unitsPerSec - Math.min(0.14, (n.end - n.start) * unitsPerSec * 0.18));
          pushQuad(qi++, k.x - tw / 2, y1, k.x + tw / 2, ty1, c, on && !down ? 0.7 : 0.25, 0, 0.45, k.white ? 0 : 0.03);
        }
      }
      // 판정선
      pushQuad(qi++, 0, -0.01, nWhite, 0.01, [1.0, 0.45, 0.28], 1.1, 2, 0.35, 0.02);

      // 눌림 정도를 부드럽게 따라간다
      // a = 건반 눌림(손가락), s = 소리(빛기둥 · 번짐 · 불티). 둘을 따로 부드럽게 따라간다.
      for (const [m, info] of sounding) {
        const p = keyPress.get(m) || { a: 0, s: 0, c: info.color };
        p.c = info.color; keyPress.set(m, p);
      }
      for (const [m, info] of active) {
        const p = keyPress.get(m) || { a: 0, s: 0, c: info.color };
        p.c = info.color; keyPress.set(m, p);
      }
      let sumEnergy = 0;
      for (const [m, p] of keyPress) {
        const pressT = active.has(m) ? 1 : 0, soundT = sounding.has(m) ? 1 : 0;
        p.a += (pressT - p.a) * Math.min(1, realDt * (pressT ? 30 : 9));
        p.s = (p.s || 0) + (soundT - (p.s || 0)) * Math.min(1, realDt * (soundT ? 30 : 9));
        if (!pressT && !soundT && p.a < 0.01 && p.s < 0.01) { keyPress.delete(m); continue; }
        sumEnergy += p.s;
        const k = keyX.get(m); if (!k) continue;
        // 빛기둥(소리가 나는 동안)
        const bw = k.white ? 0.9 : 0.62;
        pushQuad(qi++, k.x - bw / 2, 0, k.x + bw / 2, 3.4, p.c, p.s, 1, 0.5, 0.06);
        if (playing && soundT && Math.random() < realDt * 26) spawn(k.x, p.c, 1, false);
      }
      // 맞닿는 곳의 빛은 건반 위로도 번져야 하므로 깊이 검사 없이 맨 마지막에 따로 그린다.
      const flareStart = qi;
      for (const [m, p] of keyPress) {
        const k = keyX.get(m); if (!k || p.s < 0.02) continue;
        const fw = k.white ? 2.4 : 2.0;
        pushQuad(qi++, k.x - fw, -1.1, k.x + fw, 1.5, p.c, p.s, 4, 0, 0.3);
      }
      energy += (Math.min(1, sumEnergy / 6) - energy) * Math.min(1, realDt * 3);
      if (sounding.size) {
        let r = 0, g = 0, b = 0;
        for (const v of sounding.values()) { r += v.color[0]; g += v.color[1]; b += v.color[2]; }
        const s = 1 / sounding.size;
        accent = accent.map((v, i) => v + ([r, g, b][i] * s - v) * Math.min(1, realDt * 2));
      }

      // ---- 건반 상자 ----
      const keys = [];
      const pushBox = (x0, y0, z0, w, h, d, col, glow, press) => keys.push(x0, y0, z0, w, h, d, col[0], col[1], col[2], glow[0], glow[1], glow[2], press);
      const none = [0, 0, 0];
      // 건반 몸통(받침)과 뒤쪽 펠트 띠
      pushBox(-0.25, -WHITE_H - 0.55, -0.6, nWhite + 0.5, 0.55, WHITE_LEN + 0.9, [0.035, 0.035, 0.045], none, 0);
      pushBox(-0.25, -WHITE_H, -0.62, nWhite + 0.5, WHITE_H + 0.16, 0.42, [0.05, 0.05, 0.06], none, 0);
      pushBox(-0.25, -0.02, -0.24, nWhite + 0.5, 0.07, 0.24, [0.42, 0.04, 0.06], none, 0);
      for (const [m, k] of keyX) {
        const p = keyPress.get(m);
        const press = p ? p.a : 0, glow = p ? p.c : none;
        if (k.white) pushBox(k.x - 0.47, -WHITE_H, 0, 0.94, WHITE_H, WHITE_LEN, [0.9, 0.9, 0.92], glow, press);
      }
      for (const [m, k] of keyX) {
        const p = keyPress.get(m);
        const press = p ? p.a : 0, glow = p ? p.c : none;
        if (!k.white) pushBox(k.x - BLACK_W / 2, 0, 0, BLACK_W, BLACK_H * 0.62, BLACK_LEN, [0.035, 0.035, 0.045], glow, press);
      }
      if (keyData.length < keys.length) keyData = new Float32Array(keys.length * 2);
      keyData.set(keys);

      // ---- 입자 ----
      let pc = 0;
      for (let i = particles.length - 1; i >= 0; i--) {
        const q = particles[i];
        q.life += realDt;
        if (q.life >= q.max) { particles.splice(i, 1); continue; }
        q.vy -= 3.2 * realDt; q.vx *= 0.985; q.x += q.vx * realDt; q.y += q.vy * realDt; q.z += q.vz * realDt;
        const k = 1 - q.life / q.max;
        const o = pc * PT_STRIDE;
        ptData[o] = q.x; ptData[o + 1] = q.y; ptData[o + 2] = q.z;
        ptData[o + 3] = Math.min(1, q.c[0] * 0.8 + 0.25); ptData[o + 4] = Math.min(1, q.c[1] * 0.8 + 0.25); ptData[o + 5] = Math.min(1, q.c[2] * 0.8 + 0.25);
        ptData[o + 6] = k * k; ptData[o + 7] = q.size * (0.6 + 0.4 * k);
        pc++;
      }
      prevTime = time;

      // ---- 그리기 ----
      gl.viewport(0, 0, width, height);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.useProgram(bg.p);
      gl.uniform1f(bg.u.uTime, now); gl.uniform2f(bg.u.uRes, width, height);
      gl.uniform3f(bg.u.uAccent, accent[0], accent[1], accent[2]); gl.uniform1f(bg.u.uEnergy, energy);
      gl.bindVertexArray(bgVao); gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      gl.useProgram(box.p);
      gl.uniformMatrix4fv(box.u.uVP, false, vp); gl.uniform3f(box.u.uEye, eye[0], eye[1], eye[2]);
      gl.bindVertexArray(boxVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, boxInst); gl.bufferData(gl.ARRAY_BUFFER, keyData.subarray(0, keys.length), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, keys.length / BOX_STRIDE);

      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.useProgram(quad.p);
      gl.uniformMatrix4fv(quad.u.uVP, false, vp);
      gl.uniform3f(quad.u.uOrigin, 0, 0, NOTE_Z); gl.uniform3f(quad.u.uAxisU, 1, 0, 0); gl.uniform3f(quad.u.uAxisV, 0, tilt[0], -tilt[1]); gl.uniform3f(quad.u.uAxisN, 0, 0, 1);
      gl.uniform1f(quad.u.uTop, laneTop); gl.uniform1f(quad.u.uTime, now);
      gl.bindVertexArray(quadVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadInst); gl.bufferData(gl.ARRAY_BUFFER, quadData.subarray(0, flareStart * QUAD_STRIDE), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, flareStart);
      if (qi > flareStart) {
        gl.disable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE);
        gl.bufferData(gl.ARRAY_BUFFER, quadData.subarray(flareStart * QUAD_STRIDE, qi * QUAD_STRIDE), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, qi - flareStart);
        gl.enable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }

      if (pc) {
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(pts.p);
        gl.uniformMatrix4fv(pts.u.uVP, false, vp); gl.uniform1f(pts.u.uScale, height * 1.1);
        gl.bindVertexArray(ptVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, ptInst); gl.bufferData(gl.ARRAY_BUFFER, ptData.subarray(0, pc * PT_STRIDE), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.POINTS, 0, 1, pc);
      }
      gl.depthMask(true);
      gl.bindVertexArray(null);
    }

    // 배경(공용): 스테이지도 같은 은은한 배경을 쓴다.
    function drawBackground(now, acc, en) {
      gl.viewport(0, 0, width, height);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.useProgram(bg.p);
      gl.uniform1f(bg.u.uTime, now); gl.uniform2f(bg.u.uRes, width, height);
      gl.uniform3f(bg.u.uAccent, acc[0], acc[1], acc[2]); gl.uniform1f(bg.u.uEnergy, en);
      gl.bindVertexArray(bgVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const I_VP = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

    buildKeys();
    return {
      setNotes,
      render,
      resize: layout,
      setResolution(mode) {
        const v = ["auto", "native", "2160", "1440", "1080", "720"].includes(String(mode)) ? String(mode) : "auto";
        if (v === resMode) return;
        resMode = v; dynScale = 1; dynCeil = 1; perf.acc = 0; perf.n = 0; perf.good = 0; perf.bad = 0; perf.cool = 2; perf.last = 0; perf.sinceRaise = 99;
        layout();
      },
      dispose() { try { gl.getExtension("WEBGL_lose_context")?.loseContext(); } catch (_) {} },
      setStyle(next) { const v = STYLES.includes(next) ? next : "keys"; if (v === style) return; style = v; orbit = { ...ORBIT_DEFAULT }; keyPress.clear(); particles.length = 0; layout(); },
      get style() { return style; },
      // 3D 장면 시점: 끌기(dx, dy 픽셀)로 돌리고, 배율로 확대·축소한다.
      orbitBy(dx, dy) {
        if (style === "keys") return;
        // 1인칭 피아니스트: 고개를 천천히 돌리듯 덜 민감하게, 좌우 약 37°, 위 35°·아래 15°까지
        const fp = style === "pianist" || style === "guitarist", [pMin, pMax] = pitchRange();
        orbit.yaw -= dx * (fp ? 0.003 : 0.005); orbit.pitch += dy * (fp ? 0.0025 : 0.004);
        orbit.yaw = clampOrbitYaw(orbit.yaw);
        orbit.pitch = Math.max(pMin, Math.min(pMax, orbit.pitch));
        layout();
      },
      zoomBy(f) { if (style === "keys") return; orbit.zoom = Math.max(0.35, Math.min(2.6, orbit.zoom * f)); layout(); },
      resetView() { orbit = { ...ORBIT_DEFAULT }; layout(); },
      getOrbit: () => ({ ...orbit }),
      setCameraMode(m) { camMode = m === "auto" ? "auto" : "fixed"; Object.assign(viewOrbit, orbit); layout(); },
      getCameraMode: () => camMode,
      setOrbit(o) { if (o && typeof o === "object") { orbit = { yaw: clampOrbitYaw(Number(o.yaw) || 0), pitch: Number(o.pitch) || 0, zoom: Number(o.zoom) || 1 }; layout(); } },
      setFullKeyboard(on) { const v = Boolean(on); if (v === fullKeys) return; fullKeys = v; setRange(rangeMin, rangeMax); keyPress.clear(); },
      setLookahead(sec) { lookahead = Math.max(0.8, Math.min(8, Number(sec) || 2.6)); layout(); },
      partColor: part => { const c = partColor(part); return `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`; },
      get range() { return { lo, hi }; },
    };
  }

  window.MobiTheaterRenderer = Object.freeze({ create, PALETTE });
})();
