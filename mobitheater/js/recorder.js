// 모비시어터 영상 만들기: 곡 처음부터 끝까지 프레임 단위로 그려 H.264 MP4로 만든다(실시간 녹화가 아니라 한 장씩 렌더).
// 오디오는 OfflineAudioContext로 미리 렌더한 뒤 AAC(안 되면 Opus)로 인코딩한다.
(() => {
  "use strict";

  // 해상도 급 = 짧은 쪽 픽셀 수(720p, 1080p …). 화면 비율로 긴 쪽을 정한다.
  const GRADES = { hd: 720, fhd: 1080, qhd: 1440, uhd: 2160 };
  const RATIOS = { landscape: ["16:9", "21:9", "18:9", "4:3", "5:4"], portrait: ["9:16", "9:21", "9:18", "3:4", "4:5"] };
  const even = v => Math.max(2, Math.round(v / 2) * 2);
  function dimensions(grade, ratio) {
    const short = GRADES[grade] || 1080;
    const [a, b] = String(ratio || "16:9").split(":").map(Number);
    const rw = a > 0 ? a : 16, rh = b > 0 ? b : 9;
    return rw >= rh ? [even(short * rw / rh), short] : [short, even(short * rh / rw)];
  }
  // '표준'은 YouTube 업로드 권장 비트레이트(SDR)를 따른다. 고화질은 1.6배, 작은 파일은 절반.
  const BASE_BITRATE = { hd: { 30: 5e6, 60: 7.5e6 }, fhd: { 30: 8e6, 60: 12e6 }, qhd: { 30: 16e6, 60: 24e6 }, uhd: { 30: 40e6, 60: 60e6 } };
  const QUALITY = { high: 1.6, standard: 1, small: 0.5 };
  const AUDIO_BITRATE = { standard: 192000, high: 320000, none: 0 };
  const SAMPLE_RATE = 48000;

  // 같은 급의 16:9 기준 비트레이트를 화면 넓이(픽셀 수)에 비례해 맞춘다.
  const videoBitrate = (res, fps, quality, ratio) => {
    const [w, h] = dimensions(res, ratio), [bw, bh] = dimensions(res, "16:9");
    return Math.round(BASE_BITRATE[res][fps] * (QUALITY[quality] || 1) * (w * h) / (bw * bh));
  };
  const estimateBytes = (o, duration) => (videoBitrate(o.res, o.fps, o.quality, o.ratio) + (AUDIO_BITRATE[o.audio] || 0)) * duration / 8;

  // H.264 레벨: 해상도·프레임에 맞는 가장 낮은 레벨
  function levelHex(w, h, fps) {
    const fs = Math.ceil(w / 16) * Math.ceil(h / 16), mbps = fs * fps;
    const table = [[0x1f, 3600, 108000], [0x20, 5120, 216000], [0x28, 8192, 245760], [0x2a, 8704, 522240], [0x32, 22080, 589824], [0x33, 36864, 983040], [0x34, 36864, 2073600], [0x3c, 139264, 4177920], [0x3d, 139264, 8355840], [0x3e, 139264, 16711680]];
    for (const [lv, maxFs, maxMbps] of table) if (fs <= maxFs && mbps <= maxMbps) return lv.toString(16).toUpperCase().padStart(2, "0");
    return "3E";
  }

  async function pickVideoConfig(w, h, fps, bitrate) {
    if (typeof VideoEncoder === "undefined") return null;
    const lv = levelHex(w, h, fps);
    for (const prof of ["6400", "4D40", "42E0"]) {
      for (const hw of ["prefer-hardware", "no-preference"]) {
        const cfg = { codec: `avc1.${prof}${lv}`, width: w, height: h, bitrate, framerate: fps, hardwareAcceleration: hw, avc: { format: "avc" }, latencyMode: "quality", bitrateMode: "variable" };
        try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return r.config || cfg; } catch (_) {}
      }
    }
    return null;
  }

  async function pickAudioConfig(bitrate) {
    if (!bitrate || typeof AudioEncoder === "undefined") return null;
    const tries = [
      { codec: "mp4a.40.2", kind: "aac", cfg: { codec: "mp4a.40.2", sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate, aac: { format: "aac" } } },
      { codec: "opus", kind: "opus", cfg: { codec: "opus", sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate } },
    ];
    for (const t of tries) {
      try { const r = await AudioEncoder.isConfigSupported(t.cfg); if (r.supported) return { kind: t.kind, config: r.config || t.cfg }; } catch (_) {}
    }
    return null;
  }

  // 이 기기에서 고른 해상도·비율·프레임으로 H.264를 만들 수 있는지 미리 확인한다.
  async function canEncode(res, ratio, fps, quality) {
    const [W, H] = dimensions(res, ratio);
    return Boolean(await pickVideoConfig(W, H, Number(fps) === 60 ? 60 : 30, videoBitrate(res, Number(fps) === 60 ? 60 : 30, quality || "standard", ratio)));
  }
  // ---- 인트로: 커버 이미지 · 제목 · 설명이 서서히 나타났다가 사라진다 ----
  const FONT = '"Pretendard Variable", Pretendard, Inter, system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  const ease = x => { const v = Math.max(0, Math.min(1, x)); return v * v * (3 - 2 * v); };
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  // 이미지를 칸에 꽉 채워(넘치는 쪽은 잘라) 그린다.
  function drawCover(ctx, img, x, y, w, h) {
    const iw = img.width || 1, ih = img.height || 1, sc = Math.max(w / iw, h / ih);
    const sw = w / sc, sh = h / sc;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
  }
  const hexRgb = hex => { const v = parseInt(String(hex || "#000000").slice(1), 16) || 0; return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
  // 줄바꿈: 띄어쓰기 단위로 나누고, 한 단어가 너무 길면(한중일 문장 등) 글자 단위로 자른다.
  function wrapLines(ctx, text, maxW, maxLines) {
    const out = [];
    for (const para of String(text || "").split(/\n/)) {
      let line = "";
      const tokens = para.split(/(\s+)/);
      for (let tok of tokens) {
        if (ctx.measureText(line + tok).width <= maxW) { line += tok; continue; }
        if (line.trim()) { out.push(line.trimEnd()); line = ""; tok = tok.trimStart(); }
        if (ctx.measureText(tok).width <= maxW) { line = tok; continue; }
        for (const ch of tok) { if (line && ctx.measureText(line + ch).width > maxW) { out.push(line); line = ""; } line += ch; }
      }
      if (line.trim()) out.push(line.trimEnd());
    }
    if (out.length > maxLines) { out.length = maxLines; out[maxLines - 1] = out[maxLines - 1].replace(/.{0,2}$/, "…"); }
    return out;
  }
  // t: 인트로 시작부터 흐른 초. 0~0.7초 나타남, 끝 0.9초 사라짐.
  // 배경은 뒤의 시어터 화면(source)을 어둡게 흐려 깔고, 사라질 때 또렷한 화면으로 돌아온다.
  function drawIntro(ctx, W, H, t, intro, source) {
    const D = intro.duration, fin = 0.7, fout = 0.9;
    if (t >= D) return;
    const alpha = t < fin ? ease(t / fin) : (t > D - fout ? 1 - ease((t - (D - fout)) / fout) : 1);
    const enter = ease(t / 1.1), exit = t > D - fout ? ease((t - (D - fout)) / fout) : 0;
    const S = Math.min(W, H);
    ctx.save();
    ctx.globalAlpha = alpha;
    // 배경: 시어터 화면을 어둡게 흐린다(가장자리가 비지 않게 조금 크게 그린다).
    if (source) {
      ctx.save();
      ctx.filter = `blur(${Math.max(2, Math.round(S * 0.022))}px) brightness(0.62) saturate(1.1)`;
      const pad = S * 0.05;
      ctx.drawImage(source, -pad, -pad, W + pad * 2, H + pad * 2);
      ctx.restore();
    }
    // 블러 배경색: 검정은 은은하게, 색을 고르면 그 색이 비치도록 조금 더 진하게 덮는다.
    const [br, bg, bb] = hexRgb(intro.blurColor);
    const black = br + bg + bb < 40;
    ctx.fillStyle = black ? "rgba(4, 5, 12, 0.42)" : `rgba(${br}, ${bg}, ${bb}, 0.58)`;
    ctx.fillRect(0, 0, W, H);
    const vign = ctx.createRadialGradient(W / 2, H / 2, S * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    vign.addColorStop(0, "rgba(0,0,0,0)"); vign.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = vign; ctx.fillRect(0, 0, W, H);

    // 내용: 넓은 화면은 커버 왼쪽·글 오른쪽, 좁은 화면은 위아래로 쌓는다.
    const wide = W / H >= 1.25;
    const scale = 0.965 + 0.035 * enter + 0.03 * exit;
    const rise = (1 - enter) * S * 0.025 - exit * S * 0.015;
    const title = String(intro.title || "").trim(), desc = String(intro.desc || "").trim();
    const titleSize = S * (wide ? 0.068 : 0.062), descSize = S * (wide ? 0.034 : 0.032);
    const coverSize = intro.cover ? (wide ? S * 0.5 : Math.min(W * 0.66, H * 0.34)) : 0;
    const textW = wide ? (intro.cover ? W * 0.4 : W * 0.7) : W * 0.82;
    ctx.font = `700 ${titleSize}px ${FONT}`;
    const titleLines = title ? wrapLines(ctx, title, textW, 2) : [];
    ctx.font = `400 ${descSize}px ${FONT}`;
    const descLines = desc ? wrapLines(ctx, desc, textW, 3) : [];
    const titleLH = titleSize * 1.22, descLH = descSize * 1.5, gapTD = desc && title ? S * 0.03 : 0;
    const textH = titleLines.length * titleLH + gapTD + descLines.length * descLH;
    const gapCT = intro.cover && (title || desc) ? (wide ? S * 0.07 : S * 0.05) : 0;
    let cx, cy, tx, ty, align;
    if (wide) {
      const totalW = coverSize + gapCT + (title || desc ? textW : 0);
      const left = (W - totalW) / 2;
      cx = left; cy = (H - coverSize) / 2;
      tx = left + coverSize + gapCT; ty = (H - textH) / 2; align = intro.cover ? "left" : "center";
      if (!intro.cover) tx = W / 2;
    } else {
      const totalH = coverSize + gapCT + textH;
      const top = (H - totalH) / 2;
      cx = (W - coverSize) / 2; cy = top; tx = W / 2; ty = top + coverSize + gapCT; align = "center";
    }
    ctx.translate(W / 2, H / 2 + rise); ctx.scale(scale, scale); ctx.translate(-W / 2, -H / 2);
    if (intro.cover) {
      const r = S * 0.03;
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.55)"; ctx.shadowBlur = S * 0.06; ctx.shadowOffsetY = S * 0.015;
      roundRect(ctx, cx, cy, coverSize, coverSize, r); ctx.fillStyle = "#000"; ctx.fill();
      ctx.restore();
      ctx.save(); roundRect(ctx, cx, cy, coverSize, coverSize, r); ctx.clip(); drawCover(ctx, intro.cover, cx, cy, coverSize, coverSize); ctx.restore();
      ctx.save(); roundRect(ctx, cx, cy, coverSize, coverSize, r); ctx.strokeStyle = "rgba(255,255,255,0.14)"; ctx.lineWidth = Math.max(1, S * 0.002); ctx.stroke(); ctx.restore();
    }
    ctx.textAlign = align; ctx.textBaseline = "top";
    ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = S * 0.02;
    // 제목·설명은 커버보다 살짝 늦게 올라온다.
    const textIn = ease((t - 0.15) / 1.0);
    ctx.globalAlpha = alpha * textIn;
    let y = ty + (1 - textIn) * S * 0.02;
    ctx.fillStyle = "#f4f6ff"; ctx.font = `700 ${titleSize}px ${FONT}`;
    for (const line of titleLines) { ctx.fillText(line, tx, y); y += titleLH; }
    y += gapTD;
    ctx.fillStyle = "rgba(232, 236, 255, 0.78)"; ctx.font = `400 ${descSize}px ${FONT}`;
    for (const line of descLines) { ctx.fillText(line, tx, y); y += descLH; }
    ctx.restore();
  }

  const supported = () => typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
  const tick = () => new Promise(r => setTimeout(r, 0));

  // 오디오를 구간(CHUNK_SEC)마다 따로 렌더해 더한다.
  // 곡 전체 노트를 한 OfflineAudioContext에 한꺼번에 걸면 아직 울리지 않은 노드까지 매 블록 처리해서
  // 긴 곡에서는 거의 멈춘 것처럼 느려진다. 구간마다 그 구간에서 시작하는 노트만 걸고, 울림이 남는 꼬리까지 렌더해 겹쳐 더한다.
  // 소리 합성과 공간 사운드는 선형이라 나눠 렌더해 더해도 결과가 같다.
  const CHUNK_SEC = 12, TAIL_SEC = 4, PREROLL = 0.02;
  async function renderAudio(opts, duration, pad, check) {
    const total = Math.ceil(duration * SAMPLE_RATE);
    const L = new Float32Array(total), R = new Float32Array(total);
    const shared = { scheduledIds: new Set() };
    // 노트 준비(사운드폰트 샘플 연결)는 한 번만 한다. 샘플 버퍼는 컨텍스트와 관계없이 다시 쓸 수 있다.
    const probe = opts.buildAudioGraph(new OfflineAudioContext(2, 1, SAMPLE_RATE), null);
    const prepared = probe.prepared, gainScale = probe.gainScale;
    const chunks = Math.max(1, Math.ceil(duration / CHUNK_SEC));
    let index = 0;
    for (let c = 0; c < chunks; c++) {
      check();
      const A = c * CHUNK_SEC, B = Math.min(duration, A + CHUNK_SEC);
      const startSong = A - pad, endSong = B - pad;
      // 이 구간에서 시작하는 노트 중 가장 늦게 끝나는 곳까지(슬러로 이어진 음 포함) 렌더한다.
      while (index < prepared.length && prepared[index].start < startSong) index++;
      let reach = B;
      {
        for (let i = index; i < prepared.length && prepared[i].start < endSong; i++) {
          let n = prepared[i], end = n.noteEnd;
          for (let k = n.slurNext; k; k = k.slurNext) end = Math.max(end, k.noteEnd);
          reach = Math.max(reach, end + pad);
        }
      }
      const from = Math.max(0, A - PREROLL);
      const len = Math.max(1, Math.ceil((Math.min(duration + TAIL_SEC, reach + TAIL_SEC) - from) * SAMPLE_RATE));
      const off = new OfflineAudioContext(2, len, SAMPLE_RATE);
      const graph = opts.buildAudioGraph(off, { prepared, gainScale });
      window.MabiSoundBank.schedulePreparedNotes(off, prepared, {
        baseTime: pad - from, fromSec: 0, playbackSpeed: 1, windowStart: 0, windowEnd: c === chunks - 1 ? Infinity : endSong, startIndex: index,
        destination: graph.destination, destinationsByPart: graph.destinationsByPart,
        activeSources: null, scheduledIds: shared.scheduledIds, minLeadTime: 0.005, gainScale,
      });
      const buf = await off.startRendering();
      const at = Math.round(from * SAMPLE_RATE);
      const bl = buf.getChannelData(0), br = buf.numberOfChannels > 1 ? buf.getChannelData(1) : bl;
      const n = Math.min(bl.length, total - at);
      for (let i = 0; i < n; i++) { L[at + i] += bl[i]; R[at + i] += br[i]; }
      opts.onProgress?.({ stage: "audio", frac: (c + 1) / chunks });
      await tick();
    }
    return { numberOfChannels: 2, length: total, getChannelData: ch => (ch ? R : L) };
  }

  // opts: { song, res, fps, quality, audio, lookahead, buildAudioGraph(ctx), onProgress({stage, frac, frame, frames}), onPreview(canvas), signal:{cancelled} }
  async function record(opts) {
    const [W, H] = dimensions(opts.res, opts.ratio);
    const fps = Number(opts.fps) === 60 ? 60 : 30;
    // 인트로가 시작 공백보다 길면 그만큼 앞에 시간을 더해 첫 노트가 인트로가 끝난 뒤 울리게 한다.
    const intro = opts.intro && opts.intro.duration > 0 ? opts.intro : null;
    const pad = intro ? Math.max(0, intro.duration - (Number(opts.leadIn) || 0)) : 0;
    const duration = opts.song.duration + pad;
    const frames = Math.max(1, Math.ceil(duration * fps));
    const vbr = videoBitrate(opts.res, fps, opts.quality, opts.ratio);
    const vcfg = await pickVideoConfig(W, H, fps, vbr);
    if (!vcfg) { const e = new Error("no-video-codec"); e.code = "no-video-codec"; throw e; }
    const acfg = await pickAudioConfig(AUDIO_BITRATE[opts.audio] || 0);
    const audioWanted = (AUDIO_BITRATE[opts.audio] || 0) > 0;

    const mux = window.MobiMp4.createMuxer({
      video: { width: W, height: H, fps, timescale: fps * 1000 },
      audio: acfg ? { codec: acfg.kind, sampleRate: SAMPLE_RATE, channels: 2, bitrate: acfg.config.bitrate } : null,
    });
    let failure = null;
    const check = () => { if (failure) throw failure; if (opts.signal?.cancelled) { const e = new Error("cancelled"); e.code = "cancelled"; throw e; } };

    // ---- 오디오: 오프라인 렌더 → 인코딩 ----
    if (acfg) {
      opts.onProgress?.({ stage: "audio", frac: 0 });
      const buffer = await renderAudio(opts, duration, pad, check);
      check();
      const aenc = new AudioEncoder({
        output: (chunk, meta) => {
          if (meta?.decoderConfig?.description) mux.setAudioDescription(meta.decoderConfig.description);
          const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
          mux.addAudioChunk(d, chunk.timestamp, chunk.duration || Math.round(1024 / SAMPLE_RATE * 1e6));
        },
        error: e => { failure = e; },
      });
      aenc.configure(acfg.config);
      const L = buffer.getChannelData(0), R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
      const block = 4800;
      for (let i = 0; i < L.length; i += block) {
        const n = Math.min(block, L.length - i);
        const data = new Float32Array(n * 2); data.set(L.subarray(i, i + n), 0); data.set(R.subarray(i, i + n), n);
        const ad = new AudioData({ format: "f32-planar", sampleRate: SAMPLE_RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / SAMPLE_RATE * 1e6), data });
        aenc.encode(ad); ad.close();
        if (aenc.encodeQueueSize > 20) await tick();
        check();
      }
      await aenc.flush(); aenc.close();
      check();
    }

    // ---- 영상: 프레임마다 그려서 인코딩 ----
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const r = window.MobiTheaterRenderer.create(canvas, { size: [W, H], preserveDrawingBuffer: true });
    if (!r) throw new Error("WebGL2");
    r.setLookahead(opts.lookahead);
    r.setFullKeyboard?.(Boolean(opts.fullKeyboard));
    r.setStyle?.(opts.style);
    if (opts.orbit) r.setOrbit?.(opts.orbit);
    r.setCameraMode?.(opts.camera);
    r.setNotes(opts.song.notes);
    // 인트로가 보이는 동안에만 시어터 화면 위에 인트로를 겹쳐 그릴 2D 캔버스
    let comp = null, cctx = null;
    if (intro) { comp = document.createElement("canvas"); comp.width = W; comp.height = H; cctx = comp.getContext("2d"); }
    const venc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description) mux.setVideoDescription(meta.decoderConfig.description);
        const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
        mux.addVideoChunk(d, chunk.timestamp, chunk.duration, chunk.type === "key");
      },
      error: e => { failure = e; },
    });
    venc.configure(vcfg);
    const frameUs = 1e6 / fps;
    const started = performance.now();
    try {
      for (let i = 0; i < frames; i++) {
        const t = i / fps;
        r.render(t - pad, true, { now: t, dt: 1 / fps });
        let source = canvas;
        if (intro && t < intro.duration) {
          cctx.globalAlpha = 1; cctx.drawImage(canvas, 0, 0);
          drawIntro(cctx, W, H, t, intro, canvas);
          source = comp;
        }
        const frame = new VideoFrame(source, { timestamp: Math.round(i * frameUs), duration: Math.round(frameUs) });
        venc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
        frame.close();
        while (venc.encodeQueueSize > 3) { await tick(); check(); }
        if (i % 6 === 0) {
          const elapsed = (performance.now() - started) / 1000;
          opts.onProgress?.({ stage: "video", frac: (i + 1) / frames, frame: i + 1, frames, eta: elapsed / (i + 1) * (frames - i - 1) });
          if (i % 24 === 0) opts.onPreview?.(source);
          await tick();
        }
        check();
      }
      await venc.flush();
      check();
    } finally {
      try { venc.close(); } catch (_) {}
      r.dispose?.();
    }
    opts.onProgress?.({ stage: "video", frac: 1, frame: frames, frames, eta: 0 });
    const blob = new Blob(mux.finalize(), { type: "video/mp4" });
    return { blob, audioKind: acfg?.kind || null, audioMissing: audioWanted && !acfg };
  }

  window.MobiTheaterRecorder = Object.freeze({ record, supported, canEncode, drawIntro, estimateBytes, dimensions, GRADES, RATIOS });
})();
