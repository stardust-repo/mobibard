// 작은 MP4 조립기: WebCodecs가 만든 H.264(avc) 영상과 AAC·Opus 오디오 조각을 하나의 .mp4로 묶는다.
// 구조: ftyp → mdat(조각들) → moov(목차). 조각은 들어온 순서대로 mdat에 쌓고, 끝날 때 목차를 쓴다.
(root => {
  "use strict";

  const enc = new TextEncoder();
  const concat = parts => {
    let n = 0; for (const p of parts) n += p.length;
    const out = new Uint8Array(n); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  const u8 = v => Uint8Array.of(v & 255);
  const u16 = v => Uint8Array.of((v >> 8) & 255, v & 255);
  const i16 = v => u16(v < 0 ? v + 65536 : v);
  const u24 = v => Uint8Array.of((v >> 16) & 255, (v >> 8) & 255, v & 255);
  const u32 = v => Uint8Array.of((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const i32 = v => u32(v < 0 ? v + 4294967296 : v);
  const u64 = v => { const hi = Math.floor(v / 4294967296), lo = v - hi * 4294967296; return concat([u32(hi), u32(lo)]); };
  const str = s => enc.encode(s);
  const zeros = n => new Uint8Array(n);
  const box = (type, ...payload) => { const body = concat(payload); return concat([u32(body.length + 8), str(type), body]); };
  const fullBox = (type, version, flags, ...payload) => box(type, u8(version), u24(flags), ...payload);
  const MATRIX = concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);
  const toBytes = d => d instanceof Uint8Array ? d : (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d));

  // 같은 값이 이어지면 (개수, 값) 한 쌍으로 줄인다.
  const runs = values => {
    const out = [];
    for (const v of values) { const last = out[out.length - 1]; if (last && last[1] === v) last[0]++; else out.push([1, v]); }
    return out;
  };

  // 기술자 길이(MPEG-4 descriptor)
  const descLen = n => n < 128 ? u8(n) : Uint8Array.of(0x80 | ((n >> 21) & 127), 0x80 | ((n >> 14) & 127), 0x80 | ((n >> 7) & 127), n & 127);
  const desc = (tag, ...payload) => { const body = concat(payload); return concat([u8(tag), descLen(body.length), body]); };

  function createMuxer(options) {
    const tracks = [];
    if (options.video) tracks.push({ kind: "video", id: 0, ...options.video, timescale: options.video.timescale || 90000, samples: [] });
    if (options.audio) tracks.push({ kind: "audio", id: 0, ...options.audio, timescale: options.audio.sampleRate, samples: [] });
    tracks.forEach((t, i) => { t.id = i + 1; });
    const video = tracks.find(t => t.kind === "video"), audio = tracks.find(t => t.kind === "audio");
    const chunks = [];
    let mdatBytes = 0;

    function add(track, data, timestampUs, durationUs, key) {
      if (!track) return;
      const bytes = toBytes(data).slice();
      track.samples.push({ offset: mdatBytes, size: bytes.length, pts: timestampUs, dur: durationUs, key: Boolean(key) });
      chunks.push(bytes); mdatBytes += bytes.length;
    }

    function stblVideo(t, base) {
      const n = t.samples.length;
      const frameDur = Math.max(1, Math.round(t.timescale / t.fps));
      // 화면 표시 시각(pts)과 디코딩 순서가 어긋나면(B-프레임) ctts로 보정한다.
      const ptsTicks = t.samples.map(s => Math.round(s.pts * t.timescale / 1e6));
      const offsets = ptsTicks.map((p, i) => p - i * frameDur);
      const minOff = Math.min(0, ...offsets);
      const shift = -minOff;
      const ctts = offsets.map(o => o + shift);
      const needCtts = ctts.some(o => o !== 0);
      const avcC = box("avcC", toBytes(t.description));
      const entry = box("avc1", zeros(6), u16(1), u16(0), u16(0), zeros(12), u16(t.width), u16(t.height),
        u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x0018), i16(-1), avcC,
        box("pasp", u32(1), u32(1)));
      const parts = [
        fullBox("stsd", 0, 0, u32(1), entry),
        fullBox("stts", 0, 0, u32(1), u32(n), u32(frameDur)),
      ];
      if (needCtts) { const r = runs(ctts); parts.push(fullBox("ctts", 0, 0, u32(r.length), ...r.map(([c, v]) => concat([u32(c), u32(v)])))); }
      const keys = []; t.samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
      if (keys.length && keys.length < n) parts.push(fullBox("stss", 0, 0, u32(keys.length), ...keys.map(k => u32(k))));
      parts.push(fullBox("stsc", 0, 0, u32(1), u32(1), u32(1), u32(1)));
      parts.push(fullBox("stsz", 0, 0, u32(0), u32(n), ...t.samples.map(s => u32(s.size))));
      parts.push(fullBox("co64", 0, 0, u32(n), ...t.samples.map(s => u64(base + s.offset))));
      return { stbl: box("stbl", ...parts), duration: n * frameDur, shift };
    }

    function stblAudio(t, base) {
      const n = t.samples.length;
      const durs = t.samples.map(s => Math.max(1, Math.round(s.dur * t.timescale / 1e6)));
      let entry;
      if (t.codec === "opus") {
        // dOps(빅엔디언). 인코더가 준 OpusHead가 있으면 거기서 pre-skip을 가져온다.
        let preSkip = 312;
        const head = t.description ? toBytes(t.description) : null;
        if (head && head.length >= 12 && String.fromCharCode(...head.slice(0, 8)) === "OpusHead") preSkip = head[10] | (head[11] << 8);
        t.preSkip = preSkip;
        const dOps = box("dOps", u8(0), u8(t.channels), u16(preSkip), u32(t.sampleRate), i16(0), u8(0));
        entry = box("Opus", zeros(6), u16(1), zeros(8), u16(t.channels), u16(16), u16(0), u16(0), u32(48000 * 65536), dOps);
      } else {
        const asc = toBytes(t.description);
        const esds = fullBox("esds", 0, 0, desc(0x03, u16(t.id), u8(0),
          desc(0x04, u8(0x40), u8(0x15), u24(0), u32(t.bitrate || 0), u32(t.bitrate || 0), desc(0x05, asc)),
          desc(0x06, u8(0x02))));
        entry = box("mp4a", zeros(6), u16(1), zeros(8), u16(t.channels), u16(16), u16(0), u16(0), u32((t.sampleRate % 65536) * 65536), esds);
      }
      const r = runs(durs);
      const stbl = box("stbl",
        fullBox("stsd", 0, 0, u32(1), entry),
        fullBox("stts", 0, 0, u32(r.length), ...r.map(([c, v]) => concat([u32(c), u32(v)]))),
        fullBox("stsc", 0, 0, u32(1), u32(1), u32(1), u32(1)),
        fullBox("stsz", 0, 0, u32(0), u32(n), ...t.samples.map(s => u32(s.size))),
        fullBox("co64", 0, 0, u32(n), ...t.samples.map(s => u64(base + s.offset))));
      return { stbl, duration: durs.reduce((a, b) => a + b, 0), shift: 0 };
    }

    function trak(t, base, movieTimescale) {
      const built = t.kind === "video" ? stblVideo(t, base) : stblAudio(t, base);
      const mediaDur = built.duration;
      const movieDur = Math.round(mediaDur / t.timescale * movieTimescale);
      t.movieDur = movieDur;
      const isV = t.kind === "video";
      const tkhd = fullBox("tkhd", 0, 3, u32(0), u32(0), u32(t.id), u32(0), u32(movieDur), zeros(8), u16(0), u16(0),
        u16(isV ? 0 : 0x0100), u16(0), MATRIX, u32(isV ? t.width * 65536 : 0), u32(isV ? t.height * 65536 : 0));
      const edts = built.shift ? box("edts", fullBox("elst", 0, 0, u32(1), u32(movieDur), i32(built.shift), u16(1), u16(0))) : new Uint8Array(0);
      const mdhd = fullBox("mdhd", 0, 0, u32(0), u32(0), u32(t.timescale), u32(mediaDur), u16(0x55c4), u16(0));
      const hdlr = fullBox("hdlr", 0, 0, u32(0), str(isV ? "vide" : "soun"), zeros(12), str(isV ? "VideoHandler\0" : "SoundHandler\0"));
      const xmhd = isV ? fullBox("vmhd", 0, 1, u16(0), u16(0), u16(0), u16(0)) : fullBox("smhd", 0, 0, u16(0), u16(0));
      const dinf = box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1)));
      return box("trak", tkhd, edts, box("mdia", mdhd, hdlr, box("minf", xmhd, dinf, built.stbl)));
    }

    // 끝: [ftyp, mdat 머리, 조각들..., moov] 순서의 Uint8Array 목록을 돌려준다(그대로 Blob으로 만들면 된다).
    function finalize() {
      if (video && !video.description) throw new Error("missing video decoder config");
      if (audio && audio.samples.length && !audio.description && audio.codec !== "opus") throw new Error("missing audio decoder config");
      const ftyp = box("ftyp", str("isom"), u32(0x200), str("isom"), str("iso2"), str("avc1"), str("mp41"));
      const mdatHead = concat([u32(1), str("mdat"), u64(mdatBytes + 16)]);
      const base = ftyp.length + mdatHead.length;
      const movieTimescale = 1000;
      const live = tracks.filter(t => t.samples.length);
      const traks = live.map(t => trak(t, base, movieTimescale));
      const movieDur = Math.max(0, ...live.map(t => t.movieDur));
      const mvhd = fullBox("mvhd", 0, 0, u32(0), u32(0), u32(movieTimescale), u32(movieDur), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(tracks.length + 1));
      const moov = box("moov", mvhd, ...traks);
      return [ftyp, mdatHead, ...chunks, moov];
    }

    return {
      addVideoChunk: (data, ts, dur, key) => add(video, data, ts, dur, key),
      addAudioChunk: (data, ts, dur) => add(audio, data, ts, dur, true),
      setVideoDescription: d => { if (video && d) video.description = toBytes(d).slice(); },
      setAudioDescription: d => { if (audio && d) audio.description = toBytes(d).slice(); },
      get size() { return mdatBytes; },
      finalize,
    };
  }

  const api = { createMuxer };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MobiMp4 = api;
})(typeof window !== "undefined" ? window : globalThis);
