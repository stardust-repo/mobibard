/* Player — 가로 피아노롤 · 트랙바 · 악기 노트 배치
 *
 * 1. 파일 재생 영역의 세로(떨어지는) 피아노롤과 기존 트랙바 대신,
 *    시간이 왼쪽→오른쪽으로 흐르는 가로 피아노롤과 에디터 같은 트랙바(전체 보기 + 마디 눈금자)를 그린다.
 *    확대·축소(버튼, Ctrl+휠), 끌어서 옮기기, 눈금자 클릭으로 재생 위치 이동, 템포 깃발 클릭으로 템포 수정.
 * 2. 노트를 클릭하면 소리 > 악기 탭으로 가서 그 노트의 악기 항목을 반짝여 보여 준다.
 *    도구의 "빠진 노트 보기"를 켜면 원본에는 있지만 채널에 들어가지 못한 노트도 반투명하게 보이고, 누르면 그 악기로 간다.
 * 3. 소리 > 악기의 각 악기 항목에 그 악기의 노트 배치를 한 줄로 그린다(노트 > 트랙 > 자르기 구간만).
 *
 * 재생 상태·노트·템포는 app.js의 window.__mobibardV2Bridge로 읽는다.
 */
(() => {
  "use strict";

  const GHOST_KEY = "mobibard-player-v2-roll-ghost";
  const OV_TIME_H = 15; // 트랙바 아래쪽 시간 눈금 줄 높이
  const ZOOM_KEY = "mobibard-player-v2-roll-zoom";
  const RULER_H = 24;
  const GUTTER = 17;   // "C6" 두 글자만 들어가는 폭    // 왼쪽 음 이름(C4 …) 칸. 노트는 이 오른쪽부터 그린다.
  const MIN_PPS = 4;
  const MAX_PPS = 640;
  const DEFAULT_PPS = 60;
  const PLAYHEAD_RATIO = 0.25;

  const TEXT = {
    ko: { ghost: "채널에 들어가지 못한 노트 보기 (누르면 그 악기로 이동)", ghostNoData: "이 곡은 원본 노트 자료가 없어 빠진 노트를 볼 수 없습니다", ghostNote: "채널에 들어가지 못한 노트", ghostNone: "빠진 노트가 없습니다", barLabel: "{0}마디", menuTempo: "템포 수정 · {0} ({1}마디부터)", menuTempoAdd: "여기에 템포 추가 ({0}마디)", menuTempoDelete: "템포 삭제 · {0} ({1}마디)", menuPlayHere: "여기부터 재생 ({0})", laneClick: "누르면 이 위치부터 이 악기를 들어 봅니다", zoomIn: "확대", zoomOut: "축소", fit: "전체 보기", tempo: "템포 {0} · 눌러서 수정 · 우클릭: 추가·삭제", empty: "재생할 노트가 없습니다", noInst: "이 노트의 악기를 찾지 못했습니다", overview: "트랙바: 누르거나 끌면 그 위치로 재생 위치가 옮겨집니다", ruler: "눈금자를 누르거나 끌면 재생 위치가 바뀝니다" },
    en: { ghost: "Show notes left out of the channels (click one to go to its instrument)", ghostNoData: "No source note data, so left-out notes can't be shown", ghostNote: "Not in any channel", ghostNone: "No notes were left out", barLabel: "bar {0}", menuTempo: "Edit tempo · {0} (from bar {1})", menuTempoAdd: "Add tempo here (bar {0})", menuTempoDelete: "Delete tempo · {0} (bar {1})", menuPlayHere: "Play from here ({0})", laneClick: "Click to hear this instrument from here", zoomIn: "Zoom in", zoomOut: "Zoom out", fit: "Fit all", tempo: "Tempo {0} · click to edit · right-click: add/delete", empty: "No notes to play", noInst: "Couldn't find this note's instrument", overview: "Track bar: click or drag to move the playhead", ruler: "Click or drag the ruler to move the playhead" },
    ja: { ghost: "チャンネルに入らなかったノートを表示（クリックでその楽器へ移動）", ghostNoData: "元のノート情報がないため、入らなかったノートを表示できません", ghostNote: "チャンネルに入っていないノート", ghostNone: "入らなかったノートはありません", barLabel: "{0}小節", menuTempo: "テンポ編集 · {0}（{1}小節から）", menuTempoAdd: "ここにテンポ追加（{0}小節）", menuTempoDelete: "テンポ削除 · {0}（{1}小節）", menuPlayHere: "ここから再生（{0}）", laneClick: "クリックでこの位置からこの楽器を試聴", zoomIn: "拡大", zoomOut: "縮小", fit: "全体表示", tempo: "テンポ {0} · クリックで編集 · 右クリック：追加・削除", empty: "再生するノートがありません", noInst: "このノートの楽器が見つかりません", overview: "トラックバー：クリック・ドラッグで再生位置を移動", ruler: "目盛りをクリック・ドラッグで再生位置を移動" },
    "zh-CN": { ghost: "显示未放入声道的音符（点击可跳到对应乐器）", ghostNoData: "没有原始音符数据，无法显示未放入的音符", ghostNote: "未放入声道的音符", ghostNone: "没有遗漏的音符", barLabel: "第 {0} 小节", menuTempo: "修改速度 · {0}（第 {1} 小节起）", menuTempoAdd: "在此添加速度（第 {0} 小节）", menuTempoDelete: "删除速度 · {0}（第 {1} 小节）", menuPlayHere: "从这里播放（{0}）", laneClick: "点击从此处试听该乐器", zoomIn: "放大", zoomOut: "缩小", fit: "显示全部", tempo: "速度 {0} · 点击修改 · 右键：添加/删除", empty: "没有可播放的音符", noInst: "找不到此音符的乐器", overview: "进度条：点击或拖动以移动播放位置", ruler: "点击或拖动标尺以移动播放位置" },
    "zh-TW": { ghost: "顯示未放入聲道的音符（點擊可跳到對應樂器）", ghostNoData: "沒有原始音符資料，無法顯示未放入的音符", ghostNote: "未放入聲道的音符", ghostNone: "沒有遺漏的音符", barLabel: "第 {0} 小節", menuTempo: "修改速度 · {0}（第 {1} 小節起）", menuTempoAdd: "在此新增速度（第 {0} 小節）", menuTempoDelete: "刪除速度 · {0}（第 {1} 小節）", menuPlayHere: "從這裡播放（{0}）", laneClick: "點擊從此處試聽該樂器", zoomIn: "放大", zoomOut: "縮小", fit: "顯示全部", tempo: "速度 {0} · 點擊修改 · 右鍵：新增/刪除", empty: "沒有可播放的音符", noInst: "找不到此音符的樂器", overview: "進度條：點擊或拖曳以移動播放位置", ruler: "點擊或拖曳標尺以移動播放位置" },
  };
  function tr(key, args) {
    const lang = String(document.documentElement.lang || "ko");
    const pack = TEXT[lang] || TEXT[lang.split("-")[0]] || TEXT.en;
    let s = pack[key] ?? TEXT.en[key] ?? key;
    (args || []).forEach((v, i) => { s = s.replace(`{${i}}`, String(v)); });
    return s;
  }

  const bridge = () => window.__mobibardV2Bridge || null;
  const layout = () => window.MobibardPlayerLayout || null;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const cssVar = (name, fallback, el = document.documentElement) => {
    try { return getComputedStyle(el).getPropertyValue(name).trim() || fallback; } catch (_) { return fallback; }
  };
  const fmtTime = sec => {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = s - m * 60;
    return `${String(m).padStart(2, "0")}:${r.toFixed(1).padStart(4, "0")}`;
  };
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  // ---------------------------------------------------------------- 상태
  let pps = (() => { const v = Number(localStorage.getItem(ZOOM_KEY)); return Number.isFinite(v) && v > 0 ? clamp(v, MIN_PPS, MAX_PPS) : DEFAULT_PPS; })();
  let viewStart = 0;
  let follow = true;
  let wasPlaying = false;
  let lastCurrent = 0;
  let lastDuration = 0;
  let prevDrawCurrent = 0;
  let dragPreviewTime = null; // 트랙바를 끄는 동안 놓으면 옮겨 갈 위치
  let showGhost = (() => { try { return localStorage.getItem(GHOST_KEY) === "1"; } catch (_) { return false; } })();
  let ghostBtn = null;
  let drawQueued = false;
  let hits = [];        // 화면에 그린 노트 {x,y,w,h,note}
  let tempoHits = [];   // 눈금자의 템포 깃발 {x1,x2,marker}
  let hoverNote = null;
  let rangeCache = { version: -1, lo: 48, hi: 72 };
  let overviewCache = { key: "", canvas: null };

  let root = null, ovWrap = null, ovCanvas = null, mainWrap = null, canvas = null;

  // ---------------------------------------------------------------- DOM
  function build() {
    if (root) return true;
    const pianoRoll = document.getElementById("pianoRoll");
    const playLayout = pianoRoll?.parentElement;
    if (!pianoRoll || !playLayout) return false;

    root = document.createElement("div");
    root.className = "v2-roll";

    ovWrap = document.createElement("div");
    ovWrap.className = "v2-roll-overview";
    ovWrap.title = tr("overview");
    ovCanvas = document.createElement("canvas");
    ovCanvas.setAttribute("aria-hidden", "true");
    ovWrap.append(ovCanvas);

    const tools = document.createElement("div");
    tools.className = "v2-roll-tools";
    // 기호는 글꼴마다 위치가 달라 가운데가 어긋나므로 SVG로 그린다.
    const icon = path => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const mk = (cls, label, path, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `v2-roll-tool ${cls}`;
      b.dataset.v2Label = label;
      b.title = tr(label);
      b.setAttribute("aria-label", tr(label));
      b.innerHTML = icon(path);
      b.addEventListener("click", onClick);
      return b;
    };
    ghostBtn = mk("v2-ghost", "ghost", "M1.5 8C3.2 5 5.4 3.5 8 3.5S12.8 5 14.5 8C12.8 11 10.6 12.5 8 12.5S3.2 11 1.5 8ZM8 6.4A1.6 1.6 0 1 0 8 9.6A1.6 1.6 0 1 0 8 6.4", toggleGhost);
    tools.append(
      ghostBtn,
      mk("v2-zoom-out", "zoomOut", "M3 8H13", () => zoomBy(1 / 1.5)),
      mk("v2-zoom-in", "zoomIn", "M3 8H13M8 3V13", () => zoomBy(1.5)),
      mk("v2-zoom-fit", "fit", "M9.5 3H13V6.5M13 3L3 13M6.5 13H3V9.5", fitAll)
    );
    mainWrap = document.createElement("div");
    mainWrap.className = "v2-roll-main";
    canvas = document.createElement("canvas");
    canvas.className = "v2-roll-canvas";
    canvas.setAttribute("role", "img");
    const stage = document.createElement("div");
    stage.className = "v2-roll-stage";
    stage.append(canvas, tools);
    mainWrap.append(stage, ovWrap);

    root.append(mainWrap);
    playLayout.insertBefore(root, pianoRoll);
    playLayout.classList.add("v2-roll-on");

    bindMain();
    bindOverview();
    if (typeof ResizeObserver === "function") new ResizeObserver(() => queueDraw()).observe(mainWrap);
    window.addEventListener("resize", queueDraw, { passive: true });
    try {
      new MutationObserver(() => {
        tools.querySelectorAll("[data-v2-label]").forEach(b => { b.title = tr(b.dataset.v2Label); b.setAttribute("aria-label", tr(b.dataset.v2Label)); });
        ovWrap.title = tr("overview");
        syncGhostButton();
        overviewCache.key = "";
        queueDraw();
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "data-theme"] });
    } catch (_) {}
    return true;
  }

  // ---------------------------------------------------------------- 보기 범위
  const viewWidth = () => Math.max(1, (canvas?.clientWidth || 1) - GUTTER);
  const viewSec = () => viewWidth() / pps;
  function clampView(duration) {
    const maxStart = Math.max(0, duration + 0.25 - viewSec());
    viewStart = clamp(viewStart, 0, maxStart);
  }
  function setZoom(next, anchorTime, anchorX) {
    const prev = pps;
    pps = clamp(next, MIN_PPS, MAX_PPS);
    if (pps === prev) return;
    viewStart = anchorTime - anchorX / pps;
    try { localStorage.setItem(ZOOM_KEY, String(Math.round(pps * 100) / 100)); } catch (_) {}
    clampView(lastDuration);
    queueDraw();
  }
  function zoomBy(factor) {
    const w = viewWidth();
    const headX = (lastCurrent - viewStart) * pps;
    const anchorX = headX >= 0 && headX <= w ? headX : w / 2;
    setZoom(pps * factor, viewStart + anchorX / pps, anchorX);
  }
  function fitAll() {
    if (!(lastDuration > 0)) return;
    pps = clamp(viewWidth() / (lastDuration + 0.25), MIN_PPS, MAX_PPS);
    try { localStorage.setItem(ZOOM_KEY, String(Math.round(pps * 100) / 100)); } catch (_) {}
    viewStart = 0;
    queueDraw();
  }
  function ensureVisible(t, ratio = PLAYHEAD_RATIO) {
    const vs = viewSec();
    if (t < viewStart || t > viewStart + vs * 0.97) viewStart = t - vs * ratio;
  }

  // ---------------------------------------------------------------- 그리기
  function render(current, duration) {
    if (!build()) return;
    lastCurrent = Math.max(0, Number(current) || 0);
    lastDuration = Math.max(0, Number(duration) || 0);
    queueDraw();
  }
  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; draw(); });
  }

  function prepare(cv) {
    const rect = cv.getBoundingClientRect();
    const w = Math.max(1, rect.width), h = Math.max(1, rect.height);
    const dpr = clamp(Number(window.devicePixelRatio) || 1, 1, 2);
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h, dpr };
  }

  function pitchRange(b, notes, ghosts) {
    const version = b.getVersion();
    if (rangeCache.version === version && rangeCache.count === notes.length && rangeCache.ghosts === ghosts) return rangeCache;
    let lo = 127, hi = 0;
    for (const n of notes) { if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; }
    for (const n of ghosts) { if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; }
    if (lo > hi) { lo = 60; hi = 72; }
    // 위아래로 한 칸씩 여유, 최소 한 옥타브 높이.
    lo -= 1; hi += 1;
    if (hi - lo < 12) { const extra = 12 - (hi - lo); lo -= Math.floor(extra / 2); hi += Math.ceil(extra / 2); }
    rangeCache = { version, count: notes.length, ghosts, lo: clamp(lo, 0, 127), hi: clamp(hi, 0, 127) };
    return rangeCache;
  }

  function palette(b) {
    const c = b.getColors();
    const dark = Boolean(c.dark);
    return {
      ...c,
      bg: cssVar("--wb4-surface", dark ? "#0f172a" : "#ffffff"),
      rulerBg: dark ? "rgba(148,163,184,.10)" : "rgba(100,116,139,.08)",
      text: cssVar("--wb4-text", dark ? "#e2e8f0" : "#1e293b"),
      muted: cssVar("--wb4-muted", dark ? "#94a3b8" : "#64748b"),
      band: dark ? "rgba(255,255,255,.028)" : "rgba(15,23,42,.028)",
      measure: dark ? "rgba(148,163,184,.34)" : "rgba(100,116,139,.36)",
      beat: dark ? "rgba(148,163,184,.13)" : "rgba(100,116,139,.15)",
      playhead: dark ? "#fb7185" : "#e11d48",
    };
  }

  function draw() {
    const b = bridge();
    if (!b || !canvas || !root) return;
    const playing = b.isPlaying();
    if (playing && !wasPlaying) follow = true;
    wasPlaying = playing;
    lastCurrent = Math.max(0, Number(b.getCurrent()) || lastCurrent);
    lastDuration = Math.max(0, Number(b.getDuration()) || lastDuration);
    const duration = lastDuration;
    const current = Math.min(lastCurrent, duration || lastCurrent);

    const { ctx, w, h } = prepare(canvas);
    const col = palette(b);
    const notes = b.getNotes() || [];
    const ghosts = notes.length && lastDuration > 0 ? ghostNotes(b) : NO_GHOSTS;
    syncGhostButton();
    const rollTop = RULER_H;
    const rollH = Math.max(10, h - RULER_H);

    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, w, h);
    hits = [];
    tempoHits = [];

    if (!notes.length || !(duration > 0)) {
      ctx.fillStyle = col.muted;
      ctx.font = "600 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tr("empty"), w / 2, h / 2);
      drawOverview(b, col, notes, ghosts, duration, current);
      return;
    }

    const vs = Math.max(1, w - GUTTER) / pps;
    // 처음으로·정지처럼 재생 위치가 크게 바뀌면 다시 재생선을 따라간다.
    if (!playing && Math.abs(current - prevDrawCurrent) > 0.3) follow = true;
    prevDrawCurrent = current;
    if (dragPreviewTime != null) { /* 트랙바를 끄는 중: 보기 위치는 끄는 쪽이 정한다 */ }
    else if (follow && playing) viewStart = current - vs * PLAYHEAD_RATIO;
    else if (follow) ensureVisible(current);
    clampView(duration);
    const viewEnd = viewStart + vs;
    const X = t => GUTTER + (t - viewStart) * pps;

    // 음높이 줄(옥타브마다 옅은 띠, C에 이름)
    const { lo, hi } = pitchRange(b, notes, ghosts);
    const rows = hi - lo + 1;
    const rowH = rollH / rows;
    const Y = midi => rollTop + (hi - midi) * rowH;
    for (let m = lo; m <= hi; m++) {
      if (Math.floor(m / 12) % 2 === 0) { ctx.fillStyle = col.band; ctx.fillRect(0, Y(m), w, rowH); }
    }
    for (let m = lo; m <= hi; m++) {
      if (m % 12 !== 0) continue;
      const y = Y(m) + rowH;
      ctx.strokeStyle = col.beat;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(GUTTER, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5); ctx.stroke();
    }

    // 박·마디 세로줄 + 눈금자 마디 번호(4/4 기준)
    const tempoMap = b.getTempoMap();
    const beatAt = t => b.secondsToBeat(t, tempoMap);
    const timeAt = beat => b.beatToSeconds(beat, tempoMap);
    const firstBeat = Math.max(0, Math.floor(beatAt(Math.max(0, viewStart))));
    const lastBeat = Math.ceil(beatAt(Math.min(duration + 1, viewEnd)));
    const pxPerBeat = (() => { const t0 = timeAt(firstBeat), t1 = timeAt(firstBeat + 1); return (t1 - t0) * pps; })();
    const measureStep = pxPerBeat * 4 >= 34 ? 1 : pxPerBeat * 4 >= 14 ? 2 : pxPerBeat * 4 >= 6 ? 4 : 8;
    ctx.fillStyle = col.rulerBg;
    ctx.fillRect(0, 0, w, RULER_H);
    ctx.font = "800 10px system-ui, sans-serif";
    ctx.textBaseline = "top";
    for (let beat = firstBeat; beat <= lastBeat; beat++) {
      const x = Math.round(X(timeAt(beat))) + 0.5;
      if (x < GUTTER - 1 || x > w + 1) continue;
      const isMeasure = beat % 4 === 0;
      if (!isMeasure && pxPerBeat < 9) continue;
      ctx.strokeStyle = isMeasure ? col.measure : col.beat;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, isMeasure ? 0 : RULER_H - 6); ctx.lineTo(x, h); ctx.stroke();
      const bar = beat / 4;
      if (isMeasure && bar % measureStep === 0) {
        ctx.fillStyle = col.muted;
        ctx.fillText(String(bar + 1), x + 3, 3);
      }
    }
    ctx.strokeStyle = col.line;
    ctx.beginPath(); ctx.moveTo(0, RULER_H - 0.5); ctx.lineTo(w, RULER_H - 0.5); ctx.stroke();

    // 2400자 분할 경계(S1, S2 …)
    for (const marker of b.getSplitMarkers() || []) {
      const t = Number(marker?.time);
      if (!Number.isFinite(t) || t < viewStart || t > viewEnd) continue;
      const x = Math.round(X(t)) + 0.5;
      if (x < GUTTER) continue;
      ctx.save();
      ctx.strokeStyle = col.splitMarker;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, RULER_H); ctx.lineTo(x, h); ctx.stroke();
      ctx.restore();
      const label = String(marker?.label || `S${marker?.id || 1}`);
      ctx.font = "800 9px system-ui, sans-serif";
      const tw = ctx.measureText(label).width + 8;
      ctx.fillStyle = col.splitMarkerBg;
      ctx.fillRect(x - tw / 2, RULER_H - 12, tw, 11);
      ctx.fillStyle = col.splitMarkerText;
      ctx.textAlign = "center";
      ctx.fillText(label, x, RULER_H - 11);
      ctx.textAlign = "left";
    }

    // 노트
    const index = b.getTemporalIndex();
    const win = index ? b.temporalWindow(index, viewStart, viewEnd + 0.0001) : { list: notes, start: 0, end: notes.length };
    const noteH = Math.max(2, Math.min(rowH - (rowH > 4 ? 1 : 0), 14));
    const noteOffset = (rowH - noteH) / 2;
    const links = [];
    ctx.save();
    ctx.beginPath(); ctx.rect(GUTTER, RULER_H, w - GUTTER, rollH); ctx.clip();
    // 채널에 들어가지 못한 노트: 반투명한 회색 + 테두리. 채널 노트가 위에 오도록 먼저 그린다.
    for (const n of ghosts) {
      if (n.start >= viewEnd) break;
      if (n.start + n.durationSec <= viewStart) continue;
      const x = X(n.start);
      const nw = Math.max(2, n.durationSec * pps - (n.durationSec * pps > 4 ? 1 : 0));
      const y = Y(n.midi) + noteOffset;
      const hover = hoverNote === n;
      roundRect(ctx, x, y, nw, noteH, Math.min(3, noteH / 2, nw / 2));
      ctx.fillStyle = col.muted;
      ctx.globalAlpha = hover ? 0.4 : 0.18;
      ctx.fill();
      ctx.globalAlpha = hover ? 1 : 0.6;
      ctx.strokeStyle = hover ? col.accent : col.muted;
      ctx.lineWidth = hover ? 2 : 0.8;
      ctx.stroke();
      hits.push({ x, y, w: nw, h: noteH, note: n });
    }
    for (let i = win.start; i < win.end; i++) {
      const n = win.list[i];
      const start = n.start, end = n.start + n.durationSec;
      if (end <= viewStart || start >= viewEnd) continue;
      const x = X(start);
      const nw = Math.max(2, n.durationSec * pps - (n.durationSec * pps > 4 ? 1 : 0));
      const y = Y(n.midi) + noteOffset;
      if (n.silent) {
        // V0(소리 없는) 음: 채널 색 점선 테두리 + 아주 옅은 채움
        const hover = hoverNote === n;
        roundRect(ctx, x, y, nw, noteH, Math.min(3, noteH / 2, nw / 2));
        ctx.fillStyle = ctx.strokeStyle = col.parts[n.part] || col.parts[0];
        ctx.globalAlpha = n.muted ? 0.05 : 0.14;
        ctx.fill();
        ctx.globalAlpha = hover ? 1 : (n.muted ? 0.25 : 0.75);
        if (hover) ctx.strokeStyle = col.accent;
        ctx.lineWidth = hover ? 2 : 1;
        ctx.setLineDash(hover ? [] : [3, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
        hits.push({ x, y, w: nw, h: noteH, note: n });
        continue;
      }
      const active = start <= current + 0.01 && end > current;
      ctx.globalAlpha = n.muted ? 0.22 : (active ? 1 : 0.86);
      ctx.fillStyle = col.parts[n.part] || col.parts[0];
      const r = Math.min(3, noteH / 2, nw / 2);
      roundRect(ctx, x, y, nw, noteH, r);
      ctx.fill();
      if (active && !n.muted) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col.dark ? "#ffffff" : "rgba(15,23,42,.75)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      if (hoverNote === n) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col.accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      hits.push({ x, y, w: nw, h: noteH, note: n });
      if (n.slurFromMidi != null) links.push({ x, y1: Y(n.slurFromMidi) + rowH / 2, y2: Y(n.midi) + rowH / 2, muted: n.muted });
    }
    // 슬러(이음): 앞 노트 끝에서 이 노트 시작으로 잇는 곡선. 노트 위에 보이도록 마지막에 그린다.
    ctx.strokeStyle = "#ffb52e";
    ctx.lineWidth = 1.6;
    ctx.lineCap = "round";
    const reach = clamp(pps * 0.08, 3, 8);
    for (const link of links) {
      ctx.globalAlpha = link.muted ? 0.3 : 0.95;
      ctx.beginPath();
      ctx.moveTo(link.x - reach, link.y1);
      ctx.bezierCurveTo(link.x + reach * 0.6, link.y1, link.x - reach * 0.6, link.y2, link.x + reach, link.y2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // 템포 깃발(눈금자 위)
    const markers = b.getTempoMarkers() || [];
    let activeMarker = null;
    for (const m of markers) if ((Number(m.time) || 0) <= current + 0.02) activeMarker = m;
    ctx.font = "800 9px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (const m of markers) {
      const t = Math.max(0, Number(m.time) || 0);
      if (t < viewStart - 2 || t > viewEnd) continue;
      const x = X(t);
      if (x < GUTTER - 1) continue;
      // 템포가 바뀌는 곳: 롤 전체 높이로 실선(곡 처음 제외)
      if (t > 0.001) {
        ctx.save();
        ctx.strokeStyle = col.tempo;
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, RULER_H); ctx.lineTo(Math.round(x) + 0.5, h); ctx.stroke();
        ctx.restore();
      }
      const label = `${Math.round(Number(m.bpm) || 0)}`;
      const tw = ctx.measureText(label).width + 8;
      const isActive = m === activeMarker;
      ctx.fillStyle = isActive ? col.tempoActive : col.tempoLabelBg;
      roundRect(ctx, x, RULER_H - 11, tw, 10, 3);
      ctx.fill();
      ctx.fillStyle = isActive ? "#ffffff" : col.tempo;
      ctx.fillText(label, x + 4, RULER_H - 6);
      ctx.strokeStyle = col.tempo;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, RULER_H - 11); ctx.lineTo(Math.round(x) + 0.5, RULER_H); ctx.stroke();
      tempoHits.push({ x1: x - 2, x2: x + tw + 2, marker: m });
    }

    // 왼쪽 음 이름 칸(노트·줄이 겹치지 않게 따로 칠한다)
    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, GUTTER, h);
    ctx.fillStyle = col.rulerBg;
    ctx.fillRect(0, 0, GUTTER, h);
    ctx.strokeStyle = col.line;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(GUTTER - 0.5, 0); ctx.lineTo(GUTTER - 0.5, h); ctx.stroke();
    ctx.font = "700 8px system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillStyle = col.muted;
    for (let m = lo; m <= hi; m++) {
      if (m % 12 !== 0) continue;
      ctx.fillText(`${NOTE_NAMES[0]}${Math.floor(m / 12) - 1}`, GUTTER - 2, Y(m) + rowH / 2);
    }
    ctx.textAlign = "left";

    // 트랙바를 끄는 동안: 놓으면 옮겨 갈 위치(점선)
    if (dragPreviewTime != null) {
      const px = Math.round(X(dragPreviewTime)) + 0.5;
      if (px >= GUTTER - 1 && px <= w + 1) {
        ctx.save();
        ctx.strokeStyle = col.accent;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
        ctx.restore();
      }
    }

    // 재생선 + 시간
    const hx = Math.round(X(current)) + 0.5;
    if (hx >= GUTTER - 1 && hx <= w + 2) {
      ctx.strokeStyle = col.playhead;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(hx, 0); ctx.lineTo(hx, h); ctx.stroke();
      const label = fmtTime(current);
      ctx.font = "800 10px system-ui, sans-serif";
      const tw = ctx.measureText(label).width + 10;
      const lx = clamp(hx - tw / 2, GUTTER, w - tw);
      ctx.fillStyle = col.playhead;
      roundRect(ctx, lx, 1, tw, 13, 4);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx + tw / 2, 8);
      ctx.textAlign = "left";
    }

    drawOverview(b, col, notes, ghosts, duration, current);
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  // 트랙바 위쪽: 곡 전체의 노트 배치 + 지금 보이는 구간 + 재생선
  function drawOverview(b, col, notes, ghosts, duration, current) {
    if (!ovCanvas) return;
    const { ctx, w, h: fullH, dpr } = prepare(ovCanvas);
    const h = Math.max(8, fullH - OV_TIME_H); // 위: 노트 배치, 아래: 시간 눈금
    const key = `${ghosts.length}|${b.getVersion()}|${notes.length}|${Math.round(w)}x${Math.round(h)}|${dpr}|${col.dark ? 1 : 0}|${duration.toFixed(3)}`;
    if (overviewCache.key !== key) {
      const off = overviewCache.canvas || document.createElement("canvas");
      off.width = Math.round(w * dpr);
      off.height = Math.round(h * dpr);
      const oc = off.getContext("2d");
      oc.setTransform(dpr, 0, 0, dpr, 0, 0);
      oc.clearRect(0, 0, w, h);
      if (notes.length && duration > 0) {
        const { lo, hi } = pitchRange(b, notes, ghosts);
        const step = (h - 6) / (hi - lo + 1);
        const lineH = Math.max(1.2, Math.min(2.6, step));
        oc.globalAlpha = 0.35;
        oc.fillStyle = col.muted;
        for (const n of ghosts) oc.fillRect(n.start / duration * w, 3 + (hi - n.midi) * step + (step - lineH) / 2, Math.max(1, n.durationSec / duration * w), lineH);
        for (const n of notes) {
          oc.globalAlpha = n.silent ? 0.25 : (n.muted ? 0.2 : 0.85);
          oc.fillStyle = col.parts[n.part] || col.parts[0];
          const x = n.start / duration * w;
          const nw = Math.max(1, n.durationSec / duration * w);
          oc.fillRect(x, 3 + (hi - n.midi) * step + (step - lineH) / 2, nw, lineH);
        }
        oc.globalAlpha = 1;
      }
      overviewCache = { key, canvas: off };
    }
    ctx.fillStyle = col.rulerBg;
    ctx.fillRect(0, 0, w, fullH);
    ctx.drawImage(overviewCache.canvas, 0, 0, w, h);
    if (!(duration > 0)) return;
    drawOverviewTime(ctx, col, w, h, fullH, duration);
    // 템포 바뀌는 곳(곡 처음 제외)
    ctx.strokeStyle = col.tempo;
    ctx.lineWidth = 1.5;
    for (const m of b.getTempoMarkers() || []) {
      const t = Number(m.time) || 0;
      if (t <= 0.001 || t > duration) continue;
      const x = Math.round(t / duration * w) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    // 2400자 분할 경계(S1, S2 …)
    ctx.strokeStyle = col.splitMarker;
    for (const marker of b.getSplitMarkers() || []) {
      const t = Number(marker?.time);
      if (!Number.isFinite(t) || t <= 0 || t > duration) continue;
      const x = Math.round(t / duration * w) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    const vx = viewStart / duration * w;
    const vw = Math.max(6, viewSec() / duration * w);
    ctx.fillStyle = col.dark ? "rgba(129,140,248,.16)" : "rgba(79,70,229,.10)";
    ctx.fillRect(vx, 0, vw, h);
    ctx.strokeStyle = col.accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(Math.round(vx) + 0.75, 0.75, Math.max(4, Math.round(vw) - 1.5), h - 1.5);
    const hx = Math.round(current / duration * w) + 0.5;
    ctx.strokeStyle = col.playhead;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(hx, 0); ctx.lineTo(hx, h); ctx.stroke();
    if (dragPreviewTime != null) {
      const dx = Math.round(dragPreviewTime / duration * w) + 0.5;
      ctx.strokeStyle = col.accent;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(dx, 0); ctx.lineTo(dx, h); ctx.stroke();
    }
  }

  // 트랙바 아래 줄: 일정한 간격의 시간 눈금과, 오른쪽 끝에 전체 재생 길이
  const fmtClock = sec => {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };
  function drawOverviewTime(ctx, col, w, top, fullH, duration) {
    ctx.save();
    ctx.strokeStyle = col.beat;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, top + 0.5); ctx.lineTo(w, top + 0.5); ctx.stroke();
    ctx.textBaseline = "middle";
    const y = top + (fullH - top) / 2 + 0.5;
    ctx.font = "800 10px system-ui, sans-serif";
    const total = fmtClock(duration);
    const totalW = ctx.measureText(total).width;
    ctx.fillStyle = col.text;
    ctx.textAlign = "right";
    ctx.fillText(total, w - 5, y);
    ctx.font = "700 10px system-ui, sans-serif";
    ctx.fillStyle = col.muted;
    ctx.strokeStyle = col.measure;
    const labelW = ctx.measureText("00:00").width;
    // 시작 · 1/4 · 1/2 · 3/4 · 끝만 표시 (좁으면 가운데만)
    ctx.textAlign = "left";
    let last = fmtClock(0);
    ctx.fillText(last, 5, y);
    for (const part of w >= labelW * 9 ? [0.25, 0.5, 0.75] : [0.5]) {
      const label = fmtClock(duration * part);
      if (label === last || label === total) continue; // 아주 짧은 곡에서 같은 시간이 겹치지 않게
      last = label;
      const x = Math.round(w * part);
      ctx.beginPath(); ctx.moveTo(x + 0.5, top); ctx.lineTo(x + 0.5, top + 3); ctx.stroke();
      ctx.fillText(label, x - labelW / 2, y);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- 입력
  const localPoint = (el, e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function hitNote(x, y) {
    for (let i = hits.length - 1; i >= 0; i--) {
      const hgt = hits[i];
      const pad = hgt.h < 6 ? 3 : 1;
      if (x >= hgt.x - 1 && x <= hgt.x + hgt.w + 1 && y >= hgt.y - pad && y <= hgt.y + hgt.h + pad) return hgt.note;
    }
    return null;
  }
  function hitTempo(x, y) {
    if (y > RULER_H) return null;
    for (const t of tempoHits) if (x >= t.x1 && x <= t.x2 && y >= RULER_H - 13) return t.marker;
    return null;
  }
  function seekAtX(x, commit) {
    const b = bridge();
    if (!b) return;
    const t = clamp(viewStart + (x - GUTTER) / pps, 0, lastDuration);
    b.seek(t, commit);
    lastCurrent = t;
    queueDraw();
  }

  function bindMain() {
    let drag = null;
    canvas.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      const [x, y] = localPoint(canvas, e);
      const b = bridge();
      if (!b) return;
      if (hitTempo(x, y)) { e.preventDefault(); return; } // 템포 깃발은 click에서 연다
      closeMenu();
      try { canvas.setPointerCapture?.(e.pointerId); } catch (_) {}
      if (y <= RULER_H) {
        drag = { mode: "seek", id: e.pointerId };
        follow = true;
        b.beginSeek();
        seekAtX(x, false);
      } else {
        drag = { mode: "pan", id: e.pointerId, x0: x, y0: y, view0: viewStart, moved: false, type: e.pointerType };
      }
      e.preventDefault();
    });
    canvas.addEventListener("pointermove", e => {
      const [x, y] = localPoint(canvas, e);
      if (!drag) {
        if (e.pointerType === "mouse") {
          const n = y > RULER_H ? hitNote(x, y) : null;
          const tempo = hitTempo(x, y);
          if (n !== hoverNote) { hoverNote = n; queueDraw(); }
          canvas.style.cursor = tempo || n ? "pointer" : (y <= RULER_H ? "col-resize" : "grab");
          canvas.title = tempo ? tr("tempo", [Math.round(Number(tempo.bpm) || 0)]) : (y <= RULER_H ? tr("ruler") : (n?.ghost ? ghostTitle(n) : ""));
        }
        return;
      }
      if (drag.id !== e.pointerId) return;
      if (drag.mode === "seek") { seekAtX(x, false); return; }
      const dx = x - drag.x0;
      if (!drag.moved && Math.abs(dx) > 4) { drag.moved = true; follow = false; canvas.style.cursor = "grabbing"; }
      if (drag.moved) {
        viewStart = drag.view0 - dx / pps;
        clampView(lastDuration);
        queueDraw();
      }
    });
    const end = e => {
      if (!drag || drag.id !== e.pointerId) return;
      const d = drag;
      drag = null;
      const [x, y] = localPoint(canvas, e);
      if (d.mode === "seek") { seekAtX(x, true); return; }
      canvas.style.cursor = "grab";
      if (x < GUTTER) return;
      if (d.moved || e.type !== "pointerup") return;
      const note = hitNote(x, y);
      if (note) { focusInstrument(note); return; }
      // 빈 곳을 누르면 그 위치로 재생 위치를 옮긴다.
      follow = true;
      bridge()?.beginSeek();
      seekAtX(x, true);
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    // 템포 깃발: 누르면 템포 수정 창(pointerdown에서 열면 이어지는 click이 창 바깥을 눌러 바로 닫혔다)
    canvas.addEventListener("click", e => {
      const [x, y] = localPoint(canvas, e);
      const tempo = hitTempo(x, y);
      if (!tempo) return;
      e.preventDefault();
      bridge()?.editTempo(tempo);
    });
    // 우클릭(터치는 길게 누르기): 그 위치의 템포 수정 · 여기부터 재생
    canvas.addEventListener("contextmenu", e => {
      e.preventDefault();
      const [x, y] = localPoint(canvas, e);
      openMenu(x, y);
    });
    canvas.addEventListener("pointerleave", () => { if (hoverNote) { hoverNote = null; queueDraw(); } });
    canvas.addEventListener("wheel", e => {
      const [px] = localPoint(canvas, e);
      const x = Math.max(0, px - GUTTER);
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setZoom(pps * Math.exp(-e.deltaY * 0.0022), viewStart + x / pps, x);
        return;
      }
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
      if (!dx) return; // 세로 휠은 페이지 스크롤
      e.preventDefault();
      follow = false;
      viewStart += dx / pps;
      clampView(lastDuration);
      queueDraw();
    }, { passive: false });
  }

  // 롤 아래 트랙바: 누르거나 끌면 그 위치로 재생 위치를 옮긴다(에디터와 같음). 롤도 그 위치를 따라간다.
  function bindOverview() {
    let drag = null;
    const timeAt = x => clamp(x / Math.max(1, ovWrap.clientWidth) * lastDuration, 0, lastDuration);
    const tip = document.createElement("div");
    tip.className = "v2-roll-tip";
    tip.hidden = true;
    mainWrap.append(tip);
    const showTip = (x, t) => {
      const b = bridge();
      let label = fmtTime(t);
      try { label += ` · ${tr("barLabel", [Math.floor(Math.max(0, b.secondsToBeat(t, b.getTempoMap())) / 4) + 1])}`; } catch (_) {}
      tip.textContent = label;
      tip.hidden = false;
      const w = tip.offsetWidth || 80;
      tip.style.left = `${clamp(x - w / 2, 2, mainWrap.clientWidth - w - 2)}px`;
    };
    // 끄는 동안: 롤을 그 위치로 스크롤하고 점프할 자리(점선·시간)만 보여 준다. 놓을 때 그 자리로 옮긴다(에디터 전체 트랙바와 같음).
    const preview = x => {
      if (!(lastDuration > 0)) return;
      const t = timeAt(x);
      dragPreviewTime = t;
      showTip(x, t);
      follow = false;
      viewStart = t - viewSec() / 2;
      clampView(lastDuration);
      queueDraw();
    };
    const commit = x => {
      const b = bridge();
      tip.hidden = true;
      dragPreviewTime = null;
      if (!b || !(lastDuration > 0)) { queueDraw(); return; }
      const t = timeAt(x);
      follow = true;
      b.beginSeek();
      b.seek(t, true);
      lastCurrent = t;
      prevDrawCurrent = t;
      if (!b.isPlaying()) ensureVisible(t, 0.5);
      clampView(lastDuration);
      queueDraw();
    };
    ovWrap.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      const [x] = localPoint(ovWrap, e);
      try { ovWrap.setPointerCapture?.(e.pointerId); } catch (_) {}
      drag = { id: e.pointerId };
      closeMenu();
      preview(x);
      e.preventDefault();
    });
    ovWrap.addEventListener("pointermove", e => {
      if (!drag || drag.id !== e.pointerId) return;
      preview(localPoint(ovWrap, e)[0]);
    });
    ovWrap.addEventListener("pointerup", e => {
      if (!drag || drag.id !== e.pointerId) return;
      drag = null;
      commit(localPoint(ovWrap, e)[0]);
    });
    ovWrap.addEventListener("pointercancel", e => {
      if (!drag || drag.id !== e.pointerId) return;
      drag = null;
      tip.hidden = true;
      dragPreviewTime = null;
      follow = true;
      queueDraw();
    });
  }

  // ---------------------------------------------------------------- 우클릭 메뉴(템포 수정 · 여기부터 재생)
  let menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function openMenu(x, y) {
    closeMenu();
    const b = bridge();
    if (!b || !(lastDuration > 0) || x < GUTTER) return;
    const t = clamp(viewStart + (x - GUTTER) / pps, 0, lastDuration);
    const markers = b.getTempoMarkers() || [];
    let marker = markers[0] || null;
    for (const m of markers) if ((Number(m.time) || 0) <= t + 0.001) marker = m;
    menu = document.createElement("div");
    menu.className = "v2-roll-menu";
    menu.setAttribute("role", "menu");
    const item = (text, onClick, disabled, cls) => {
      const btn = document.createElement("button");
      btn.type = "button";
      if (cls) btn.className = cls;
      btn.setAttribute("role", "menuitem");
      btn.textContent = text;
      btn.disabled = Boolean(disabled);
      btn.addEventListener("click", ev => { ev.stopPropagation(); closeMenu(); onClick(); });
      menu.append(btn);
    };
    const locked = Boolean(b.isOverride?.());
    const tempoMap = b.getTempoMap();
    const clickBeat = Math.max(0, b.secondsToBeat(t, tempoMap));
    const barOf = beat => Math.floor(beat / 4) + 1;
    if (marker) {
      item(tr("menuTempo", [Math.round(Number(marker.bpm) || 0), barOf(Number(marker.beat) || 0)]), () => b.editTempo(marker), locked);
    }
    item(tr("menuTempoAdd", [barOf(clickBeat)]), () => b.addTempo?.(clickBeat, t, Math.round(Number(marker?.bpm) || 120)), locked || !b.addTempo);
    if (marker && (Number(marker.beat) || 0) > 1e-6) {
      item(tr("menuTempoDelete", [Math.round(Number(marker.bpm) || 0), barOf(Number(marker.beat) || 0)]), () => b.deleteTempo?.(marker), locked || !b.deleteTempo, "is-danger");
    }
    const sep = document.createElement("hr");
    menu.append(sep);
    item(tr("menuPlayHere", [fmtTime(t)]), () => { follow = true; b.beginSeek(); b.seek(t, true); lastCurrent = t; queueDraw(); if (!b.isPlaying()) document.getElementById("playToggleBtn")?.click(); });
    mainWrap.append(menu);
    const mw = menu.offsetWidth || 180, mh = menu.offsetHeight || 60;
    menu.style.left = `${clamp(x + 4, 4, mainWrap.clientWidth - mw - 4)}px`;
    menu.style.top = `${clamp(y + 4, 4, mainWrap.clientHeight - mh - 4)}px`;
  }
  document.addEventListener("pointerdown", e => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
  window.addEventListener("scroll", closeMenu, { passive: true });

  // ---------------------------------------------------------------- MIDI 악기 자료
  let midiCache = { bytes: null, performance: true, data: null };
  function midiData() {
    const b = bridge();
    const imp = b?.getMidiImport?.();
    const MabiMidi = window.MabiMidi;
    if (!imp?.bytes || !MabiMidi?.parseMidiFile || !MabiMidi?.instrumentGroupOf) return null;
    // 벤드 표현 옵션에 따라 노트가 나뉘므로 변환할 때와 같은 설정으로 읽는다.
    const performance = window.MobibardPlayerPerformance?.() !== false;
    if (midiCache.bytes === imp.bytes && midiCache.performance === performance) return midiCache.data;
    let data = null;
    try {
      const midi = MabiMidi.parseMidiFile(imp.bytes, { performance });
      const ppq = Number(midi.ppq) || 480;
      const tempos = (midi.tempoEvents || []).map(t => ({ tick: Number(t.tick) || 0, bpm: Number(t.bpm) || 120 })).sort((a, c) => a.tick - c.tick);
      if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, bpm: tempos[0]?.bpm || 120 });
      const segs = [];
      let sec = 0;
      tempos.forEach((t, i) => {
        if (i > 0) { const p = segs[i - 1]; sec = p.sec + (t.tick - p.tick) / ppq * 60 / p.bpm; }
        segs.push({ tick: t.tick, bpm: t.bpm, sec });
      });
      const tickToSec = tick => {
        let s = segs[0];
        for (let i = 1; i < segs.length && segs[i].tick <= tick; i++) s = segs[i];
        return s.sec + (tick - s.tick) / ppq * 60 / s.bpm;
      };
      const byGroup = new Map();
      for (const n of midi.notes || []) {
        let gid = "", beat = false;
        try { const info = MabiMidi.instrumentGroupOf(n); gid = String(info?.choiceId || ""); beat = Boolean(info?.isBeat); } catch (_) {}
        if (!gid) continue;
        const start = tickToSec(Number(n.startTick) || 0);
        const end = Math.max(start + 0.02, tickToSec(Math.max(Number(n.endTick) || 0, (Number(n.startTick) || 0) + 1)));
        if (!byGroup.has(gid)) byGroup.set(gid, []);
        byGroup.get(gid).push({
          start, end, midi: Number(n.midi) || 0, beat,
          drumKind: Number(n.channel) === 9 ? String(MabiMidi.drumGroupOf?.(n.midi)?.key || "") : "",
          b0: (Number(n.startTick) || 0) / ppq,
          b1: Math.max(Number(n.endTick) || 0, (Number(n.startTick) || 0) + 1) / ppq
        });
      }
      for (const list of byGroup.values()) list.sort((a, c) => a.start - c.start);
      const secToBeat = value => {
        let s = segs[0];
        for (let i = 1; i < segs.length && segs[i].sec <= value; i++) s = segs[i];
        return (s.tick + Math.max(0, value - s.sec) * s.bpm / 60 * ppq) / ppq;
      };
      data = { byGroup, secToBeat };
    } catch (_) { data = null; }
    midiCache = { bytes: imp.bytes, performance, data };
    return data;
  }

  // 원본 MML(자르기 전)의 시간축: 자르기 구간과 MIDI 시간을 맞추는 데 쓴다.
  let sourceCache = { mml: null, first: 0, duration: 0, notes: [] };
  function sourceTimeline() {
    const mml = layout()?.sourceMml || "";
    if (sourceCache.mml === mml) return sourceCache;
    let tl = { notes: [], durationSeconds: 0 };
    try { tl = window.MabiOptimizer?.getMmlTimeline?.(mml, { partCount: window.MobibardPartSlots?.count?.() || 6 }) || tl; } catch (_) {}
    const notes = tl.notes || [];
    let first = Infinity;
    for (const n of notes) if (n.start < first) first = n.start;
    sourceCache = { mml, notes, first: Number.isFinite(first) ? first : 0, duration: Number(tl.durationSeconds) || 0 };
    return sourceCache;
  }

  function includedGroupIds(b, data) {
    const ids = (b.getIncludedGroupIds?.() || []).map(String).filter(id => data.byGroup.has(id));
    return ids.length ? ids : [...data.byGroup.keys()];
  }

  // MIDI 시간 = 원본 MML 시간 + offset (변환할 때 맨 앞 무음을 걷어 냈으면 그만큼 차이가 난다)
  function midiOffset(b, data) {
    let first = Infinity;
    for (const id of includedGroupIds(b, data)) { const list = data.byGroup.get(id); if (list?.length && list[0].start < first) first = list[0].start; }
    const src = sourceTimeline();
    return Number.isFinite(first) ? first - src.first : 0;
  }

  function trimRange() {
    const src = sourceTimeline();
    const trim = layout()?.options?.trim || {};
    const dur = Math.max(0.1, src.duration);
    const start = clamp(Number(trim.startSeconds) || 0, 0, Math.max(0, dur - 0.1));
    const endRaw = trim.endSeconds == null ? dur : Number(trim.endSeconds);
    const end = clamp(Number.isFinite(endRaw) ? endRaw : dur, start + 0.1, dur);
    return { start, end };
  }

  // 롤의 노트(변환·자르기·앞 공백·템포 배율 뒤의 시간) → MIDI 악기 찾기
  function findGroupForNote(note) {
    const b = bridge();
    const data = midiData();
    if (!b || !data) return null;
    const outNotes = b.getNotes() || [];
    if (!outNotes.length) return null;
    let outFirst = Infinity, outLast = 0;
    for (const n of outNotes) { if (n.start < outFirst) outFirst = n.start; const e = n.start + n.durationSec; if (e > outLast) outLast = e; }
    const range = trimRange();
    const src = sourceTimeline();
    let srcFirst = Infinity, srcLast = 0;
    for (const n of src.notes) {
      if (n.end <= range.start || n.start >= range.end) continue;
      const s = Math.max(range.start, n.start), e = Math.min(range.end, n.end);
      if (s < srcFirst) srcFirst = s;
      if (e > srcLast) srcLast = e;
    }
    if (!Number.isFinite(srcFirst)) { srcFirst = range.start; srcLast = range.end; }
    const outSpan = outLast - outFirst, srcSpan = srcLast - srcFirst;
    const scale = outSpan > 0.05 && srcSpan > 0.05 ? srcSpan / outSpan : 1;
    const midiT = srcFirst + (note.start - outFirst) * scale + midiOffset(b, data);
    const tol = Math.max(0.12, 0.3 * scale);
    let best = null, bestScore = Infinity;
    const ids = includedGroupIds(b, data);
    for (const pass of [0, 1]) {
      for (const id of ids) {
        for (const n of data.byGroup.get(id) || []) {
          const dt = Math.abs(n.start - midiT);
          if (dt > (pass ? tol * 3 : tol)) { if (n.start > midiT + tol * 3) break; continue; }
          const samePc = ((n.midi - note.midi) % 12 + 12) % 12 === 0;
          if (!pass && !samePc) continue;
          const score = dt + Math.abs(n.midi - note.midi) * (samePc ? 0.002 : 0.02);
          if (score < bestScore) { bestScore = score; best = id; }
        }
      }
      if (best) break;
    }
    return best;
  }

  // ---------------------------------------------------------------- 채널에 들어가지 못한 노트(반투명 표시)
  const NO_GHOSTS = Object.freeze([]);
  let ghostCache = { version: -1, data: null, key: "", list: NO_GHOSTS };
  const ghostAvailable = () => { const b = bridge(); return Boolean(b?.getMidiImport?.()?.bytes) && !b.isOverride?.(); };

  function syncGhostButton() {
    if (!ghostBtn) return;
    const ready = ghostAvailable();
    const label = tr(ready ? "ghost" : "ghostNoData");
    const pressed = String(showGhost && ready);
    if (ghostBtn.disabled === ready) ghostBtn.disabled = !ready;
    if (ghostBtn.getAttribute("aria-pressed") !== pressed) ghostBtn.setAttribute("aria-pressed", pressed);
    if (ghostBtn.title !== label) { ghostBtn.title = label; ghostBtn.setAttribute("aria-label", label); }
  }
  function toggleGhost() {
    showGhost = !showGhost;
    try { localStorage.setItem(GHOST_KEY, showGhost ? "1" : "0"); } catch (_) {}
    hoverNote = null;
    syncGhostButton();
    const b = bridge();
    if (showGhost && b && (b.getNotes() || []).length && !ghostNotes(b).length) layout()?.showToast?.(tr("ghostNone"), "info");
    queueDraw();
  }
  function ghostNotes(b) {
    if (!showGhost || !ghostAvailable()) return NO_GHOSTS;
    const data = midiData();
    if (!data) return NO_GHOSTS;
    const drums = b.getDrumPartKinds?.() || [];
    const options = layout()?.options || {};
    const key = `${drums.join(",")}|${Number(options.trim?.startSeconds) || 0}|${Number(options.leading?.beats) || 0}|${b.getDuration()}|${window.MobibardPlayerScale?.()?.key || ""}|${window.MobibardPlayerStrumParts?.()?.map(Number).join("") || ""}`;
    const version = b.getVersion();
    if (ghostCache.version !== version || ghostCache.data !== data || ghostCache.key !== key) {
      let list = NO_GHOSTS;
      try { list = findGhostNotes(b, data, drums, options); } catch (_) {}
      ghostCache = { version, data, key, list };
    }
    return ghostCache.list;
  }

  // 자르기 · 앞 공백 · 템포 편집은 음의 박 간격을 바꾸지 않는다. 그래서 원본과 결과를 박 단위로 맞춰 보고,
  // 결과에 짝이 없는 원본 노트를 "빠진 노트"로 본다. 이동량(원본 박 → 결과 박)은 같은 음이름끼리의 차이로 정한다.
  function findGhostNotes(b, data, drums, options) {
    const TOL = 0.14; // 양자화로 밀릴 수 있는 폭(박)
    const tempoMap = b.getTempoMap();
    const pcOf = midi => ((midi % 12) + 12) % 12;
    // 음계를 바꾼 채널의 음은, 원본 음을 같은 규칙으로 옮긴 음높이와 견준다.
    const scale = window.MobibardPlayerScale?.() || null;
    const pitchFor = (item, part) => (scale?.parts[part] ? item.scaled : item.n.midi);
    const outs = (b.getNotes() || []).map(n => ({ beat: b.secondsToBeat(n.start, tempoMap), midi: n.midi, part: n.part, drum: drums[n.part] || "" }));
    const source = [];
    for (const [groupId, list] of data.byGroup) for (const n of list) source.push({ groupId, n, covered: false, scaled: scale && !n.drumKind && !n.beat ? scale.map(n.midi) : n.midi });
    source.sort((a, c) => a.n.b0 - c.n.b0);
    if (!outs.length || !source.length) return NO_GHOSTS;

    // 1) 이동량
    const trimStart = Number(options.trim?.startSeconds) || 0;
    const leading = Number(options.leading?.beats) || 0;
    const expected = leading - (trimStart > 0 ? data.secToBeat(trimStart) : 0);
    const pcTable = pitchOf => {
      const table = Array.from({ length: 12 }, () => []);
      for (const item of source) if (!item.n.drumKind) table[pcOf(pitchOf(item))].push(item.n.b0);
      return table;
    };
    const plainPc = pcTable(item => item.n.midi);
    const scaledPc = scale ? pcTable(item => item.scaled) : plainPc;
    const beatsLike = o => (scale?.parts[o.part] ? scaledPc : plainPc)[pcOf(o.midi)];
    const melodic = outs.filter(o => !o.drum);
    let shift = expected;
    if (melodic.length) {
      const stride = Math.max(1, Math.ceil(melodic.length / 300));
      const sample = melodic.filter((_, i) => i % stride === 0);
      const votes = new Map();
      for (const o of sample) {
        const seen = new Set();
        for (const beat of beatsLike(o)) seen.add(Math.round((o.beat - beat) * 8));
        for (const k of seen) votes.set(k, (votes.get(k) || 0) + 1);
      }
      const score = k => (votes.get(k) || 0) + 0.5 * ((votes.get(k - 1) || 0) + (votes.get(k + 1) || 0));
      let top = 0;
      for (const k of votes.keys()) top = Math.max(top, score(k));
      if (top < sample.length * 0.3) return NO_GHOSTS; // 코드를 거의 새로 쓴 경우: 원본과 맞출 수 없다
      // 반복되는 곡은 비슷한 점수가 여럿 나온다. 그중 설정(자르기 · 앞 공백)과 가장 가까운 것을 고른다.
      let best = null;
      for (const k of votes.keys()) if (score(k) >= top * 0.92 && (best == null || Math.abs(k / 8 - expected) < Math.abs(best / 8 - expected))) best = k;
      const diffs = [];
      for (const o of sample) {
        let near = null;
        for (const beat of beatsLike(o)) { const d = o.beat - beat; if (Math.abs(d - best / 8) <= 0.19 && (near == null || Math.abs(d - best / 8) < Math.abs(near - best / 8))) near = d; }
        if (near != null) diffs.push(near);
      }
      diffs.sort((a, c) => a - c);
      shift = diffs.length ? diffs[diffs.length >> 1] : best / 8;
    }

    // 2) 짝 찾기
    const starts = source.map(item => item.n.b0 + shift);
    // late: 화음을 굴려 친 채널은 음이 원본보다 반 박까지 늦을 수 있다.
    const strumParts = window.MobibardPlayerStrumParts?.() || null;
    const lateOf = o => (strumParts?.[o.part] ? 0.5 : 0);
    const near = (beat, fn, late = 0) => {
      let lo = 0, hi = starts.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid] < beat - TOL - late) lo = mid + 1; else hi = mid; }
      for (let i = lo; i < starts.length && starts[i] <= beat + TOL; i++) fn(source[i], Math.abs(starts[i] - beat));
    };
    // 채널 전체가 옥타브만큼 옮겨진 경우(옥타브 옵션 · 음역 맞춤)를 먼저 알아낸다.
    const octave = new Map();
    for (const o of outs) {
      if (o.drum) continue;
      const seen = new Set();
      near(o.beat, item => { const d = o.midi - pitchFor(item, o.part); if (!item.n.drumKind && d % 12 === 0) seen.add(d); });
      if (!octave.has(o.part)) octave.set(o.part, new Map());
      const m = octave.get(o.part);
      for (const d of seen) m.set(d, (m.get(d) || 0) + 1);
    }
    const octaveOf = new Map([...octave].map(([part, m]) => [part, [...m].sort((a, c) => c[1] - a[1] || Math.abs(a[0]) - Math.abs(c[0]))[0]?.[0] || 0]));
    const rest = [];
    for (const o of outs) {
      let found = false;
      if (o.drum) {
        // 북 · 심벌즈 채널은 같은 자리의 타격 여럿을 하나로 합치므로 같은 종류면 모두 들어간 것으로 본다.
        near(o.beat, item => {
          const kind = item.n.drumKind;
          if ((kind || item.n.beat) && (o.drum === "any" || !kind || kind === o.drum || item.n.midi === o.midi)) item.covered = true;
        });
        continue;
      }
      const target = o.midi - (octaveOf.get(o.part) || 0);
      near(o.beat, item => { if (!item.n.drumKind && pitchFor(item, o.part) === target) { item.covered = true; found = true; } }, lateOf(o));
      if (!found) rest.push(o);
    }
    for (const o of rest) {
      let best = null, bestScore = Infinity;
      near(o.beat, (item, dist) => {
        if (item.covered || pcOf(pitchFor(item, o.part)) !== pcOf(o.midi)) return;
        // 드럼은 메뉴얼 모드에서 일반 악기와 한 채널에 섞어 고른 경우에만 여기 온다(음높이가 그대로일 때만).
        if (item.n.drumKind && item.n.midi !== o.midi) return;
        const score = dist + Math.abs(pitchFor(item, o.part) - o.midi) / 100 + (item.n.drumKind ? 10 : 0);
        if (score < bestScore) { best = item; bestScore = score; }
      }, lateOf(o));
      if (best) best.covered = true;
    }

    // 3) 화면에 보이는 구간만 남긴다(자른 앞부분 · 곡 끝 뒤는 뺀다).
    const firstBeat = trimStart > 0 ? leading : 0;
    const duration = Number(b.getDuration()) || 0;
    const lastBeat = b.secondsToBeat(duration, tempoMap);
    const result = [];
    for (const item of source) {
      if (item.covered) continue;
      const b0 = item.n.b0 + shift, b1 = Math.min(lastBeat, item.n.b1 + shift);
      // 자르기 경계에 걸쳐 앞이 잘린 음은 짝을 확인할 수 없어 그리지 않는다.
      if (b0 < firstBeat - TOL || b0 >= lastBeat - 1e-6) continue;
      const start = b.beatToSeconds(Math.max(firstBeat, b0), tempoMap);
      result.push({ ghost: true, groupId: item.groupId, midi: item.scaled, part: -1, start, durationSec: Math.max(0.02, b.beatToSeconds(b1, tempoMap) - start) });
    }
    return result.sort((a, c) => a.start - c.start);
  }

  const groupRow = groupId => document.querySelector(`[data-midi-group-id="${CSS.escape(groupId)}"]`);
  const ghostName = note => {
    const name = groupRow(note.groupId)?.querySelector(".wb8-midi-instrument-name")?.textContent?.trim();
    if (name) return name;
    const group = (bridge()?.getMidiGroups?.() || []).find(g => String(g.id) === note.groupId);
    return String(group?.displayName || group?.instrumentName || group?.name || "");
  };
  const ghostTitle = note => [ghostName(note), tr("ghostNote")].filter(Boolean).join(" · ");

  // ---------------------------------------------------------------- 2. 노트 → 악기 항목 반짝이기
  function focusInstrument(note) {
    const b = bridge();
    const lay = layout();
    if (!b || !lay) return;
    const groupId = note.ghost ? note.groupId : findGroupForNote(note);
    try { lay.activateWorkspaceTab("instrument"); } catch (_) {}
    const part = Number(note.part) || 0;
    const partLabel = note.ghost ? "" : b.partLabel(part);
    let tries = 0;
    const find = () => {
      let target = null;
      if (groupId) target = groupRow(groupId);
      // 접어 둔 악기 묶음 안에 있으면 펼친다.
      const closed = target?.closest("details:not([open])");
      if (closed) closed.open = true;
      if (note.ghost) { if (target && !target.offsetParent) target = null; }
      else if (!target || !target.offsetParent) {
        const panel = document.querySelector(".wb6-instrument-panel");
        target = panel?.querySelector(`.wb15-arr-row.part-${part}, .part-sound-row.part-${part}, .wb13-instrument-channel-button.part-${part}`) || null;
        if (target && !target.offsetParent) target = null;
      }
      if (!target && tries++ < 8) { requestAnimationFrame(find); return; }
      if (!target) { lay.showToast?.(tr("noInst"), "info"); return; }
      const details = target.closest("details");
      if (details && !details.open) details.open = true;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.classList.remove("v2-flash");
      void target.offsetWidth;
      target.classList.add("v2-flash");
      setTimeout(() => target.classList.remove("v2-flash"), 2200);
      if (note.ghost) { lay.showToast?.(ghostTitle(note), "info"); return; }
      const name = groupId ? (target.querySelector(".wb8-midi-instrument-name")?.textContent || "") : "";
      lay.showToast?.(name ? `${partLabel} · ${name}` : partLabel, "info");
    };
    requestAnimationFrame(find);
  }

  // ---------------------------------------------------------------- 3. 악기별 노트 배치 줄
  let lanesQueued = false;
  let lanesKey = "";
  function queueLanes(force) {
    if (force) lanesKey = "";
    if (lanesQueued) return;
    lanesQueued = true;
    requestAnimationFrame(() => { lanesQueued = false; drawLanes(); });
  }
  // 줄이 보여 주는 MIDI 시간 구간(자르기 구간을 MIDI 시간으로 옮긴 것)
  function laneWindow() {
    const b = bridge();
    const data = midiData();
    const range = trimRange();
    const offset = b && data ? midiOffset(b, data) : 0;
    const t0 = range.start + offset, t1 = range.end + offset;
    return { data, range, offset, t0, t1, span: Math.max(0.1, t1 - t0) };
  }

  function drawLane(cv, win, dark, accent) {
    const { ctx, w, h } = prepare(cv);
    const { data, t0, t1, span } = win;
    ctx.fillStyle = dark ? "rgba(148,163,184,.10)" : "rgba(100,116,139,.08)";
    roundRect(ctx, 0, 0, w, h, 5);
    ctx.fill();
    const list = data?.byGroup.get(String(cv.dataset.v2Lane)) || [];
    const shown = list.filter(n => n.end > t0 && n.start < t1);
    if (shown.length) {
      let lo = 127, hi = 0;
      for (const n of shown) { if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; }
      lo -= 1; hi += 1;
      const step = (h - 4) / (hi - lo + 1);
      const nh = Math.max(1.5, Math.min(4, step));
      // 시간 눈금: 줄 사이가 24px 이상이 되는 간격(1·2·5·10·15·30·60초)으로 옅은 세로줄
      const gridStep = [1, 2, 5, 10, 15, 30, 60, 120].find(v => v / span * w >= 24) || 120;
      ctx.strokeStyle = dark ? "rgba(148,163,184,.12)" : "rgba(100,116,139,.14)";
      ctx.lineWidth = 1;
      for (let s = Math.ceil(t0 / gridStep) * gridStep; s < t1; s += gridStep) {
        const x = Math.round((s - t0) / span * w) + 0.5;
        ctx.beginPath(); ctx.moveTo(x, 2); ctx.lineTo(x, h - 2); ctx.stroke();
      }
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.9;
      for (const n of shown) {
        const x = Math.max(0, (n.start - t0) / span * w);
        const x2 = Math.min(w, (n.end - t0) / span * w);
        ctx.fillRect(x, 2 + (hi - n.midi) * step + (step - nh) / 2, Math.max(1, x2 - x), nh);
      }
      ctx.globalAlpha = 1;
    }
    // 미리듣기 중이면 지금 들리는 위치에 빨간 선
    if (preview && preview.groupId === String(cv.dataset.v2Lane)) {
      const t = previewTime();
      if (t >= t0 && t <= t1) {
        const x = Math.round((t - t0) / span * w) + 0.5;
        ctx.strokeStyle = dark ? "#fb7185" : "#e11d48";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
    }
  }

  function drawLanes() {
    const lanes = [...document.querySelectorAll("canvas[data-v2-lane]")].filter(c => c.offsetParent);
    if (!lanes.length || !bridge()) return;
    const win = laneWindow();
    const dark = document.documentElement.dataset.theme === "dark";
    const key = `${midiCache.bytes ? 1 : 0}|${sourceCache.mml?.length || 0}|${win.range.start}|${win.range.end}|${win.offset.toFixed(3)}|${dark}|${lanes.map(c => `${c.dataset.v2Lane}:${c.clientWidth}`).join(",")}`;
    if (key === lanesKey) return;
    lanesKey = key;
    const accent = cssVar("--accent", dark ? "#818cf8" : "#4f46e5");
    for (const cv of lanes) {
      bindLane(cv);
      drawLane(cv, win, dark, accent);
    }
  }

  // ---------------------------------------------------------------- 악기 미리듣기: 시작 위치 · 빨간 재생선 · 줄 클릭
  let preview = null; // { groupId, startSec, baseTime, duration, ctx }
  let previewRaf = 0;
  function previewTime() {
    if (!preview) return -1;
    const elapsed = Math.max(0, (preview.ctx?.currentTime ?? 0) - preview.baseTime);
    // 빈 구간을 건너뛴 미리듣기면 timeMap으로 곡 위치를 찾는다.
    let seg = { at: 0, source: preview.startSec };
    for (const item of preview.timeMap || []) { if (item.at <= elapsed) seg = item; else break; }
    return seg.source + (elapsed - seg.at);
  }
  function laneFor(groupId) {
    return [...document.querySelectorAll("canvas[data-v2-lane]")].find(c => c.dataset.v2Lane === groupId && c.offsetParent) || null;
  }
  function tickPreview() {
    previewRaf = 0;
    if (!preview) return;
    const cv = laneFor(preview.groupId);
    if (cv) {
      const dark = document.documentElement.dataset.theme === "dark";
      drawLane(cv, laneWindow(), dark, cssVar("--accent", dark ? "#818cf8" : "#4f46e5"));
    }
    const now = preview.ctx?.currentTime ?? 0;
    if (now - preview.baseTime > preview.duration + 0.2) { previewStopped(); return; }
    previewRaf = requestAnimationFrame(tickPreview);
  }
  // ▶을 누르면: 자르기 구간 안에서 이 악기의 첫 음 조금 앞부터 들려준다.
  function previewStart(groupId) {
    const win = laneWindow();
    const list = win.data?.byGroup.get(String(groupId)) || [];
    const first = list.find(n => n.end > win.t0 && n.start < win.t1);
    if (!first) return undefined;
    return Math.max(win.t0, first.start - 0.15);
  }
  function previewStarted(groupId, startSec, baseTime, duration, ctx, timeMap) {
    preview = { groupId: String(groupId), startSec: Number(startSec) || 0, baseTime: Number(baseTime) || 0, duration: Number(duration) || 0, ctx, timeMap: Array.isArray(timeMap) ? timeMap : null };
    if (!previewRaf) previewRaf = requestAnimationFrame(tickPreview);
  }
  function previewStopped() {
    const last = preview;
    preview = null;
    if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = 0; }
    const cv = last ? laneFor(last.groupId) : null;
    if (cv) {
      const dark = document.documentElement.dataset.theme === "dark";
      drawLane(cv, laneWindow(), dark, cssVar("--accent", dark ? "#818cf8" : "#4f46e5"));
    }
  }
  // 줄을 누르면 그 위치부터 이 악기를 들려준다(줄이 체크 상자 label 안에 있어서 체크가 바뀌지 않게 막는다).
  function bindLane(cv) {
    if (cv.dataset.v2Bound) return;
    cv.dataset.v2Bound = "1";
    cv.title = tr("laneClick");
    cv.addEventListener("click", e => {
      e.preventDefault();
      e.stopPropagation();
      const b = bridge();
      if (!b?.previewInstrument) return;
      const win = laneWindow();
      const r = cv.getBoundingClientRect();
      const t = win.t0 + clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1) * win.span;
      const button = cv.closest("[data-midi-group-id]")?.querySelector("[data-midi-preview]") || null;
      void b.previewInstrument(cv.dataset.v2Lane, t, button);
    });
  }

  function watchLanes() {
    try {
      new MutationObserver(muts => {
        for (const m of muts) for (const node of m.addedNodes) {
          if (node.nodeType === 1 && (node.matches?.("canvas[data-v2-lane]") || node.querySelector?.("canvas[data-v2-lane]"))) { queueLanes(true); return; }
        }
      }).observe(document.body, { childList: true, subtree: true });
    } catch (_) {}
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => queueLanes(true));
      const observeAll = () => document.querySelectorAll("canvas[data-v2-lane]").forEach(c => { if (!c.dataset.v2Observed) { c.dataset.v2Observed = "1"; ro.observe(c); } });
      setInterval(observeAll, 1000);
    }
    // 자르기 구간·원본이 바뀌면 다시 그린다(보이는 줄이 있을 때만 확인).
    setInterval(() => { if (document.querySelector("canvas[data-v2-lane]")?.offsetParent) queueLanes(false); }, 600);
  }

  // ---------------------------------------------------------------- 재생 막대(채널·볼륨·배속·3D 한 덩어리)
  // 🔊 100% · 채널 | ⏱️ 1.00x | 🎧 3D 를 에디터 재생 막대처럼 한 틀로 묶는다. 이모지는 볼륨·채널 상태를 합쳐 하나만 보이고, 볼륨 버튼 안에 둔다.
  function buildPlaybar() {
    if (document.querySelector(".v2-playbar")) return;
    const muteButton = document.getElementById("muteControlButton");
    const volumeButton = document.getElementById("volumeControlButton");
    const speedButton = document.getElementById("speedControlButton");
    const muteWrap = muteButton?.closest(".compact-control-wrap");
    const volumeWrap = volumeButton?.closest(".compact-control-wrap");
    const speedWrap = speedButton?.closest(".compact-control-wrap");
    const spatial = document.getElementById("spatialRoomBtn");
    const quick = (volumeWrap || muteWrap)?.parentElement;
    if (!quick || !muteWrap || !volumeWrap) return;
    const bar = document.createElement("div");
    bar.className = "v2-playbar";
    const audio = document.createElement("div");
    audio.className = "v2-playbar-seg v2-playbar-audio";
    const icon = document.createElement("span");
    icon.className = "v2-playbar-icon";
    icon.setAttribute("aria-hidden", "true");
    const dot = document.createElement("span");
    dot.className = "v2-playbar-dot";
    dot.setAttribute("aria-hidden", "true");
    dot.textContent = "·";
    quick.insertBefore(bar, muteWrap.parentElement === quick ? muteWrap : volumeWrap);
    volumeButton.prepend(icon);
    audio.append(volumeWrap, dot, muteWrap);
    bar.append(audio);
    if (speedWrap) { speedWrap.classList.add("v2-playbar-seg"); bar.append(speedWrap); }
    if (spatial) { spatial.classList.add("v2-playbar-seg"); bar.append(spatial); }
    const volumeIcon = document.getElementById("volumeControlIcon");
    const muteIcon = document.getElementById("muteControlIcon");
    const sync = () => {
      const v = volumeIcon?.textContent || "🔊";
      const m = muteIcon?.textContent || "🔊";
      icon.textContent = v === "🔇" || m === "🔇" ? "🔇" : m === "🔉" ? "🔉" : "🔊";
    };
    sync();
    try {
      const mo = new MutationObserver(sync);
      [volumeIcon, muteIcon].forEach(node => node && mo.observe(node, { childList: true, characterData: true, subtree: true }));
    } catch (_) {}
  }

  // ---------------------------------------------------------------- 시작
  function start() {
    buildPlaybar();
    build();
    watchLanes();
    queueDraw();
    queueLanes(true);
  }
  window.MobibardV2Roll = Object.freeze({ render, getGhostNotes: () => { const b = bridge(); return b ? ghostNotes(b) : NO_GHOSTS; }, refresh: () => { overviewCache.key = ""; queueDraw(); queueLanes(true); }, previewStart, previewStarted, previewStopped });
  window.addEventListener("mobibard:v2-bridge-ready", () => { buildPlaybar(); build(); queueDraw(); queueLanes(true); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
