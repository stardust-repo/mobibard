(() => {
  "use strict";
  const core = window.MabiMusicFormats;
  const utils = window.MabiUtils;
  const notation = window.MabiNotation;
  if (!core) throw new Error("music-format-core.js must be loaded before guitarpro-local.js");
  if (!utils) throw new Error("utils.js must be loaded before guitarpro-local.js");
  if (!notation) throw new Error("notation-utils.js must be loaded before guitarpro-local.js");
  const clamp = utils.clampInt;
  const GP_FORMATS = Object.freeze([
    { extension: "gp3", signatures: ["FICHIER GUITAR PRO v3"] },
    { extension: "gp5", signatures: ["FICHIER GUITAR PRO v5"] },
  ]);

  function asciiAt(bytes, offset, text) {
    const view = utils.toUint8Array(bytes);
    const expected = String(text || "");
    if (offset < 0 || offset + expected.length > view.length) return false;
    for (let index = 0; index < expected.length; index++) {
      if (view[offset + index] !== expected.charCodeAt(index)) return false;
    }
    return true;
  }

  function startsWithGpHeader(bytes, signature) {
    const view = utils.toUint8Array(bytes);
    return asciiAt(view, 0, signature)
      || (view.length > 1 && view[0] >= signature.length && asciiAt(view, 1, signature));
  }

  function selectGuitarProContainer(value, formatHint = "") {
    const candidates = utils.macBinaryForkCandidates(value);
    for (const candidate of candidates) {
      for (const definition of GP_FORMATS) {
        if (definition.signatures.some(signature => startsWithGpHeader(candidate.bytes, signature))) {
          return { extension: definition.extension, bytes: candidate.bytes, metadata: { ...candidate.metadata } };
        }
      }
    }

    const hinted = String(formatHint || "").trim().toLowerCase();
    if (GP_FORMATS.some(definition => definition.extension === hinted) && candidates.length) {
      const candidate = candidates[0];
      return { extension: hinted, bytes: candidate.bytes, metadata: { ...candidate.metadata } };
    }
    return null;
  }

  function detectFormat(value) {
    return selectGuitarProContainer(value)?.extension || "";
  }

  function durationBeats(duration, dotted, tuplet) {
    return notation.noteValueQuarters({
      base: duration,
      dots: dotted,
      actualNotes: tuplet?.num,
      normalNotes: tuplet?.den,
    }, { fallback: 1 });
  }
  function instrumentProgram(text) {
    const m = /(?:MIDI\s*)?(\d+)/i.exec(String(text || ""));
    return clamp(m?.[1], 0, 127, 0);
  }
  function gpMixerValue(value, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return fallback;
    if (n <= 15) return clamp(Math.round(n * 127 / 15), 0, 127, fallback);
    return clamp(Math.round(n), 0, 127, fallback);
  }
  function gp3DynamicVelocity(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return core.DEFAULT_VELOCITY;
    // GP3 stores one of eight dynamic levels (ppp..fff).
    if (n >= 1 && n <= 8) return clamp(15 + (n - 1) * 16, 1, 127, core.DEFAULT_VELOCITY);
    if (n >= 0 && n <= 7) return clamp(15 + n * 16, 1, 127, core.DEFAULT_VELOCITY);
    return clamp(n, 1, 127, core.DEFAULT_VELOCITY);
  }
  // ---- 연주 기법 → MIDI(MML 변환에서 길이 · 슬러로 옮겨진다) ----
  // 벤드 · 트레몰로암: 피치벤드(벤드 폭 ±12반음). 반음마다 슬러로 이어진다.
  // 렛링: 같은 줄의 다음 음까지 울린다. 스타카토: 길이 절반. 팜뮤트: 길이 60% · 조금 약하게.
  const BEND_RANGE = 12;
  const bendValue = semis => clamp(Math.round(semis * 8192 / BEND_RANGE), -8192, 8191, 0);
  // points: [{ at: 0~1, semis }]
  function pushBendCurve(bends, start, end, points) {
    const length = Math.max(1, end - start);
    for (const point of points) bends.push({ tick: start + Math.round(length * Math.max(0, Math.min(1, point.at))), value: bendValue(point.semis) });
    bends.push({ tick: end, value: 0 });
  }
  // GP 벤드 · 트레몰로암 점: position 0~60(음 길이), value 50 = 반음
  const gpBendPoints = points => (points || []).map(p => ({ at: (Number(p.position) || 0) / 60, semis: (Number(p.value) || 0) / 50 }));
  function finishTechniques(notes, bends, controlChanges) {
    // 렛링: 같은 줄에서 다음에 치는 음까지(없으면 그대로)
    const byString = new Map();
    for (const note of notes) {
      if (note.string == null) continue;
      if (!byString.has(note.string)) byString.set(note.string, []);
      byString.get(note.string).push(note);
    }
    for (const list of byString.values()) {
      list.sort((a, b) => a.startTick - b.startTick);
      list.forEach((note, index) => {
        if (!note.letRing) return;
        const next = list.slice(index + 1).find(item => item.startTick > note.startTick);
        if (next && next.startTick > note.endTick) note.endTick = next.startTick;
      });
    }
    for (const note of notes) { delete note.string; delete note.letRing; }
    if (bends.length) {
      controlChanges.push({ tick: 0, controller: 101, value: 0 }, { tick: 0, controller: 100, value: 0 },
        { tick: 0, controller: 6, value: BEND_RANGE }, { tick: 0, controller: 38, value: 0 });
      bends.sort((a, b) => a.tick - b.tick);
    }
  }

  function tabSongToMidi(song, fileName) {
    const ppq = 480;
    const tempoEvents = [];
    const timeSignatures = [];
    const keySignatures = [];
    const seenTempo = new Set(), seenTime = new Set(), seenKey = new Set();
    const tracks = [];
    for (let ti=0; ti<(song.tracks||[]).length; ti++) {
      const track = song.tracks[ti];
      const notes=[];
      const controlChanges=[];
      const pitchBends=[];
      let tick=0;
      let currentTempo = clamp(song.tempo, 1, 999, 120);
      const activeTies = new Map();
      const slurLinks = new Map();
      const initialVolume = gpMixerValue(track.channelSettings?.volume, undefined);
      const initialPan = gpMixerValue(track.channelSettings?.balance, undefined);
      for (const bar of track.bars || []) {
        const barTick = tick;
        const ts = bar.timeSignature || {numerator:4,denominator:4};
        const timeKey = `${barTick}:${ts.numerator}/${ts.denominator}`;
        if (!seenTime.has(timeKey)) { seenTime.add(timeKey); timeSignatures.push({tick:barTick,numerator:ts.numerator,denominator:ts.denominator}); }
        if (bar.keySignature) {
          const key = `${barTick}:${bar.keySignature.accidentalCount}:${bar.keySignature.mode}`;
          if (!seenKey.has(key)) { seenKey.add(key); keySignatures.push({tick:barTick,sharps:bar.keySignature.accidentalCount,minor:bar.keySignature.mode === "minor"}); }
        }
        for (const beat of bar.beats || []) {
          if (Number.isFinite(Number(beat.mixChange?.tempo)) && Number(beat.mixChange.tempo) >= 0) {
            currentTempo = clamp(beat.mixChange.tempo, 1, 999, 120);
          }
          const bpm = currentTempo;
          const tk = `${tick}:${bpm}`;
          if (!seenTempo.has(tk)) { seenTempo.add(tk); tempoEvents.push({tick,bpm}); }
          if (Number.isFinite(Number(beat.mixChange?.volume)) && Number(beat.mixChange.volume) >= 0) {
            controlChanges.push({ tick, controller: 7, value: gpMixerValue(beat.mixChange.volume, 64) });
          }
          if (Number.isFinite(Number(beat.mixChange?.balance)) && Number(beat.mixChange.balance) >= 0) {
            controlChanges.push({ tick, controller: 10, value: gpMixerValue(beat.mixChange.balance, 64) });
          }
          const dur = Math.max(1, Math.round(durationBeats(beat.duration, beat.dotted, beat.tuplet) * ppq));
          for (const n of beat.notes || []) {
            const stringIndex = clamp(n.string, 0, 31, 0);
            const open = Number(track.tuningMidi?.[stringIndex]);
            const pitch = clamp((Number.isFinite(open) ? open : 60) + (Number(n.fret)||0) + (Number(track.capoFret)||0), 0, 127, 60);
            const tieDest = !!n.tie?.destination;
            const tieOrigin = !!n.tie?.origin;
            const key = `${stringIndex}:${pitch}`;
            if (tieDest && activeTies.has(key)) {
              activeTies.get(key).endTick = tick + dur;
            } else {
              const baseVelocity = gp3DynamicVelocity(n.velocity);
              const item={startTick:tick,endTick:tick+dur,pitch,velocity:n.muted?Math.max(1,Math.round(baseVelocity*0.55)):baseVelocity,string:stringIndex,letRing:!!n.letRing};
              // 벤드: 한 음만 치는 박에서만(피치벤드는 채널 전체에 걸리므로 화음의 다른 줄까지 휘지 않게)
              if (n.bend && (beat.notes || []).length === 1) {
                const b = n.bend, curve = [{ at: 0, semis: (b.origin || 0) * 2 }];
                if (b.middle) curve.push({ at: 0.33, semis: b.middle * 2 }, { at: 0.66, semis: (b.destination || 0) * 2 });
                else curve.push({ at: 0.5, semis: (b.destination || 0) * 2 });
                pushBendCurve(pitchBends, item.startTick, item.endTick, curve);
              }
              // Hammer-on / pull-off / slide on the previous note of this string: this note continues it without re-attack.
              const slurPrev = slurLinks.get(stringIndex);
              if (slurPrev && slurPrev.endTick === tick && slurPrev.pitch !== pitch) item.slur = true;
              if (n.hammerOn || n.pullOff || n.slide) slurLinks.set(stringIndex, item); else slurLinks.delete(stringIndex);
              notes.push(item);
              if (tieOrigin || tieDest) activeTies.set(key,item); else activeTies.delete(key);
            }
          }
          tick += dur;
        }
        const expected = Math.max(1, Math.round((Number(ts.numerator)||4) * (4/(Number(ts.denominator)||4)) * ppq));
        if (tick < barTick + expected) tick = barTick + expected;
      }
      tracks.push({
        name:track.name || `Track ${ti+1}`,
        program:track.isPercussion ? 0 : instrumentProgram(track.instrument),
        channel:track.isPercussion ? 9 : undefined,
        isDrums:!!track.isPercussion,
        volume:initialVolume,
        pan:initialPan,
        controlChanges,
        pitchBends,
        notes
      });
      finishTechniques(notes, pitchBends, controlChanges);
    }
    return { midiBytes:core.buildMidi({ppq,title:song.title||fileName,tempoEvents,timeSignatures,keySignatures,tracks}), metadata:{title:song.title||fileName,trackCount:tracks.length} };
  }
  function gp5RawToMidi(song, fileName) {
    const ppq=480, scale=ppq/(song.quarterTime||960), tracks=[], tempoEvents=[], timeSignatures=[], keySignatures=[];
    const seenTempo=new Set(), seenTime=new Set(), seenKey=new Set();
    for (const h of song.measureHeaders || []) {
      const tick=Math.max(0,Math.round((h.start-(song.quarterTime||960))*scale));
      const bpm=clamp(h.tempo?.value || song.tempoValue,1,999,120);
      const tk=`${tick}:${bpm}`; if(!seenTempo.has(tk)){seenTempo.add(tk);tempoEvents.push({tick,bpm});}
      const ts=h.timeSignature||{numerator:4,denominator:4}; const sk=`${tick}:${ts.numerator}/${ts.denominator}`;
      if(!seenTime.has(sk)){seenTime.add(sk);timeSignatures.push({tick,numerator:ts.numerator,denominator:ts.denominator});}
      const kk=`${tick}:${h.keySignature||0}`; if(!seenKey.has(kk)){seenKey.add(kk);keySignatures.push({tick,sharps:clamp(h.keySignature,-7,7,0),minor:false});}
    }
    for (let ti=0;ti<(song.tracks||[]).length;ti++) {
      const tr=song.tracks[ti], notes=[], ties=new Map(), controlChanges=[], slurLinks=new Map(), pitchBends=[];
      const channelSettings=song.channels?.[tr.channel] || null;
      const initialVolume=gpMixerValue(channelSettings?.volume, undefined);
      const initialPan=gpMixerValue(channelSettings?.balance, undefined);
      for (const measure of tr.measures||[]) for (const beat of measure.beats||[]) {
        const start=Math.max(0,Math.round((beat.start-(song.quarterTime||960))*scale));
        if(Number.isFinite(Number(beat.mixChange?.tempo)) && Number(beat.mixChange.tempo)>=0){
          const bpm=clamp(beat.mixChange.tempo,1,999,120); const tk=`${start}:${bpm}`;
          if(!seenTempo.has(tk)){seenTempo.add(tk);tempoEvents.push({tick:start,bpm});}
        }
        if(Number.isFinite(Number(beat.mixChange?.volume)) && Number(beat.mixChange.volume)>=0) controlChanges.push({tick:start,controller:7,value:gpMixerValue(beat.mixChange.volume,64)});
        if(Number.isFinite(Number(beat.mixChange?.balance)) && Number(beat.mixChange.balance)>=0) controlChanges.push({tick:start,controller:10,value:gpMixerValue(beat.mixChange.balance,64)});
        for (const voice of beat.voices||[]) {
          const duration=Math.max(1,Math.round((voice.duration||song.quarterTime/4)*scale));
          // 트레몰로암(박 전체): 모든 줄이 함께 휜다.
          const whammy=(voice.notes||[]).find(n=>n.effect?.tremoloBar?.length)?.effect.tremoloBar;
          if(whammy&&!tr.isDrums) pushBendCurve(pitchBends,start,start+duration,gpBendPoints(whammy));
          for (const n of voice.notes||[]) {
            const string=(tr.strings||[]).find(s=>s.number===n.string);
            const pitch=clamp((string?.value||60)+(n.value||0)+(tr.offset||0),0,127,60);
            const key=`${n.string}:${pitch}`;
            if(n.tiedNote && ties.has(key)) ties.get(key).endTick=Math.max(ties.get(key).endTick,start+duration);
            else { const fx=n.effect||{}; const lengthScale=fx.staccato?0.5:(fx.palmMute?0.6:1); const baseVel=(n.velocity===null||n.velocity===undefined)?core.DEFAULT_VELOCITY:clamp(n.velocity,1,127,core.DEFAULT_VELOCITY); const item={startTick:start,endTick:start+Math.max(1,Math.round(duration*lengthScale)),pitch,velocity:fx.palmMute?Math.max(1,Math.round(baseVel*0.85)):baseVel,string:n.string,letRing:!!fx.letRing};
              // 벤드: 한 음만 치는 박에서만(화음의 다른 줄까지 휘지 않게), 트레몰로암이 있으면 그쪽을 따른다.
              if(fx.bend?.length && !whammy && (voice.notes||[]).length===1 && !tr.isDrums) pushBendCurve(pitchBends,item.startTick,start+duration,gpBendPoints(fx.bend));const slurPrev=slurLinks.get(n.string);if(slurPrev&&slurPrev.endTick===start&&slurPrev.pitch!==pitch)item.slur=true;if(n.effect?.hammer||n.effect?.slide)slurLinks.set(n.string,item);else slurLinks.delete(n.string);notes.push(item);ties.set(key,item); }
          }
        }
      }
      finishTechniques(notes, pitchBends, controlChanges);
      tracks.push({name:tr.name||`Track ${ti+1}`,program:clamp(tr.program,0,127,0),channel:tr.isDrums?9:undefined,isDrums:!!tr.isDrums,volume:initialVolume,pan:initialPan,controlChanges,pitchBends,notes});
    }
    return {midiBytes:core.buildMidi({ppq,title:song.title||fileName,tempoEvents,timeSignatures,keySignatures,tracks}),metadata:{title:song.title||fileName,trackCount:tracks.length}};
  }
  async function convertGuitarPro(bytes, fileName, formatHint = "") {
    const hint = String(formatHint || core.extensionOf(fileName) || "").toLowerCase();
    const selected = selectGuitarProContainer(bytes, hint);
    const ext = selected?.extension || hint;
    const sourceBytes = selected?.bytes || utils.toUint8Array(bytes);
    const resolvedFileName = String(selected?.metadata?.fileName || fileName || `score.${ext || "gp"}`);
    try {
      let result;
      if (ext === "gp3") {
        if (!window.MabiGp3Parser) throw new Error("로컬 GP3 파서를 찾지 못했습니다.");
        result = tabSongToMidi(window.MabiGp3Parser.parseGp3File(sourceBytes), resolvedFileName);
      } else if (ext === "gp5") {
        if (!window.MabiGp5Parser) throw new Error("로컬 GP5 파서를 찾지 못했습니다.");
        result = gp5RawToMidi(window.MabiGp5Parser.parseGp5(sourceBytes), resolvedFileName);
      } else {
        throw new Error(`오프라인 Guitar Pro 파서가 지원하지 않는 형식입니다: ${ext ? `.${ext}` : "알 수 없음"}`);
      }
      return {
        ...result,
        metadata: {
          ...(result?.metadata || {}),
          container: { ...(selected?.metadata || { macBinary: false, selectedFork: "raw" }) },
        },
      };
    } catch (error) {
      throw new Error(`${resolvedFileName} Guitar Pro 악보를 읽지 못했습니다. (${error?.message || error})`);
    }
  }

  window.MabiGuitarPro = Object.freeze({
    version: "5.1.0",
    supportedExtensions: GP_FORMATS.map(definition => definition.extension),
    detectFormat,
    convertGuitarPro,
  });
})();
