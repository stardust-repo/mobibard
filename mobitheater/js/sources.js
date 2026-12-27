// 모비시어터: Player와 같은 방식으로 원본 파일을 읽는 보조 모듈.
//  - 음악 파일 변환기(MusicXML, Guitar Pro, 게임 음원 …)에 필요한 부속 스크립트를 파일을 열 때만 불러온다(Player와 같은 표).
//  - 3MLE(.mml 프로젝트), 마비코(MabiIcco .mmi) 텍스트에서 채널 MML을 꺼낸다(Player의 읽기 규칙을 옮김).
(() => {
  "use strict";

  // ---- 변환기 부속 스크립트 (player/js/app.js 의 FORMAT_RUNTIME_* 와 같은 표) ----
  const RUNTIME_REV = "20261215-fx5";
  const SCRIPTS = Object.freeze({
    notation: "../plugins/formats/notation/notation-utils.js",
    consoleGm: "../plugins/formats/console-gm-normalizer.js",
    xsf: "../plugins/formats/xsf/xsf-container.js",
    playstation: "../plugins/formats/playstation/playstation-sequence.js",
    akao: "../plugins/formats/playstation/akao-sequence.js",
    nintendo: "../plugins/formats/nintendo/nintendo-sequence.js",
    musicxml: "../plugins/formats/musicxml/musicxml-to-midi.js",
    finaleMus: "../plugins/formats/finale/finale-mus-to-midi.js",
    finaleMusx: "../plugins/formats/finale/finale-musx-to-midi.js",
    mnx: "../plugins/formats/mnx/mnx-to-midi.js",
    musescore: "../plugins/formats/musescore/musescore-to-midi.js",
    gp3: "../plugins/formats/guitarpro/vendor/guitarpro-parser/gp3-browser.js",
    gp5: "../plugins/formats/guitarpro/vendor/parse-gp5/index.js",
    guitarpro: "../plugins/formats/guitarpro/guitarpro-local.js",
    vocal: "../plugins/formats/vocal/vocal-format-parsers.js",
    legacyPc: "../plugins/formats/legacy-pc/legacy-pc-sequence.js",
    tracker: "../plugins/formats/tracker/tracker-sequence.js",
    segaSaturn: "../plugins/formats/sega/sega-saturn-sequence.js",
    segaLogged: "../plugins/formats/sega/sega-logged-sequence.js",
  });
  const BY_ID = Object.freeze({
    "midi": [],
    "playstation-sequence": ["consoleGm", "playstation"],
    "nintendo-sequence": ["consoleGm", "nintendo"],
    "playstation-xsf": ["consoleGm", "xsf", "playstation", "akao"],
    "nintendo-xsf": ["consoleGm", "xsf", "nintendo"],
    "musicxml": ["notation", "musicxml"],
    "finale-mus": ["notation", "finaleMus"],
    "finale-musx": ["notation", "finaleMusx"],
    "mnx": ["notation", "mnx"],
    "musescore": ["notation", "musescore"],
    "gp3": ["notation", "gp3", "guitarpro"],
    "gp5": ["notation", "gp5", "guitarpro"],
    "vsq": ["vocal"], "vsqx": ["vocal"], "vpr": ["vocal"], "ust": ["vocal"], "ustx": ["vocal"], "svp": ["vocal"], "s5p": ["vocal"], "ccs": ["vocal"],
    "xmi": ["legacyPc"], "hmp": ["legacyPc"], "hmi": ["legacyPc"],
    "tracker-module": ["tracker"],
    "sega-saturn-sequence": ["segaSaturn"],
    "sega-megadrive-xgm": ["segaSaturn"],
    "sega-vgm": ["segaLogged"], "sega-gym": ["segaLogged"], "s98": ["segaLogged"],
  });
  const loading = new Map();
  function loadScript(path) {
    const url = new URL(path, location.href);
    url.searchParams.set("v", "5.1.0");
    url.searchParams.set("rev", RUNTIME_REV);
    const key = url.href;
    if (loading.has(key)) return loading.get(key);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = key; s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`format module: ${path}`));
      document.head.appendChild(s);
    }).catch(err => { loading.delete(key); throw err; });
    loading.set(key, p);
    return p;
  }
  async function loadKeys(keys) {
    // 순서대로: 몇몇 변환기는 읽힐 때 notation/console GM 도우미를 붙잡는다.
    for (const k of Array.from(new Set(keys))) if (SCRIPTS[k]) await loadScript(SCRIPTS[k]);
  }
  async function ensureFormatRuntime(name, type, bytes) {
    const core = window.MabiMusicFormats;
    if (!core) return;
    let generic = Boolean(core.isGenericContainer?.(name, type));
    let format = generic ? null : core.findFormat?.(name, type, bytes);
    try {
      const mac = window.MabiUtils?.inspectMacBinary?.(bytes);
      const inner = String(mac?.fileName || "").trim();
      if (inner) { const f = core.findFormat?.(inner, "", mac?.data || bytes); if (f) { format = f; generic = false; } }
    } catch (_) {}
    if (format?.id) { await loadKeys(BY_ID[format.id] || []); return; }
    if (generic) await loadKeys(Object.values(BY_ID).flat());
  }

  // ---- 텍스트 공통 ----
  function decodeText(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let text = "";
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(u8); }
    catch (_) { try { text = new TextDecoder("euc-kr").decode(u8); } catch (__) { text = new TextDecoder().decode(u8); } }
    return text.replace(/^﻿/, "");
  }
  function looksLikeMmlPart(value) {
    const s = String(value || "").trim();
    if (!s || /[^cdefgabronltv<>+#\-&.0-9\s]/i.test(s) || !/[cdefgabronrltv<>]/i.test(s)) return false;
    try {
      const parsed = window.MabiMml.parseMabinogiMml(`MML@${s};`, { maxParts: 1 });
      const part = parsed.parts?.[0];
      return Boolean(part && (part.notes.length || part.tempos?.length || /[rR]/.test(s)));
    } catch (_) { return false; }
  }

  // ---- MabiIcco(.mmi): 템포·시작 위치를 MML 안으로 옮긴다 (Player 와 같은 규칙) ----
  const REST_TICKS = [[384, "r1"], [192, "r2"], [96, "r4"], [48, "r8"], [24, "r16"], [12, "r32"], [6, "r64"]];
  function ticksToRests(ticks) {
    let left = Math.max(0, Math.round(Number(ticks) || 0)), out = "";
    for (const [size, tok] of REST_TICKS) while (left >= size) { out += tok; left -= size; }
    return out;
  }
  function scanBeats(part) {
    const src = String(part || ""); const starts = [];
    let i = 0, beat = 0, defLen = 4, defDots = 0;
    const num = () => { const m = /^\d+/.exec(src.slice(i)); if (!m) return null; i += m[0].length; return Number(m[0]); };
    const dots = () => { let n = 0; while (src[i] === ".") { n++; i++; } return n; };
    const beatsOf = (len, d) => { let b = 4 / Math.max(1, len), add = b / 2; for (let k = 0; k < d; k++) { b += add; add /= 2; } return b; };
    while (i < src.length) {
      const ch = src[i].toLowerCase();
      if ("cdefgabr".includes(ch)) {
        starts.push({ index: i, beat }); i++;
        if (ch !== "r" && "+#-".includes(src[i] || "")) i++;
        const len = num(), d = dots();
        beat += len ? beatsOf(len, d) : beatsOf(defLen, defDots + d);
      } else if (ch === "n") { starts.push({ index: i, beat }); i++; num(); beat += beatsOf(defLen, defDots + dots()); }
      else if (ch === "l") { i++; const len = num(); const d = dots(); if (len) { defLen = len; defDots = d; } }
      else i++;
    }
    return { starts, total: beat };
  }
  function insertTempos(part, events) {
    let out = String(part || "");
    const list = (events || []).filter(e => Number.isFinite(Number(e?.beat)) && Number.isFinite(Number(e?.bpm)))
      .map(e => ({ beat: Math.max(0, Number(e.beat)), bpm: Math.round(Number(e.bpm)) })).sort((a, b) => a.beat - b.beat);
    if (!list.length) return out;
    const { starts, total } = scanBeats(out);
    const inserts = []; let tail = "", tailBeat = total;
    for (const ev of list) {
      const hit = starts.find(it => it.beat >= ev.beat - 1e-6);
      if (hit) inserts.push({ index: hit.index, text: `t${ev.bpm}` });
      else { if (ev.beat > tailBeat + 1e-6) { tail += ticksToRests((ev.beat - tailBeat) * 96); tailBeat = ev.beat; } tail += `t${ev.bpm}`; }
    }
    for (const it of inserts.sort((a, b) => b.index - a.index)) out = out.slice(0, it.index) + it.text + out.slice(it.index);
    return out + tail;
  }
  // 반환: [{ name, value, target }] — target 은 모비바드 악기 id(없으면 "")
  function readMmi(text) {
    const M = window.MabiMmi;
    if (!M) throw new Error("MabiIcco module missing");
    const opts = { isMmlPart: looksLikeMmlPart };
    const cands = M.extractCandidates(text, { isMmlPart: looksLikeMmlPart, nameOptions: opts });
    const globalTempo = (cands.find(c => Array.isArray(c.mmiGlobalTempoEvents) && c.mmiGlobalTempoEvents.length)?.mmiGlobalTempoEvents) || [];
    return cands.map((c, i) => {
      let value = M.normalizeLegacyLengths(M.cleanupMmlValue(c.value || ""));
      if (globalTempo.length) value = value.replace(/t\d+/gi, "");
      const startTick = Math.max(0, Number(c.mmiStartTick) || 0);
      if (startTick > 0) value = ticksToRests(startTick) + value;
      if (globalTempo.length) value = insertTempos(value, globalTempo);
      return { name: String(c.name || c.mmiTrackName || "").trim() || `Ch ${i + 1}`, value, target: String(c.mmiTarget || ""), instrumentName: String(c.mmiInstrumentName || "") };
    }).filter(p => p.value.trim());
  }

  // ---- 3MLE: [Channel n] 블록마다 MML 한 줄씩 (Player 와 같은 규칙) ----
  function clampInt(v, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(Number(v) || 0))); }
  function cleanupCode(value) {
    let s = String(value || "");
    s = s.replace(/\bEXx[^\s]*/gi, "");
    s = s.replace(/[Yy]\s*\d+\s*,\s*-?\d+/g, "");
    s = s.replace(/@\s*-?\d+/g, "");
    s = s.replace(/~\s*-?\d+(?:\s*,\s*-?\d+)*/g, "");
    s = s.replace(/[Vv]\s*(\d+)/g, (_, raw) => { const n = Math.max(0, Number(raw) || 0); return `v${clampInt(n > 15 ? Math.min(127, n) * 15 / 127 : n, 0, 15)}`; });
    s = s.replace(/[^cdefgabronltv<>+#\-&.0-9*,\s]/gi, "");
    return s.replace(/\s+/g, "").trim();
  }
  function cleanupLine(line) {
    let s = String(line || "");
    if (!s.trim() || /^\s*\/\//.test(s)) return "";
    s = s.replace(/^\s*\/\*\s*M\s*\d+\s*\*\/\s*/i, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/g, "");
    return cleanupCode(s);
  }
  function sectionBlock(text, sectionName) {
    const esc = String(sectionName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp(`^\\s*\\[${esc}\\]\\s*$`, "im").exec(text);
    if (!m) return "";
    const start = m.index + m[0].length;
    const next = /^\s*\[[^\]]+\]\s*$/gim; next.lastIndex = start;
    const n = next.exec(text);
    return text.slice(start, n ? n.index : text.length);
  }
  function globalTempo3mle(text) {
    for (const src of [sectionBlock(text, "Channel1"), text].filter(Boolean)) {
      for (const line of src.split(/\r?\n/)) {
        const m = /(?:^|[^a-z])t\s*(\d{2,3})/i.exec(cleanupLine(line));
        if (m) { const bpm = clampInt(m[1], 32, 255); if (bpm) return `t${bpm}`; }
      }
      const raw = /(?:^|[^a-z])t\s*(\d{2,3})/i.exec(src);
      if (raw) { const bpm = clampInt(raw[1], 32, 255); if (bpm) return `t${bpm}`; }
    }
    return "";
  }
  function is3mle(text) { return !/^\s*MML\s*@/i.test(text) && /^\s*\[Channel\s*\d+\]\s*$/im.test(text); }
  function read3mle(text) {
    const headers = []; const re = /^\s*\[([^\]]+)\]\s*$/gim; let m;
    while ((m = re.exec(text))) headers.push({ title: String(m[1] || "").trim(), index: m.index, end: re.lastIndex });
    const tempo = globalTempo3mle(text);
    const channelInfo = window.MabiThreeMle?.readChannelInfo(text);
    const out = [];
    for (let i = 0; i < headers.length; i++) {
      const ch = /^Channel\s*(\d+)$/i.exec(headers[i].title);
      if (!ch) continue;
      const block = text.slice(headers[i].end, headers[i + 1]?.index ?? text.length);
      const codes = window.MabiThreeMle.splitChannelParts(cleanupCode(block.split(/\r?\n/).map(cleanupLine).filter(Boolean).join("")))
        .map((code) => window.MabiMmi.normalizeLegacyLengths(code))
        .filter((code) => /[cdefgabn]/i.test(code) && looksLikeMmlPart(code));
      let name = "";
      for (const line of block.split(/\r?\n/)) {
        const nm = /^\s*\/\/\s*(.+?)\s*$/.exec(line);
        if (!nm || /^#/.test(nm[1]) || /^(initialize|init|using_extension|using_channel)$/i.test(nm[1].trim())) continue;
        name = nm[1].trim(); break;
      }
      const info = channelInfo?.get(Number(ch[1]));
      for (const code of codes) out.push({ name: name || info?.name || `Ch ${Number(ch[1]) || out.length + 1}`, value: tempo && !/^t\s*\d+/i.test(code) ? tempo + code : code, target: info?.target || "" });
    }
    return out;
  }

  window.MobiTheaterSources = Object.freeze({ ensureFormatRuntime, decodeText, is3mle, read3mle, readMmi });
})();
