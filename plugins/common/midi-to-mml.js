(() => {
  "use strict";

  const tr = (key, values = []) => window.MobibardI18n?.t?.(key, values) || String(key);
  const fmt = value => Number(value || 0).toLocaleString(document.documentElement.lang || undefined);
  const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const { clampInt, getIgnorableSequentialOverlapTrim } = window.MabiUtils;
  const midiParser = window.MabiMidiParser;
  if (!midiParser) throw new Error("midi-parser.js must be loaded before midi-to-mml.js");
  const normalizeProgram = midiParser.normalizeProgram;
  const normalizeBank = midiParser.normalizeBank;
  const NOTE_NAMES = ["c", "c+", "d", "d+", "e", "f", "f+", "g", "g+", "a", "a+", "b"];
  const MML_MIN_MIDI = 12; // O0C
  const MML_MAX_MIDI = 127; // O9G (MIDI maximum)
  // 내부 격자는 공용 칸(MabiTime): 4분음표 = 48칸, 64분음표 = 3칸, 셋잇단 32분(L48) = 4칸.
  // 겹침 무시 기본 폭은 64분음표 하나(Player가 겹침 병합 전에 양자화 흔들림을 정리한다).
  const MabiTime = window.MabiTime;
  if (!MabiTime) throw new Error("mml-time.js must be loaded before midi-to-mml.js");
  const GRID_PER_BEAT = MabiTime.CELLS_PER_BEAT;
  const GRID_64 = GRID_PER_BEAT / 16;
  const IGNORABLE_OVERLAP_GRID = GRID_64;

  const GM_PROGRAM_NAMES = [
    "Acoustic Grand Piano", "Bright Acoustic Piano", "Electric Grand Piano", "Honky-tonk Piano",
    "Electric Piano 1", "Electric Piano 2", "Harpsichord", "Clavi",
    "Celesta", "Glockenspiel", "Music Box", "Vibraphone", "Marimba", "Xylophone", "Tubular Bells", "Dulcimer",
    "Drawbar Organ", "Percussive Organ", "Rock Organ", "Church Organ", "Reed Organ", "Accordion", "Harmonica", "Tango Accordion",
    "Acoustic Guitar (nylon)", "Acoustic Guitar (steel)", "Electric Guitar (jazz)", "Electric Guitar (clean)",
    "Electric Guitar (muted)", "Overdriven Guitar", "Distortion Guitar", "Guitar Harmonics",
    "Acoustic Bass", "Electric Bass (finger)", "Electric Bass (pick)", "Fretless Bass", "Slap Bass 1", "Slap Bass 2", "Synth Bass 1", "Synth Bass 2",
    "Violin", "Viola", "Cello", "Contrabass", "Tremolo Strings", "Pizzicato Strings", "Orchestral Harp", "Timpani",
    "String Ensemble 1", "String Ensemble 2", "SynthStrings 1", "SynthStrings 2", "Choir Aahs", "Voice Oohs", "Synth Voice", "Orchestra Hit",
    "Trumpet", "Trombone", "Tuba", "Muted Trumpet", "French Horn", "Brass Section", "SynthBrass 1", "SynthBrass 2",
    "Soprano Sax", "Alto Sax", "Tenor Sax", "Baritone Sax", "Oboe", "English Horn", "Bassoon", "Clarinet",
    "Piccolo", "Flute", "Recorder", "Pan Flute", "Blown Bottle", "Shakuhachi", "Whistle", "Ocarina",
    "Lead 1 (square)", "Lead 2 (sawtooth)", "Lead 3 (calliope)", "Lead 4 (chiff)", "Lead 5 (charang)", "Lead 6 (voice)", "Lead 7 (fifths)", "Lead 8 (bass + lead)",
    "Pad 1 (new age)", "Pad 2 (warm)", "Pad 3 (polysynth)", "Pad 4 (choir)", "Pad 5 (bowed)", "Pad 6 (metallic)", "Pad 7 (halo)", "Pad 8 (sweep)",
    "FX 1 (rain)", "FX 2 (soundtrack)", "FX 3 (crystal)", "FX 4 (atmosphere)", "FX 5 (brightness)", "FX 6 (goblins)", "FX 7 (echoes)", "FX 8 (sci-fi)",
    "Sitar", "Banjo", "Shamisen", "Koto", "Kalimba", "Bag pipe", "Fiddle", "Shanai",
    "Tinkle Bell", "Agogo", "Steel Drums", "Woodblock", "Taiko Drum", "Melodic Tom", "Synth Drum", "Reverse Cymbal",
    "Guitar Fret Noise", "Breath Noise", "Seashore", "Bird Tweet", "Telephone Ring", "Helicopter", "Applause", "Gunshot"
  ];

  // GM 드럼(35~81)과 GS/XG 확장 드럼(27~34, 82~87)의 이름
  const GM_DRUM_NAMES = {
    27: "High Q", 28: "Slap", 29: "Scratch Push", 30: "Scratch Pull", 31: "Sticks", 32: "Square Click",
    33: "Metronome Click", 34: "Metronome Bell",
    35: "Acoustic Bass Drum", 36: "Bass Drum 1", 37: "Side Stick", 38: "Acoustic Snare", 39: "Hand Clap", 40: "Electric Snare",
    41: "Low Floor Tom", 42: "Closed Hi-Hat", 43: "High Floor Tom", 44: "Pedal Hi-Hat", 45: "Low Tom", 46: "Open Hi-Hat",
    47: "Low-Mid Tom", 48: "Hi-Mid Tom", 49: "Crash Cymbal 1", 50: "High Tom", 51: "Ride Cymbal 1", 52: "Chinese Cymbal",
    53: "Ride Bell", 54: "Tambourine", 55: "Splash Cymbal", 56: "Cowbell", 57: "Crash Cymbal 2", 58: "Vibraslap",
    59: "Ride Cymbal 2", 60: "Hi Bongo", 61: "Low Bongo", 62: "Mute Hi Conga", 63: "Open Hi Conga", 64: "Low Conga",
    65: "High Timbale", 66: "Low Timbale", 67: "High Agogo", 68: "Low Agogo", 69: "Cabasa", 70: "Maracas",
    71: "Short Whistle", 72: "Long Whistle", 73: "Short Guiro", 74: "Long Guiro", 75: "Claves", 76: "Hi Wood Block",
    77: "Low Wood Block", 78: "Mute Cuica", 79: "Open Cuica", 80: "Mute Triangle", 81: "Open Triangle",
    82: "Shaker", 83: "Jingle Bell", 84: "Belltree", 85: "Castanets", 86: "Mute Surdo", 87: "Open Surdo"
  };

  // 타악기(북 · 심벌즈로 소리 내는 음높이 없는 악기). 10번 채널이 아니어도 자동 정리에서는 드럼 줄로 간다.
  //   북    : GM 48 Timpani · 117 Taiko Drum · 118 Melodic Tom · 119 Synth Drum (좁고 묵직한 타격)
  //   심벌즈 : GM 120 Reverse Cymbal
  // 음높이가 있는 타악기(GM 113 Tinkle Bell · 114 Agogo · 115 Steel Drums · 116 Woodblock)는 일반 악기로 둔다(오르골 · 실로폰).
  const BEAT_PROGRAMS = new Set([47, 116, 117, 118, 119]);
  const BEAT_PROGRAM_DRUM_KEY = { 47: 41, 116: 41, 117: 41, 118: 41, 119: 49 };
  // 마비노기 악기에 배정하지 않은 GM 악기: 97~104 신스 효과(FX 1~8) · 121~128 효과음(기타 잡음 · 숨소리 · 파도 · 새 · 전화 · 헬리콥터 · 박수 · 총소리).
  // 자동 정리에는 넣지 않는다. 메뉴얼과 Editor에서는 피아노 소리로 채널에 가져와 원하면 고쳐 쓸 수 있다.
  const AUTO_SKIP_PROGRAMS = new Set([96, 97, 98, 99, 100, 101, 102, 103, 120, 121, 122, 123, 124, 125, 126, 127]);   // 드럼 줄에서 대신 쓰는 GM 드럼 번호(41 낮은 탐 = 북, 49 크래시 = 심벌즈)
  // 파일에 적힌 악기 이름으로 타악기를 알아본다(GM 번호 이름에는 쓰지 않는다). 단어 단위로만 잡아 'Custom' · 'Override' · '공명' 같은 이름을 피한다.
  const PERCUSSION_NAME_RE = /\b(drums?|drum\s*kit|percussions?|snares?|cymbals?|kick|toms?|hi[- ]?hats?|crash|claps?|taiko|gong|wood\s*blocks?|timpani)\b|드럼|스네어|심벌|퍼커션|하이햇|크래시|클랩|우드블록|팀파니|큰북|작은북|타악기|(?:^|[\s/·(\-_])(?:북|징|공|탐|킥)(?=$|[\s/·)\-_])/i;
  const PITCHED_PERCUSSION_NAME_RE = /\bsteel\s*drums?\b|스틸\s*드럼/i;
  const isPercussionName = name => Boolean(name) && PERCUSSION_NAME_RE.test(name) && !PITCHED_PERCUSSION_NAME_RE.test(name);

  function analyzeMidi(bytes, fileName = "MIDI", options = {}) {
    const midi = parseMidiFile(bytes, options);
    if (midi.smpteDivision) throw new Error(tr("midi.err_smpte"));
    const ppq = midi.ppq;
    const ticksPerGrid = ppq / GRID_PER_BEAT;
    const warnings = [...midi.warnings];
    const unsupportedPitchCount = midi.notes.reduce((count, note) => count + (isMmlPitchSupported(note.midi) ? 0 : 1), 0);
    if (unsupportedPitchCount > 0) {
      warnings.push(tr("midi.warn_pitch_skipped", [fmt(unsupportedPitchCount), midiName(MML_MIN_MIDI), midiName(MML_MAX_MIDI)]));
    }
    const sourceGroups = buildInstrumentSourceGroups(midi, ticksPerGrid);
    const instrumentChoices = buildInstrumentChoices(sourceGroups);
    if (!instrumentChoices.length) throw new Error(tr("midi.err_no_notes"));
    // 파일에 실제로 있는 연주 효과 기록(드럼 제외): 연주 효과 버튼은 이것이 있을 때만 쓸 수 있다.
    //   bend   : 피치벤드 · 포르타멘토 · 모노 모드 · 레가토 페달로 이어진 음
    //   reverb : 리버브(CC91)가 기본값 40을 넘는 음 → 에코
    //   chorus : 코러스(CC93) 깊이가 0보다 큰 음 → 코러스
    const melodic = midi.notes.filter(n => n.channel !== 9);
    const features = {
      bend: melodic.some(n => n.bendLink || n.legato),
      reverb: melodic.some(n => n.reverb > REVERB_BASE),
      chorus: melodic.some(n => n.chorus > 0),
    };
    return {
      fileName,
      format: midi.format,
      trackCount: midi.trackCount,
      features,
      ppq,
      noteCount: midi.notes.length,
      tempoCount: normalizeMidiTempos(midi.tempoEvents).length,
      warnings,
      unsupportedPitchCount,
      // 사용자 선택용: Track/Channel과 무관하게 실제 음색 Bank MSB/LSB + Program 조합을 하나의 선택지로 묶는다.
      // GM percussion Channel 10은 Drum Note까지 포함해 개별 타악기로 분리한다.
      instrumentGroups: instrumentChoices,
      instrumentChoices,
      // 내부 변환용: 원본 채널/Track 경계를 보존하며 완전 중복 병합 경계로만 사용한다.
      sourceInstrumentGroups: sourceGroups,
      channels: instrumentChoices
    };
  }

  function buildInstrumentSourceGroups(midi, ticksPerGrid, gridStep = 1) {
    const groups = new Map();
    for (const note of midi.notes) {
      if (!isMmlPitchSupported(note.midi)) continue;
      const groupInfo = getInstrumentGroupInfo(note);
      let group = groups.get(groupInfo.id);
      if (!group) {
        group = {
          id: groupInfo.id,
          choiceId: groupInfo.choiceId,
          channel: note.channel,
          trackIndex: note.trackIndex,
          partName: groupInfo.partName,
          bankMsb: groupInfo.bankMsb,
          bankLsb: groupInfo.bankLsb,
          program: groupInfo.program,
          drumMidi: groupInfo.drumMidi,
          ...(groupInfo.drumKind ? { drumKind: groupInfo.drumKind } : {}),
          isBeat: groupInfo.isBeat,
          isDrumNoteGroup: groupInfo.isDrumNoteGroup,
          instrumentName: groupInfo.instrumentName,
          displayName: groupInfo.displayName,
          programText: groupInfo.programText,
          programNumberText: groupInfo.programNumberText,
          noteCount: 0,
          duplicateMerged: 0,
          minMidi: Infinity,
          maxMidi: -Infinity
        };
        groups.set(groupInfo.id, group);
      }
      group.noteCount++;
      group.minMidi = Math.min(group.minMidi, note.midi);
      group.maxMidi = Math.max(group.maxMidi, note.midi);
    }

    // 선택한 양자화 격자 기준 완전 중복 수. 채널이 다른 같은 악기는 병합하지 않는다.
    const dupStats = new Map();
    for (const note of midi.notes) {
      if (!isMmlPitchSupported(note.midi)) continue;
      const groupInfo = getInstrumentGroupInfo(note);
      const span = window.MabiNoteTiming.quantizeSpan(note.startTick / ticksPerGrid, note.endTick / ticksPerGrid, gridStep);
      const startGrid = span.start;
      const durGrid = span.duration;
      const key = `${groupInfo.id}|${note.midi}|${startGrid}|${startGrid + durGrid}`;
      dupStats.set(key, (dupStats.get(key) || 0) + 1);
    }
    const mergedByGroup = new Map();
    for (const [key, count] of dupStats) {
      if (count <= 1) continue;
      const groupId = key.split("|")[0];
      mergedByGroup.set(groupId, (mergedByGroup.get(groupId) || 0) + count - 1);
    }

    return Array.from(groups.values()).map(group => ({
      ...group,
      duplicateMerged: mergedByGroup.get(group.id) || 0,
      rangeText: Number.isFinite(group.minMidi) ? `${midiName(group.minMidi)}~${midiName(group.maxMidi)}` : tr("ui.no_notes")
    }));
  }

  function buildInstrumentChoices(sourceGroups) {
    const choices = new Map();
    for (const group of sourceGroups || []) {
      const id = group.choiceId || instrumentChoiceId(
        group.bankMsb,
        group.bankLsb,
        group.program,
        group.isDrumNoteGroup,
        group.drumMidi
      );
      let choice = choices.get(id);
      if (!choice) {
        choice = {
          id,
          partName: "",
          bankMsb: normalizeBank(group.bankMsb),
          bankLsb: normalizeBank(group.bankLsb),
          program: normalizeProgram(group.program),
          drumMidi: Number.isInteger(group.drumMidi) ? group.drumMidi : null,
          drumKind: group.drumKind || null,
          isBeat: Boolean(group.isBeat),
          isDrumNoteGroup: Boolean(group.isDrumNoteGroup || Number.isInteger(group.drumMidi)),
          isPercussion: Boolean(group.isBeat),
          noteCount: 0,
          duplicateMerged: 0,
          minMidi: Infinity,
          maxMidi: -Infinity,
          sourceGroupIds: [],
          sourcePartNames: new Set(),
          instrumentNameCounts: new Map()
        };
        choices.set(id, choice);
      }
      choice.isBeat = choice.isBeat || Boolean(group.isBeat);
      choice.isPercussion = choice.isPercussion || Boolean(group.isBeat);
      choice.isDrumNoteGroup = choice.isDrumNoteGroup || Boolean(group.isDrumNoteGroup || Number.isInteger(group.drumMidi));
      const groupNoteCount = Number(group.noteCount) || 0;
      const instrumentName = cleanInstrumentName(group.instrumentName || group.programText || programName(choice.program));
      choice.instrumentNameCounts.set(instrumentName, (choice.instrumentNameCounts.get(instrumentName) || 0) + groupNoteCount);
      choice.noteCount += groupNoteCount;
      choice.duplicateMerged += Number(group.duplicateMerged) || 0;
      choice.minMidi = Math.min(choice.minMidi, group.minMidi);
      choice.maxMidi = Math.max(choice.maxMidi, group.maxMidi);
      choice.sourceGroupIds.push(group.id);
      if (group.partName) choice.sourcePartNames.add(group.partName);
    }

    return Array.from(choices.values()).map(choice => {
      const rangeText = Number.isFinite(choice.minMidi) ? `${midiName(choice.minMidi)}~${midiName(choice.maxMidi)}` : tr("ui.no_notes");
      const instrumentName = Array.from(choice.instrumentNameCounts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))[0]?.[0]
        || programName(choice.program);
      // Track 이름은 악기 식별/표시에 사용하지 않는다. 같은 Bank+Program은 파일 전체에서 정확히 한 항목으로 표시한다.
      const displayName = instrumentName;
      const bankText = `Bank ${choice.bankMsb}:${choice.bankLsb}`;
      const programNumberText = tr("midi.program_number", [choice.program + 1]);
      const programText = instrumentName;
      return {
        id: choice.id,
        partName: choice.partName,
        bankMsb: choice.bankMsb,
        bankLsb: choice.bankLsb,
        program: choice.program,
        drumMidi: choice.drumMidi,
        // 드럼 타악기가 속한 그룹(skin 북 · metal 심벌즈 · other 미분류): 악기 목록의 섹션과 추천 선택의 기준
        ...(choice.drumKind ? { drumKind: choice.drumKind } : {}),
        isBeat: choice.isBeat,
        isDrumNoteGroup: choice.isDrumNoteGroup,
        isPercussion: choice.isPercussion,
        instrumentName,
        displayName,
        programText,
        bankText,
        programNumberText,
        noteCount: choice.noteCount,
        duplicateMerged: choice.duplicateMerged,
        rangeText,
        sourceGroupIds: [...new Set(choice.sourceGroupIds)],
        defaultChecked: false,
        description: buildInstrumentGroupDescription({
          instrumentName,
          displayName,
          programText,
          bankText,
          programNumberText,
          noteCount: choice.noteCount,
          duplicateMerged: choice.duplicateMerged,
          rangeText,
          isBeat: choice.isBeat
        })
      };
    }).sort((a, b) => {
      if (a.isBeat !== b.isBeat) return a.isBeat ? 1 : -1;
      return a.bankMsb - b.bankMsb
        || a.bankLsb - b.bankLsb
        || a.program - b.program
        || (Number.isInteger(a.drumMidi) ? a.drumMidi : -1) - (Number.isInteger(b.drumMidi) ? b.drumMidi : -1)
        || a.instrumentName.localeCompare(b.instrumentName, "ko")
        || a.id.localeCompare(b.id);
    });
  }

  function buildInstrumentGroupDescription(group) {
    const chunks = [];
    chunks.push(group.displayName || instrumentDisplayName(group.instrumentName || group.programText, group.partName));
    if (group.bankText) chunks.push(group.bankText);
    if (group.programNumberText) chunks.push(group.programNumberText);
    chunks.push(tr("midi.note_count", [fmt(group.noteCount)]));
    if (group.duplicateMerged) chunks.push(tr("midi.dup_planned", [fmt(group.duplicateMerged)]));
    chunks.push(group.rangeText);
    return chunks.join(" · ");
  }

  function cleanInstrumentName(name) {
    return String(name || tr("snd.no_inst")).replace(new RegExp(`\\s*·\\s*${escapeRegExp(tr("ui.beat"))}\\s*$`, "i"), "").replace(/^\d+\.\s*/, "").trim() || tr("snd.no_inst");
  }

  function cleanInstrumentMetaName(name) {
    const text = String(name || "")
      .replace(/\0/g, " ")
      .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text || /^(?:track|part|instrument)\s*\d*$/i.test(text)) return "";
    return text.slice(0, 100);
  }

  function cleanPartName(name, trackIndex = 0) {
    const text = String(name || "")
      .replace(/\0/g, " ")
      .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
      .replace(/(?:\s*[,;|])+\s*$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return (text || tr("midi.part_default", [Number(trackIndex) + 1])).slice(0, 100);
  }

  function identityText(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase("ko-KR")
      .replace(/\s+/g, " ")
      .replace(/[^\p{L}\p{N}+#(). _-]+/gu, "")
      .trim()
      .slice(0, 100) || "unknown";
  }

  function instrumentDisplayName(instrumentName, partName) {
    const instrument = cleanInstrumentName(instrumentName || tr("snd.no_inst"));
    const part = String(partName || "").trim();
    if (!part || instrument.toLocaleLowerCase("ko-KR") === part.toLocaleLowerCase("ko-KR")) return instrument;
    return `${instrument} · ${part}`;
  }

  function instrumentChoiceId(bankMsb, bankLsb, program, isDrumNoteGroup = false, drumMidi = null) {
    const msb = normalizeBank(bankMsb);
    const lsb = normalizeBank(bankLsb);
    const programKey = normalizeProgram(program);
    if (isDrumNoteGroup && Number.isInteger(drumMidi)) {
      return `drum:bank:${msb}:${lsb}:program:${programKey}:note:${drumMidi}`;
    }
    return `inst:bank:${msb}:${lsb}:program:${programKey}`;
  }

  // 드럼(10번 채널)은 파일을 읽을 때 세 그룹으로 나눈다(Player · Editor 공용 규칙).
  //   북(skin)  : 마비노기 큰북으로 소리 내는 가죽 타악기(킥 · 스네어 · 탐 · 봉고 · 콩가 …)
  //   금속(metal): 마비노기 심벌즈로 소리 내는 금속 타악기(하이햇 · 크래시 · 라이드 · 카우벨 · 트라이앵글 …)
  //   미분류(other): 둘 다 아닌 것(클랩 · 마라카스 · 휘슬 · 우드블록 · 효과음 …)
  // 기준은 공용 악기 매핑(default-instrument-map.js의 drumNotes · metalNotes)과 같다. midi는 미리듣기 · 악기 매핑에 쓰는 대표 번호.
  const FALLBACK_SKIN_NOTES = [35, 36, 37, 38, 40, 41, 43, 45, 47, 48, 50, 60, 61, 62, 63, 64, 65, 66, 78, 79];
  const FALLBACK_METAL_NOTES = [42, 44, 46, 49, 51, 52, 53, 54, 55, 56, 57, 59, 67, 68, 69, 80, 81];
  // 이름은 다른 악기 그룹처럼 원문(GM 영문) 표기로 둔다.
  const DRUM_GROUPS = {
    skin: { key: "skin", midi: 36, name: "Drums (Skin)" },
    metal: { key: "metal", midi: 49, name: "Drums (Metal)" },
    other: { key: "other", midi: 70, name: "Drums (Other)" },
  };
  let drumGroupSets = null;
  function drumGroupNoteSets() {
    if (drumGroupSets) return drumGroupSets;
    const map = window.MobibardDefaultInstrumentMap;
    const sets = {
      skin: new Set(map?.drumNotes?.length ? map.drumNotes : FALLBACK_SKIN_NOTES),
      metal: new Set(map?.metalNotes?.length ? map.metalNotes : FALLBACK_METAL_NOTES),
    };
    if (map) drumGroupSets = sets;   // 공용 매핑을 불러온 뒤에만 기억한다
    return sets;
  }
  function getDrumGroup(midiNote) {
    const n = Math.trunc(Number(midiNote));
    const sets = drumGroupNoteSets();
    return sets.skin.has(n) ? DRUM_GROUPS.skin : sets.metal.has(n) ? DRUM_GROUPS.metal : DRUM_GROUPS.other;
  }
  function drumPartName(midiNote) {
    const n = Math.trunc(Number(midiNote));
    return GM_DRUM_NAMES[n] || `Drum ${n}`;
  }

  function getInstrumentGroupInfo(note) {
    const program = normalizeProgram(note.program);
    const bankMsb = normalizeBank(note.bankMsb);
    const bankLsb = normalizeBank(note.bankLsb);
    const partName = cleanPartName(note.trackName, note.trackIndex);
    const explicitInstrumentName = cleanInstrumentMetaName(note.instrumentMetaName);
    const isBeat = note.channel === 9 || BEAT_PROGRAMS.has(program) || isPercussionName(explicitInstrumentName);
    if (note.channel === 9) {
      // 드럼은 타악기(Drum Note)마다 한 항목으로 나누고, 북 · 금속 · 미분류 그룹(getDrumGroup, 에디터와 같은 규칙)을
      // drumKind로 붙인다. Player 악기 목록은 그룹마다 섹션을 만들고 그 안에 타악기 항목을 늘어놓는다.
      const kind = getDrumGroup(note.midi).key;
      const drumName = drumPartName(note.midi);
      const choiceId = instrumentChoiceId(bankMsb, bankLsb, program, true, note.midi);
      return {
        id: `part:${identityText(partName)}:ch${note.channel}:bank:${bankMsb}:${bankLsb}:program:${program}:drum:${note.midi}`,
        choiceId,
        partName,
        bankMsb,
        bankLsb,
        program,
        drumMidi: note.midi,
        drumKind: kind,
        isBeat: true,
        isDrumNoteGroup: true,
        instrumentName: drumName,
        displayName: instrumentDisplayName(drumName, partName),
        programText: drumName,
        programNumberText: tr("midi.program_number", [program + 1])
      };
    }
    const instrumentName = explicitInstrumentName || programName(program);
    const choiceId = instrumentChoiceId(bankMsb, bankLsb, program, false, null);
    return {
      id: `part:${identityText(partName)}:ch${note.channel}:bank:${bankMsb}:${bankLsb}:program:${program}:beat:${isBeat ? 1 : 0}`,
      choiceId,
      partName,
      bankMsb,
      bankLsb,
      program,
      drumMidi: null,
      isBeat,
      isDrumNoteGroup: false,
      instrumentName,
      displayName: instrumentDisplayName(instrumentName, partName),
      programText: instrumentName,
      programNumberText: tr("midi.program_number", [program + 1])
    };
  }

  function isMmlPitchSupported(midi) {
    const value = Number(midi);
    return Number.isInteger(value) && value >= MML_MIN_MIDI && value <= MML_MAX_MIDI;
  }

  function midiName(midi) {
    const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const octave = Math.floor(midi / 12) - 1;
    return `${names[((midi % 12) + 12) % 12]}${octave}`;
  }

  function midiVelocityToMmlVolume(value) {
    const velocity = clampInt(Math.round(Number(value) || 0), 0, 127);
    if (velocity <= 0) return 0;
    if (velocity === 1) return 1;
    // MIDI velocity 2~127, 126개 값을 MML V2~V15의 14단계로 균등하게 나눈다.
    return clampInt(2 + Math.floor((velocity - 2) / 9), 2, 15);
  }

  // DRUM_HIT_VOLUME: 드럼 · 심벌 노트의 MML 볼륨.
  // GM 드럼 키(타악기 종류)마다 킥(세기 100) 대비 음량을 dB로 정하고, 세기(velocity)도 dB로 더해 V로 바꾼다.
  //   V = 13 × 10^(dB / 32)   (재생 음량이 (V/15)^1.6에 비례하므로 V 한 단계가 위쪽에서 약 1dB, 아래쪽에서 2~3dB)
  //   세기 반영 = 20·log10(세기 / 100) dB, -10 ~ +1.5dB로 제한 (127 → +1.5, 80 → -1.9, 60 → -4.4, 40 → -8)
  // 킥 · 스네어를 가장 크게, 탐은 2~5dB, 하이햇 · 라이드는 7~10dB 낮게 둔다. 최대 V13.
  const DRUM_HIT_DB = (() => {
    const table = {};
    const set = (keys, db) => keys.forEach(key => { table[key] = db; });
    set([27, 28, 29, 30, 31, 32, 33, 34], -11);  // 효과음 · 스틱 · 메트로놈
    set([35, 36], 0);                            // 킥
    set([38, 40], -1);                           // 스네어
    set([39], -3);                               // 클랩
    set([37], -7);                               // 사이드 스틱
    set([41, 43, 45], -3);                       // 플로어 · 로우 탐
    set([47, 48, 50], -4.5);                     // 로우미드 · 하이미드 · 하이 탐
    set([49, 57], -2);                           // 크래시
    set([52], -3);                               // 차이나
    set([55], -5);                               // 스플래시
    set([53], -6);                               // 라이드 벨
    set([51, 59], -8);                           // 라이드
    set([46], -7);                               // 오픈 하이햇
    set([42], -10);                              // 클로즈 하이햇
    set([44], -13);                              // 페달 하이햇
    set([54, 56], -10);                          // 탬버린 · 카우벨
    set([58], -11);                              // 비브라슬랩
    set([60, 61, 62, 63, 64], -6);               // 봉고 · 콩가
    set([65, 66], -4.5);                         // 팀발레스
    set([67, 68, 71, 72, 75, 76, 77], -8);       // 아고고 · 휘슬 · 클라베스 · 우드블록
    set([73, 74, 78, 79, 81, 83, 84, 85], -10);  // 귀로 · 쿠이카 · 오픈 트라이앵글 · 징글벨 · 벨트리 · 캐스터네츠
    set([69, 70, 80, 82], -14);                  // 카바사 · 마라카스 · 뮤트 트라이앵글 · 셰이커
    set([86], -4);                               // 뮤트 수르도
    set([87], -2);                               // 오픈 수르도
    return table;
  })();
  const DRUM_HIT_MAX = 13;
  const DRUM_HIT_DEFAULT_DB = -6;
  // 타악기 음의 드럼 번호: 10번 채널은 그 음 번호, 다른 채널의 타악기(팀파니 등)는 악기별 대표 번호(음높이는 소리를 바꾸지 않는다).
  function beatDrumKey(note) {
    if (clampInt(note?.channel, 0, 15) === 9) return clampInt(note.midi, 0, 127);
    return BEAT_PROGRAM_DRUM_KEY[normalizeProgram(note?.program)] ?? 41;
  }
  function drumHitVolume(key, velocity) {
    const v = clampInt(Math.round(Number(velocity) || 0), 0, 127);
    if (v <= 0) return 0;
    const kindDb = DRUM_HIT_DB[Math.trunc(Number(key))] ?? DRUM_HIT_DEFAULT_DB;
    const velocityDb = Math.max(-10, Math.min(1.5, 20 * Math.log10(v / 100)));
    return clampInt(Math.round(DRUM_HIT_MAX * Math.pow(10, (kindDb + velocityDb) / 32)), 1, DRUM_HIT_MAX);
  }
  // MABI_DRUM_STYLE: 마비노기 북 · 심벌 체계로 다시 해석한 타격 모양(options.drumStyle === "mabi").
  // 북 · 심벌은 음높이가 소리를 바꾸지 않으므로 타악기 종류를 볼륨(v)과 길이(len, 공용 칸: 64분음표 = 3칸)로 나타낸다.
  // v · echo는 보통 세기(100)일 때의 기준 볼륨(세기에 비례해 바뀐다). v가 없으면 V8. echo는 32분음표 뒤에 한 번 더 치는 볼륨(오픈 하이햇).
  const MABI_DRUM_RULES = (() => {
    const table = {};
    // 표의 길이는 64분음표 개수로 적고, 넣을 때 공용 칸으로 바꾼다.
    const set = (keys, rule) => keys.forEach(key => { table[key] = Object.freeze({ ...rule, len: rule.len * GRID_64 }); });
    set([35, 36], { len: 8 });                        // 큰북: 8분
    set([38, 40], { v: 12, len: 2 });                 // 스네어: 32분
    set([37], { v: 9, len: 2 });                      // 사이드 스틱
    set([39], { v: 10, len: 2 });                     // 클랩
    set([50], { v: 13, len: 4 });                     // 하이 탐: 16분
    set([48], { v: 11, len: 4 });                     // 미들 탐
    set([41, 43, 45, 47], { v: 10, len: 4 });         // 로우미드 · 로우 · 플로어 탐
    set([42], { len: 2 });                            // 클로즈 하이햇: 32분
    set([44], { v: 7, len: 2 });                      // 페달 하이햇
    set([46], { v: 9, len: 2, echo: 7 });             // 오픈 하이햇: 32분 두 번
    set([49], { v: 10, len: 64 });                    // 크래시: 온음표(다음 타격까지)
    set([51, 52, 53, 55, 57, 59], { v: 9, len: 4 });  // 라이드 · 보조 크래시: 16분
    set([54, 56, 67, 68, 69, 80, 81], { v: 8, len: 2 });      // 금속 퍼커션
    set([60, 61, 62, 63, 64, 65, 66, 78, 79], { v: 9, len: 4 }); // 가죽 퍼커션
    return table;
  })();
  // 표의 볼륨은 "보통 세기(100)로 쳤을 때"의 기준값이다. 실제 볼륨 = 기준값 × 세기 / 100.
  // 세기는 파일에서 읽은 노트 세기(벨로시티) × 채널 볼륨(CC7) × 익스프레션(CC11)이라, 같은 탐도 세게 · 약하게 친 차이가 그대로 남는다.
  // 기준값이 없는 종류(큰북 · 클로즈 하이햇)는 V8을 기준으로 한다.
  const MABI_DRUM_REFERENCE_VELOCITY = 100;
  const MABI_DRUM_DEFAULT_VOLUME = 8;
  function mabiDrumHit(key, velocity) {
    const rule = MABI_DRUM_RULES[Math.trunc(Number(key))];
    if (!rule) return null;
    const v = clampInt(Math.round(Number(velocity) || 0), 0, 127);
    const scale = v / MABI_DRUM_REFERENCE_VELOCITY;
    const scaled = base => clampInt(Math.round(base * scale), 1, 15);
    return { volume: scaled(rule.v || MABI_DRUM_DEFAULT_VOLUME), len: rule.len, echo: rule.echo ? scaled(rule.echo) : 0 };
  }
  // 채널에 배치한 뒤 타격 길이를 준다. 같은 채널의 다음 음이 먼저 오면 거기서 끊는다.
  function applyMabiDrumLengths(voice) {
    const source = Array.from(voice || []);
    if (!source.some(note => note.drumHit)) return voice;
    voice.length = 0;
    source.forEach((note, index) => {
      const hit = note.drumHit;
      if (!hit) { voice.push(note); return; }
      const next = index + 1 < source.length ? source[index + 1].startGrid : Infinity;
      const end = Math.min(note.startGrid + hit.len, next);
      note.endGrid = end;
      note.durGrid = end - note.startGrid;
      voice.push(note);
      const again = note.startGrid + hit.len;
      if (hit.echo && again < next) {
        const echoEnd = Math.min(again + hit.len, next);
        voice.push({ ...note, id: `${note.id}-echo`, startGrid: again, endGrid: echoEnd, durGrid: echoEnd - again, velocity: hit.echo, slur: false, drumHit: null });
      }
    });
    return voice;
  }
  // 드럼 노트는 종류별 볼륨, 그 밖의 노트는 세기를 그대로 볼륨으로 바꾼다.
  // drumHit: 마비노기식 재해석, drumRaw: 파일의 세기 그대로.
  function noteMmlVolume(note, velocity) {
    if (note?.silent) return 0;
    if (note?.drumHit) return note.drumHit.volume;
    if (note?.drumRaw) return midiVelocityToMmlVolume(velocity);
    return note?.isBeat ? drumHitVolume(note.midi, velocity) : midiVelocityToMmlVolume(velocity);
  }

  function playbackVelocity(note) {
    if (note?.silent) return 0;
    const value = Number(note?.effectiveVelocity);
    if (Number.isFinite(value)) return clampInt(Math.round(value), 0, 127);
    return clampInt(Math.round(Number(note?.velocity) || 0), 0, 127);
  }

  function normalizeQuantizeDivision(value) {
    return Number(value) === 32 ? 32 : 64;
  }

  // 채널별 양자화: 16 / 32 / 64(박). 값이 없으면 0(전체 공통 값을 따른다).
  function normalizeChannelQuantize(value) {
    const n = Number(value);
    return n === 16 || n === 32 || n === 64 ? n : 0;
  }

  // 한 채널 노트를 더 굵은 격자(step칸)로 다시 맞춘다. 시작·끝을 각각 스냅하고, 겹치거나 같은 자리에 겹쳐 앉은 음은 정리한다.
  // 채널별 자동 슬러 유형 목록(6칸). 공용 MabiAutoSlur가 없으면 빈 목록.
  function normalizeChannelSlurOption(list) {
    const source = Array.isArray(list) ? list : [];
    return Array.from({ length: Math.max(6, Math.min(12, source.length)) }, (_, i) => (window.MabiAutoSlur ? window.MabiAutoSlur.normalizeTypes(source[i]) : []));
  }

  // division: 16 / 32 / 64. 셋잇단 자리는 같은 결의 셋잇단 격자로(이미 칸에 놓인 노트라 "정확한 파일"로 본다).
  // ---- V0(소리 없는) 음 -------------------------------------------------------------------------------
  // MML의 V0 음은 볼륨을 올리면 소리가 날 수 있는 음이라 버리지 않는다. 다만 지금은 들리지 않으므로 노트 분류 · 배치 판단에는 넣지 않고,
  // 소리 나는 음을 모두 배치한 뒤 남은 빈자리에 V0 그대로 놓는다(소리 나는 음은 옮기거나 자르지 않는다).
  //   keepStart: 시작 위치를 바꿀 수 없을 때(에디터) — 그 음이 시작하는 자리가 비어 있는 채널에만 넣는다.
  function placeSilentNotes(voices, silentNotes, allow = null, { keepStart = false } = {}) {
    let skipped = 0;
    const endOf = (voice, i) => {
      const n = voice[i], next = voice[i + 1];
      return Math.min(Math.max(n.endGrid, n.fullEndGrid || 0), next ? next.startGrid : Infinity);
    };
    for (const voice of voices) voice.sort((a, b) => a.startGrid - b.startGrid || a.endGrid - b.endGrid);
    const list = (silentNotes || []).slice().sort((a, b) => a.startGrid - b.startGrid || b.midi - a.midi);
    for (const note of list) {
      let best = null;
      voices.forEach((voice, channel) => {
        if (allow && !allow(note, channel)) return;
        let lo = 0, hi = voice.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (voice[mid].startGrid <= note.startGrid) lo = mid + 1; else hi = mid; }
        for (let at = lo; at <= voice.length; at++) {
          const prev = voice[at - 1], next = voice[at];
          const start = Math.max(note.startGrid, prev ? endOf(voice, at - 1) : 0);
          const end = Math.min(note.endGrid, next ? next.startGrid : Infinity);
          if (end - start >= GRID_64 && !(keepStart && start !== note.startGrid)) {
            const near = [prev, next].filter(Boolean).map(n => Math.abs(n.midi - note.midi));
            const score = [end - start, near.length ? 1 : 0, near.length ? -Math.min(...near) : 0];
            let better = !best;
            if (best) for (let k = 0; k < score.length; k++) if (score[k] !== best.score[k]) { better = score[k] > best.score[k]; break; }
            if (better) best = { score, channel, at, start, end };
          }
          if (keepStart || !next || next.startGrid >= note.endGrid) break;
        }
      });
      if (!best) { skipped++; continue; }
      const voice = voices[best.channel];
      Object.assign(note, { startGrid: best.start, endGrid: best.end, durGrid: best.end - best.start, slur: false });
      delete note.fullEndGrid;
      // V0 음에서 슬러로 이어지면 뒤의 음까지 소리가 사라진다.
      if (voice[best.at]?.slur && voice[best.at].startGrid === best.end) voice[best.at].slur = false;
      voice.splice(best.at, 0, note);
    }
    return skipped;
  }

  // 볼륨 조절로 V0 음이 소리 나게 되면(options.silentRaise[채널] > 0 = 그 채널에서 V0 음이 갖게 될 볼륨) 그 음도 소리 나는 음으로 보고 다시 배치한다.
  // V0 음이 어느 채널에 놓이는지에 따라 소리가 나는지가 정해지므로, 먼저 배치해 보고 소리 나게 된 음을 넣어 다시 배치한다.
  // 다시 배치했을 때 볼륨을 올리지 않은 채널로 간 음은 빼고 되풀이한다(빼기만 하므로 반드시 끝난다). 결과 MML에는 늘 V0으로 쓰고, 볼륨은 호출한 쪽이 올린다.
  const SILENT_RAISE_PASSES = 6;
  function withSilentRaise(convert, bytes, fileName, options) {
    const raise = Array.isArray(options.silentRaise) ? options.silentRaise.map(v => clampInt(Number(v) || 0, 0, 15)) : [];
    let result = convert(bytes, fileName, options, null);
    if (!raise.some(v => v > 0) || !result.silentPlacement.size) return result;
    // 빈자리가 없어 놓이지 못한 음(-1)도 소리가 나게 되면 배치 후보다.
    const highest = Math.max(...raise);
    const raisedVolume = channel => (channel < 0 ? highest : raise[channel] || 0);
    let active = new Map([...result.silentPlacement].map(([key, channel]) => [key, raisedVolume(channel)]).filter(([, volume]) => volume > 0));
    for (let pass = 0; pass < SILENT_RAISE_PASSES && active.size; pass++) {
      result = convert(bytes, fileName, options, active);
      const stay = new Map([...active].filter(([key]) => raisedVolume(result.silentPlacement.get(key) ?? -1) > 0));
      if (stay.size === active.size) return result;
      active = stay;
    }
    return active.size ? result : convert(bytes, fileName, options, null);
  }

  // 파일의 V0 음마다 번호(silentKey)를 붙이고, 이번 배치에서 소리 나는 음으로 볼 것(active: 번호 → 볼륨)은 세기를 준다.
  function applySilentRaise(notes, active) {
    notes.forEach((note, index) => {
      if (!note.silent) return;
      note.silentKey = index;
      const volume = active?.get(index) || 0;
      if (!(volume > 0)) return;
      note.silent = false;
      note.raised = true;
      note.velocity = note.effectiveVelocity = volume === 1 ? 1 : 9 * volume - 8;
    });
  }

  // 배치가 끝난 뒤: 소리 나는 음으로 보고 배치한 V0 음을 V0으로 되돌린다. V0과 소리 나는 음 사이는 슬러로 잇지 않는다.
  function finishRaisedNotes(voices) {
    const placement = new Map();
    voices.forEach((voice, channel) => voice.forEach((note, i) => {
      if (note.silentKey != null) placement.set(note.silentKey, channel);
      if (note.raised) note.velocity = 0;
      if (note.slur && i > 0 && Boolean(voice[i - 1].raised) !== Boolean(note.raised)) note.slur = false;
    }));
    return placement;
  }

  function requantizeVoiceNotes(voice, division) {
    if (!Array.isArray(voice) || !voice.length) return voice;
    const spans = MabiTime.quantizeWithTriplets(voice, { division, exact: true, getStart: n => n.startGrid, getEnd: n => n.endGrid });
    const rows = voice.map((note, index) => ({ note, start: spans[index].start, end: spans[index].end }))
      .sort((a, b) => a.start - b.start || b.note.velocity - a.note.velocity);
    const kept = [];
    for (const row of rows) {
      const last = kept[kept.length - 1];
      if (last && last.start === row.start) continue; // 같은 자리에 몰린 음은 앞(볼륨 큰) 음만 남긴다
      if (last && last.end > row.start) last.end = row.start;
      kept.push(row);
    }
    voice.length = 0;
    for (const row of kept) {
      row.note.startGrid = row.start;
      row.note.endGrid = row.end;
      row.note.durGrid = row.end - row.start;
      voice.push(row.note);
    }
    return voice;
  }

  // 양자화 단위의 일반 격자(칸): 64 → 3, 32 → 6, 16 → 12. 셋잇단 격자는 MabiTime.quantizeSteps가 함께 정한다.
  function quantizeGridStep(division) {
    return MabiTime.quantizeSteps(division).straight;
  }

  function quantizeGridValue(value, step = GRID_64, minimum = 0) {
    const unit = Math.max(1, Number(step) || GRID_64);
    return Math.max(minimum, Math.round((Number(value) || 0) / unit) * unit);
  }

  // 원본 노트(틱)를 셋잇단을 알아보는 양자화로 칸에 놓는다(공용 MabiTime 규칙). 같은 트랙 · 채널끼리 박마다 격자를 고른다.
  // offsetTicks: 곡 전체가 격자에서 일정하게 어긋난 만큼(녹음 지연 등). 빼고 양자화한다.
  function quantizeTickNotes(notes, ticksPerGrid, division, getStart = n => n.startTick, getEnd = n => n.endTick, offsetTicks = 0) {
    const off = Number(offsetTicks) || 0;
    return MabiTime.quantizeWithTriplets(notes, {
      division,
      getStart: n => Math.max(0, getStart(n) - off) / ticksPerGrid,
      getEnd: n => Math.max(0, getEnd(n) - off) / ticksPerGrid,
      groupOf: n => `${n.trackIndex ?? 0}|${n.channel ?? n.ch ?? 0}`,
      exactTolerance: 0.6 / Math.max(1, ticksPerGrid),
    });
  }
  // 곡 전체의 격자 어긋남(틱): 정리 엔진과 같은 규칙. 양자화 격자 한 칸의 0 · 1/4 · 2/4 · 3/4 가운데
  // 음 시작이 일반 · 셋잇단 격자에 가장 잘 맞는 값을 고른다(정확한 파일은 0).
  function estimateGridOffsetTicks(starts, ticksPerGrid, division) {
    const steps = MabiTime.quantizeSteps(division);
    const g = steps.straight * ticksPerGrid, gt = steps.triplet * ticksPerGrid;
    const dist = (v, step) => { const r = ((v % step) + step) % step; return Math.min(r, step - r); };
    let best = 0, bestErr = Infinity;
    for (let k = 0; k < 4; k++) {
      const o = k * g / 4;
      let err = 0;
      for (const t of starts) err += Math.min(dist(t - o, g), dist(t - o, gt));
      if (err < bestErr - 1e-9) { bestErr = err; best = o; }
    }
    return best;
  }

  function buildMidiInstrumentPreview(bytes, instrumentChoiceId, options = {}) {
    const midi = parseMidiFile(bytes, options);
    if (midi.smpteDivision) throw new Error(tr("midi.err_smpte"));
    const ppq = midi.ppq;
    const ticksPerGrid = ppq / GRID_PER_BEAT;
    const sourceGroups = buildInstrumentSourceGroups(midi, ticksPerGrid);
    const instrumentGroups = buildInstrumentChoices(sourceGroups);
    const choiceMap = new Map(instrumentGroups.map(g => [g.id, g]));
    const choice = choiceMap.get(String(instrumentChoiceId || ""));
    if (!choice) throw new Error(tr("midi.err_no_preview_inst"));

    const sourceToChoice = new Map();
    for (const c of instrumentGroups) {
      for (const sourceId of c.sourceGroupIds || []) sourceToChoice.set(sourceId, c.id);
    }

    let nextNoteId = 1;
    const rawNotes = midi.notes
      .map(n => {
        if (!isMmlPitchSupported(n.midi)) return null;
        const sourceInfo = getInstrumentGroupInfo(n);
        const choiceId = sourceToChoice.get(sourceInfo.id) || sourceInfo.choiceId;
        if (choiceId !== choice.id || n.silent) return null;   // V0 음은 들리지 않는다
        const startGrid = Math.max(0, Math.round(n.startTick / ticksPerGrid));
        // 원음 미리듣기: 페달로 늘어난 길이까지 울린다.
        const durGrid = Math.max(1, Math.round((Math.max(n.endTick, n.pedalEndTick || 0) - n.startTick) / ticksPerGrid));
        return {
          id: `preview-${nextNoteId++}`,
          midi: n.midi,
          startGrid,
          endGrid: startGrid + durGrid,
          durGrid,
          midiVelocity: playbackVelocity(n),
          velocity: midiVelocityToMmlVolume(playbackVelocity(n)),
          channel: n.channel,
          program: normalizeProgram(n.program),
          bankMsb: normalizeBank(n.bankMsb),
          bankLsb: normalizeBank(n.bankLsb),
          instrumentGroupId: sourceInfo.id,
          instrumentChoiceId: choice.id,
          isBeat: Boolean(choice.isBeat || sourceInfo.isBeat),
          isPercussion: Boolean(choice.isBeat || sourceInfo.isBeat)
        };
      })
      .filter(Boolean);

    if (!rawNotes.length) throw new Error(tr("midi.err_no_preview_notes_selected"));

    const { notes } = mergeDuplicateGridNotes(rawNotes);
    notes.sort((a, b) => a.startGrid - b.startGrid || b.midi - a.midi || b.velocity - a.velocity);

    const firstGrid = Math.min(...notes.map(n => n.startGrid));
    const tempoGridEvents = normalizeGridTempos(normalizeMidiTempos(midi.tempoEvents).map(t => ({
      grid: Math.max(0, Math.round(t.tick / ticksPerGrid)),
      bpm: t.bpm
    })));
    // fromSeconds(선택): 곡 처음 기준 초. 주면 그 위치부터 들려준다(없으면 이 악기의 첫 음부터).
    //   그 위치에 울리는 음이 없고 다음 음까지 0.5초 넘게 비면, 가장 가까운 음 조금 앞으로 옮긴다.
    // skipGapSeconds(선택): 이만큼 이상 아무 음도 없는 구간은 0.3초 쉼만 남기고 건너뛴다.
    //   건너뛴 자리는 timeMap([{ at: 미리듣기 초, source: 곡 초 }])으로 돌려준다.
    const timed = notes.map(n => ({ n, s: gridToSeconds(n.startGrid, tempoGridEvents), e: gridToSeconds(n.endGrid, tempoGridEvents) }));
    const fromSeconds = Number(options.fromSeconds);
    let firstSec = timed.length ? timed[0].s : 0;
    if (Number.isFinite(fromSeconds) && options.fromSeconds != null) {
      const t = Math.max(0, fromSeconds);
      firstSec = t;
      const sounding = timed.some(x => x.s <= t + 1e-6 && x.e > t + 0.05);
      const next = timed.find(x => x.s > t);
      if (!sounding && (!next || next.s - t > 0.5)) {
        let prev = null;
        for (const x of timed) { if (x.s <= t) prev = x; else break; }
        const nearest = !prev ? next : !next ? prev : (t - prev.s <= next.s - t ? prev : next);
        if (nearest) firstSec = Math.max(0, nearest.s - 0.15);
      }
    }
    const maxSeconds = Math.max(2, Math.min(20, Number(options.maxSeconds ?? options.seconds ?? 8) || 8));
    const tailSeconds = Math.max(0.25, Math.min(2, Number(options.tailSeconds ?? 0.75) || 0.75));
    const skipGap = Number(options.skipGapSeconds);
    const gapLimit = Number.isFinite(skipGap) && skipGap > 0 ? skipGap : Infinity;
    const GAP_KEEP = 0.3;
    const previewNotes = [];
    const timeMap = [{ at: 0, source: firstSec }];
    let shift = 0;
    let soundEnd = firstSec;
    for (const x of timed) {
      if (x.e <= firstSec) continue;
      if (x.s >= firstSec && x.s - soundEnd >= gapLimit) {
        shift += x.s - soundEnd - GAP_KEEP;
        timeMap.push({ at: x.s - firstSec - shift, source: x.s });
      }
      if (x.e > soundEnd) soundEnd = x.e;
      const start = x.s - firstSec - shift;
      if (start > maxSeconds) break;
      const end = x.e - firstSec - shift;
      const clippedStart = Math.max(0, start);
      const clippedEnd = Math.min(maxSeconds + tailSeconds, end);
      const durationSec = clippedEnd - clippedStart;
      if (durationSec <= 0.01) continue;
      previewNotes.push({
        part: 0,
        midi: x.n.midi,
        start: clippedStart,
        durationSec,
        volume: x.n.velocity
      });
    }
    if (!previewNotes.length) throw new Error(tr("midi.err_preview_silent"));

    const program = normalizeProgram(choice.program);
    const bankMsb = normalizeBank(choice.bankMsb);
    const bankLsb = normalizeBank(choice.bankLsb);
    const duration = previewNotes.reduce((m, n) => Math.max(m, n.start + n.durationSec), 0);
    return {
      instrumentId: choice.id,
      instrumentName: choice.instrumentName,
      isBeat: Boolean(choice.isBeat),
      program,
      bankMsb,
      bankLsb,
      notes: previewNotes,
      duration,
      firstGrid,
      startSeconds: firstSec,
      timeMap,
      noteCount: rawNotes.length
    };
  }

  // 곡 전체 시간(첫 음~마지막 음, 박 단위)의 1/30도 안 되게 음이 있는 악기 파트 id 목록.
  // Simple·Player가 처음 악기를 고를 때 뺀다. 빼고 나면 남는 악기가 없을 때는 빈 목록을 돌려준다(전부 넣음).
  // 드럼 채널(10번)을 타악기마다 나눈 항목(드럼·북 · 심벌즈 …)은 드럼 한 벌을 쪼갠 것이라 드물게 쳐도 빼지 않는다.
  function sparseInstrumentGroupIds(bytes, options = {}) {
    const ratio = Number(options.ratio) > 0 ? Number(options.ratio) : 1 / 30;
    let midi;
    try { midi = parseMidiFile(bytes, options); } catch (_) { return []; }
    if (!midi || midi.smpteDivision || !(midi.ppq > 0)) return [];
    const ppq = midi.ppq;
    const sourceGroups = buildInstrumentSourceGroups(midi, ppq / GRID_PER_BEAT);
    const choices = buildInstrumentChoices(sourceGroups);
    const sourceToChoice = new Map();
    for (const choice of choices) for (const sourceId of choice.sourceGroupIds || []) sourceToChoice.set(sourceId, choice.id);
    const beatsById = new Map();
    const keepIds = new Set();
    let firstBeat = Infinity, lastBeat = -Infinity;
    for (const n of midi.notes || []) {
      if (!isMmlPitchSupported(n.midi)) continue;
      const info = getInstrumentGroupInfo(n);
      const id = String(sourceToChoice.get(info.id) || info.choiceId || "");
      if (!id) continue;
      const b0 = Math.floor(Math.max(0, n.startTick) / ppq);
      const b1 = Math.max(b0, Math.floor((Math.max(n.endTick, n.startTick + 1) - 1) / ppq));
      if (b0 < firstBeat) firstBeat = b0;
      if (b1 > lastBeat) lastBeat = b1;
      if (info.isDrumNoteGroup) { keepIds.add(id); continue; }
      if (!beatsById.has(id)) beatsById.set(id, new Set());
      const set = beatsById.get(id);
      for (let b = b0; b <= b1; b++) set.add(b);
    }
    if ((!beatsById.size && !keepIds.size) || !Number.isFinite(firstBeat)) return [];
    const total = Math.max(1, lastBeat - firstBeat + 1);
    const sparse = [...beatsById].filter(([id, set]) => !keepIds.has(id) && set.size / total < ratio).map(([id]) => id);
    return sparse.length >= beatsById.size + [...keepIds].filter(id => !beatsById.has(id)).length ? [] : sparse;
  }

  function buildMidiFilePreview(bytes, options = {}) {
    const midi = parseMidiFile(bytes, options);
    if (midi.smpteDivision) throw new Error(tr("midi.err_smpte"));
    const ppq = midi.ppq;
    const ticksPerGrid = ppq / GRID_PER_BEAT;
    let nextNoteId = 1;
    const rawNotes = midi.notes.filter(n => !n.silent).map(n => {
      const sourceInfo = getInstrumentGroupInfo(n);
      const startGrid = Math.max(0, Math.round(n.startTick / ticksPerGrid));
      const durGrid = Math.max(1, Math.round((Math.max(n.endTick, n.pedalEndTick || 0) - n.startTick) / ticksPerGrid));
      const sourceChannel = clampInt(Number(n.channel) || 0, 0, 15);
      return {
        id: `file-preview-${nextNoteId++}`,
        midi: n.midi,
        startGrid,
        endGrid: startGrid + durGrid,
        durGrid,
        midiVelocity: playbackVelocity(n),
        velocity: midiVelocityToMmlVolume(playbackVelocity(n)),
        channel: sourceChannel,
        part: sourceChannel % 6,
        program: normalizeProgram(n.program),
        bankMsb: normalizeBank(n.bankMsb),
        bankLsb: normalizeBank(n.bankLsb),
        instrumentGroupId: sourceInfo.id,
        instrumentChoiceId: sourceInfo.choiceId,
        isBeat: Boolean(sourceInfo.isBeat),
        isPercussion: Boolean(sourceInfo.isBeat)
      };
    });
    if (!rawNotes.length) throw new Error(tr("midi.err_no_preview_notes"));

    const { notes } = mergeDuplicateGridNotes(rawNotes);
    notes.sort((a, b) => a.startGrid - b.startGrid || b.midi - a.midi || b.velocity - a.velocity);
    const firstGrid = Math.min(...notes.map(n => n.startGrid));
    const tempoGridEvents = normalizeGridTempos(normalizeMidiTempos(midi.tempoEvents).map(t => ({
      grid: Math.max(0, Math.round(t.tick / ticksPerGrid)),
      bpm: t.bpm
    })));
    const firstSec = gridToSeconds(firstGrid, tempoGridEvents);
    const maxSeconds = Math.max(5, Math.min(900, Number(options.maxSeconds ?? options.seconds ?? 45) || 45));
    const tailSeconds = Math.max(0.25, Math.min(3, Number(options.tailSeconds ?? 1.0) || 1.0));
    const previewNotes = [];
    for (const n of notes) {
      const start = gridToSeconds(n.startGrid, tempoGridEvents) - firstSec;
      if (start > maxSeconds) break;
      const end = gridToSeconds(n.endGrid, tempoGridEvents) - firstSec;
      const clippedStart = Math.max(0, start);
      const clippedEnd = Math.min(maxSeconds + tailSeconds, end);
      const durationSec = clippedEnd - clippedStart;
      if (durationSec <= 0.01) continue;
      previewNotes.push({
        id: n.id,
        part: clampInt(Number(n.part ?? n.channel ?? 0), 0, 5),
        channel: clampInt(Number(n.channel) || 0, 0, 15),
        midi: n.midi,
        start: clippedStart,
        durationSec,
        volume: n.velocity,
        bankMsb: normalizeBank(n.bankMsb),
        bankLsb: normalizeBank(n.bankLsb),
        program: normalizeProgram(n.program),
        isBeat: Boolean(n.isBeat || n.isPercussion)
      });
    }
    if (!previewNotes.length) throw new Error(tr("midi.err_preview_silent"));

    let initialTempo = tempoGridEvents[0] || { grid: 0, bpm: 120 };
    for (const event of tempoGridEvents) {
      if (event.grid > firstGrid) break;
      initialTempo = event;
    }
    const shiftedTempoEvents = [{ grid: 0, bpm: initialTempo.bpm, explicit: initialTempo.grid === firstGrid }];
    for (const event of tempoGridEvents) {
      if (event.grid <= firstGrid) continue;
      const shiftedGrid = event.grid - firstGrid;
      const last = shiftedTempoEvents[shiftedTempoEvents.length - 1];
      if (last && last.grid === shiftedGrid) last.bpm = event.bpm;
      else if (!last || last.bpm !== event.bpm) shiftedTempoEvents.push({ grid: shiftedGrid, bpm: event.bpm, explicit: true });
    }
    const tempoMap = shiftedTempoEvents.map(event => ({
      beat: event.grid / GRID_PER_BEAT,
      time: Math.max(0, gridToSeconds(firstGrid + event.grid, tempoGridEvents) - firstSec),
      bpm: event.bpm,
      part: -1,
      explicit: Boolean(event.explicit),
      sourceStart: -1,
      sourceEnd: -1,
      globalSourceStart: -1,
      globalSourceEnd: -1
    }));
    const duration = previewNotes.reduce((m, n) => Math.max(m, n.start + n.durationSec), 0);
    const tempoMarkers = tempoMap
      .filter((event, index, list) => index === 0 || event.bpm !== list[index - 1].bpm)
      .filter(event => event.time <= duration + 0.001)
      .map(event => ({ ...event }));
    return {
      notes: previewNotes,
      rests: [],
      duration,
      firstGrid,
      noteCount: notes.length,
      previewSeconds: maxSeconds,
      tempoMap,
      tempoMarkers
    };
  }

  // ---- MABI_MAX_SUSTAIN(utils.js 참고): 한 음은 T120 L1 + L2(3초)까지만 살린다 ----
  const maxSustainSeconds = () => Number(window.MabiUtils?.MABI_MAX_SUSTAIN_SECONDS) || 3;
  // startGrid에서 3초가 지나는 격자 위치(템포 변화 반영). tempos = normalizeGridTempos 결과.
  function sustainCapGrid(startGrid, tempos) {
    let remain = maxSustainSeconds();
    let pos = startGrid;
    let i = 0;
    let bpm = tempos[0]?.bpm || 120;
    while (i < tempos.length && tempos[i].grid <= pos) { bpm = tempos[i].bpm; i++; }
    for (;;) {
      const secPerGrid = 60 / bpm / GRID_PER_BEAT;
      const nextGrid = i < tempos.length ? tempos[i].grid : Infinity;
      const reach = pos + remain / secPerGrid;
      if (reach <= nextGrid) return reach;
      remain -= (nextGrid - pos) * secPerGrid;
      pos = nextGrid; bpm = tempos[i].bpm; i++;
    }
  }
  // 격자 노트: 채널 배정 동안만 3초를 넘는 음을 3초 지점(격자 단위로 내림)까지로 본다. 그 뒤는 다른 음이 들어올 수 있는 빈자리로 친다.
  // 원래 끝은 fullEndGrid에 두고, 배정이 끝나면 restoreSustainCappedVoices가 다음 음 시작 전까지 원래 길이를 되살린다(소리 길이는 그대로).
  function capGridNotesSustain(notes, tempoEvents, step = 1) {
    const tempos = normalizeGridTempos(tempoEvents || []);
    const unit = Math.max(1, Math.round(Number(step) || 1));
    let capped = 0;
    for (const n of notes || []) {
      const cap = n.startGrid + Math.max(unit, Math.floor((sustainCapGrid(n.startGrid, tempos) - n.startGrid + 1e-6) / unit) * unit);
      if (n.endGrid > cap) { n.fullEndGrid = n.endGrid; n.endGrid = cap; if ("durGrid" in n) n.durGrid = cap - n.startGrid; capped++; }
    }
    return capped;
  }
  // 배정이 끝난 채널: 판단용으로 줄였던 음을 원래 길이로 되돌리되, 같은 채널의 다음 음 시작을 넘지 않는다.
  function restoreSustainCappedVoices(voices) {
    for (const voice of voices || []) {
      const sorted = voice.slice().sort((a, b) => a.startGrid - b.startGrid || a.endGrid - b.endGrid);
      sorted.forEach((n, i) => {
        if (!(n.fullEndGrid > n.endGrid)) return;
        const limit = i + 1 < sorted.length ? sorted[i + 1].startGrid : Infinity;
        const end = Math.min(n.fullEndGrid, limit);
        if (end > n.endGrid) { n.endGrid = end; if ("durGrid" in n) n.durGrid = end - n.startGrid; }
      });
    }
  }
  // 틱 노트({s, e}): tempos = [[틱, 4분음표당 마이크로초], ...]. 편곡 엔진 판단용으로만 e를 줄이고 원래 끝은 fe에 둔다
  // (엔진이 마지막에 다음 음 시작 전까지 fe로 되살린다).
  function capTickNotesSustain(notes, tempos, ppq) {
    const list = (tempos || []).slice().sort((a, b) => a[0] - b[0]);
    if (!list.length || list[0][0] > 0) list.unshift([0, 500000]);
    for (const n of notes || []) {
      let remain = maxSustainSeconds();
      let pos = n.s;
      let i = 0;
      let mpqn = list[0][1];
      while (i < list.length && list[i][0] <= pos) { mpqn = list[i][1]; i++; }
      let cap;
      for (;;) {
        const secPerTick = mpqn / 1e6 / ppq;
        const next = i < list.length ? list[i][0] : Infinity;
        const reach = pos + remain / secPerTick;
        if (reach <= next) { cap = reach; break; }
        remain -= (next - pos) * secPerTick;
        pos = next; mpqn = list[i][1]; i++;
      }
      if (n.e > cap) { n.fe = n.e; n.e = Math.max(n.s + 1, Math.floor(cap)); }
      // n.pe: 페달로 늘어난 끝. 3초 안에서만, 엔진이 마지막에 다음 음 전까지 되살린다.
      if (n.pe > n.e) { const pedalEnd = Math.min(n.pe, Math.floor(cap)); if (pedalEnd > Math.max(n.e, n.fe || 0)) n.fe = pedalEnd; }
    }
  }
  // 슬러 묶음이 첫 음 시작부터 지금 위치까지 3초에 닿았는가(닿았으면 다음 음을 &로 잇지 않는다)
  // seconds: 슬러 탐색 시간(채널별, 0.1~3초). 없으면 3초. 음 길이 판단(배정용 3초)에는 쓰지 않고 슬러 판단에만 쓴다.
  function slurWindowSeconds(seconds) {
    const max = maxSustainSeconds();
    const raw = Number(seconds);
    if (seconds == null || seconds === "" || !Number.isFinite(raw)) return max;
    return Math.max(0.1, Math.min(max, Math.round(raw * 10) / 10));
  }
  function normalizeChannelSlurWindowOption(list) {
    return Array.from({ length: Array.isArray(list) ? Math.max(6, Math.min(12, list.length)) : 12 }, (_, index) => slurWindowSeconds(Array.isArray(list) ? list[index] : list));
  }
  function sustainReached(fromGrid, toGrid, tempoEvents, seconds) {
    return gridToSeconds(toGrid, tempoEvents) - gridToSeconds(fromGrid, tempoEvents) >= slurWindowSeconds(seconds) - 1e-6;
  }
  // 다음 음을 이으면 3초를 넘는 경우: 그 음이 3초 범위(묶음 첫 음 시작부터) 안에서 울리는 부분이 음 길이의 50% 미만이면 잇지 않는다.
  function slurOverflowTooShort(chainStartGrid, nextStartGrid, nextEndGrid, tempoEvents, seconds) {
    const limit = gridToSeconds(chainStartGrid, tempoEvents) + slurWindowSeconds(seconds);
    const start = gridToSeconds(nextStartGrid, tempoEvents);
    const end = gridToSeconds(nextEndGrid, tempoEvents);
    if (end <= limit + 1e-6 || end <= start) return false;
    return Math.max(0, limit - start) / (end - start) < 0.5 - 1e-9;
  }
  // 슬러로 잇지 말아야 하는가: 이미 3초에 닿았거나, 다음 음이 3초 안에서 절반도 못 울릴 때
  function slurSustainBlocked(chainStartGrid, currentEndGrid, nextStartGrid, nextEndGrid, tempoEvents, seconds) {
    return sustainReached(chainStartGrid, currentEndGrid, tempoEvents, seconds)
      || slurOverflowTooShort(chainStartGrid, nextStartGrid, nextEndGrid, tempoEvents, seconds);
  }

  function gridToSeconds(grid, tempoEvents) {
    const target = Math.max(0, Math.round(Number(grid) || 0));
    const events = normalizeGridTempos(tempoEvents || []);
    let sec = 0;
    let pos = 0;
    let bpm = events[0]?.bpm || 120;
    for (let i = 1; i < events.length; i++) {
      const ev = events[i];
      if (ev.grid >= target) break;
      sec += (ev.grid - pos) * (60 / bpm / GRID_PER_BEAT);
      pos = ev.grid;
      bpm = ev.bpm;
    }
    sec += Math.max(0, target - pos) * (60 / bpm / GRID_PER_BEAT);
    return sec;
  }

  // ---- 효과 채널(에코 · 코러스) -----------------------------------------------------------------
  // MML에는 리버브 · 코러스가 없으므로, 파일의 효과 기록을 빈 채널에 다시 까는 음으로 옮긴다.
  //   에코   ← MIDI 리버브(CC91): 리버브가 걸린 선율 음을 8분음표 뒤에 작게 한 번 더(90년대 게임 · MIDI의 '지연 노트' 기법).
  //            8분음표보다 짧은 음은 건너뛴다(빠른 음이 지저분해지지 않게). 리버브가 깊을수록 덜 줄인다(V -6 ~ -2).
  //   코러스 ← MIDI 코러스(CC93): 코러스가 걸린 선율 음을 같은 악기로 한 옥타브 위(선율이 높으면 아래)에 작게(V -5 ~ -2).
  // 음마다 depth(0~127, 그 음을 칠 때의 CC 값)를 넘긴다. depth가 0인 음(파일에 기록이 없는 음)에는 효과를 만들지 않는다.
  const EFFECT_CC = { echo: "reverb", chorus: "chorus" };
  // 리버브 40은 GS · XG 신시사이저의 기본값이라 많은 MIDI가 모든 채널 앞머리에 습관처럼 넣는다(보통 방 정도의 기본 울림).
  // 그래서 에코는 기본값을 넘는 만큼만 의도한 울림으로 보고, 그 초과분을 0~127로 넓혀 깊이로 쓴다(40 이하면 에코 없음).
  const REVERB_BASE = 40;
  const echoDepthOf = reverb => (reverb > REVERB_BASE ? Math.round((reverb - REVERB_BASE) * 127 / (127 - REVERB_BASE)) : 0);
  const effectDrop = (kind, depth) => kind === "echo"
    ? clampInt(Math.round(6 - 4 * depth / 127), 2, 6)
    : clampInt(Math.round(5 - 3 * depth / 127), 2, 5);
  const EFFECT_KINDS = ["echo", "chorus"];
  function normalizeEffects(value) {
    const src = value && typeof value === "object" ? value : {};
    return EFFECT_KINDS.filter(kind => src[kind] === true);
  }
  // notes: [{ start, end, midi, volume, slur }], 같은 단위. 결과도 같은 모양.
  // options.everyNote(코러스): 화음을 한 줄로 줄이지 않고, 코러스가 걸린 음마다 옥타브를 바꾼 음을 딱 하나씩 만든다(Editor처럼 채널 수 제약이 없는 곳).
  function buildEffectLine(kind, notes, options = {}) {
    const beat = Number(options.beat) || GRID_PER_BEAT;
    const list = (notes || []).filter(n => n && n.end > n.start).slice().sort((a, b) => a.start - b.start || b.midi - a.midi);
    if (kind === "chorus" && options.everyNote) {
      const pitches = list.map(n => n.midi);
      const average = pitches.length ? pitches.reduce((a, b) => a + b, 0) / pitches.length : 60;
      const shift = average >= 72 ? -12 : 12;
      return list.filter(n => n.depth > 0).map(n => {
        let midi = n.midi + shift;
        if (midi > MML_MAX_MIDI || midi < MML_MIN_MIDI) midi = n.midi - shift;
        return { ...n, midi, volume: Math.max(1, Math.round(n.volume) - effectDrop(kind, n.depth)) };
      }).filter(n => isMmlPitchSupported(n.midi));
    }
    // 같은 순간의 화음은 위 음 하나만(선율)
    const line = [];
    for (const n of list) {
      const last = line[line.length - 1];
      if (last && Math.abs(last.start - n.start) < 1e-9) continue;
      if (last && last.end > n.start) last.end = n.start;
      line.push({ ...n });
    }
    let out;
    if (kind === "echo") {
      const delay = beat / 2;
      out = line.map(n => ({ ...n, depth: echoDepthOf(n.depth) }))
        .filter(n => n.depth > 0 && n.end - n.start >= beat / 2 - 1e-9)
        .map(n => ({ ...n, start: n.start + delay, end: n.end + delay, volume: Math.max(1, Math.round(n.volume) - effectDrop(kind, n.depth)) }));
    } else {
      const pitches = line.map(n => n.midi);
      const average = pitches.length ? pitches.reduce((a, b) => a + b, 0) / pitches.length : 60;
      const shift = average >= 72 ? -12 : 12;
      out = line.filter(n => n.depth > 0).map(n => {
        let midi = n.midi + shift;
        if (midi > MML_MAX_MIDI || midi < MML_MIN_MIDI) midi = n.midi - shift;
        return { ...n, midi, volume: Math.max(1, Math.round(n.volume) - effectDrop(kind, n.depth)) };
      });
    }
    for (let i = 0; i + 1 < out.length; i++) if (out[i].end > out[i + 1].start) out[i].end = out[i + 1].start;
    return out.filter(n => n.end > n.start && isMmlPitchSupported(n.midi));
  }
  // 격자 채널(voice)에서 효과 채널을 만든다.
  // depthOf(n): 그 음의 효과 깊이. 없으면 음에 붙은 reverb · chorus 값을 쓴다.
  function buildEffectVoice(kind, voice, depthOf = null) {
    const field = EFFECT_CC[kind];
    const line = (voice || []).filter(n => !n.isBeat && !n.drumHit).map(n => ({ start: n.startGrid, end: n.endGrid, midi: n.midi, volume: n.velocity, slur: Boolean(n.slur), depth: Number(depthOf ? depthOf(n, field) : n[field]) || 0 }));
    return buildEffectLine(kind, line, { beat: GRID_PER_BEAT }).map(n => ({ midi: n.midi, startGrid: n.start, endGrid: n.end, durGrid: n.end - n.start, velocity: n.volume, slur: n.slur, effect: kind }));
  }  // Player: 효과 음을 따로 채널에 두지 않고, 원래 음을 깐 채널 가운데 멜로디와 같은 악기 채널(targets, 앞쪽이 먼저)을 꾸민다.
  // MML 채널은 한 번에 한 음이므로 원래 음의 짜임이 흐트러지지 않는 자리에만 넣는다.
  //   빈 구간         : 앞 음이 끝난 뒤에 넣고, 다음 음 앞에서 끊는다.
  //   페달 꼬리       : 건반을 뗀 뒤 페달로만 울리는 꼬리는 효과 음 자리에서 끊어도 된다.
  //   긴 앞 음의 끝   : 앞 음이 원래 길이의 2/3 이상(그리고 8분음표 이상) 울린 뒤라면 끝을 잘라 넣는다.
  //   넣지 않는 자리  : 다음 음이 앞 음과 슬러로 이어지는 곳, 드럼, 16분음표(12칸)보다 짧게 남는 효과 음.
  const EFFECT_MIN_GRID = GRID_PER_BEAT / 4;
  const EFFECT_KEEP_RATIO = 2 / 3;
  const EFFECT_KEEP_MIN_GRID = GRID_PER_BEAT / 2;
  function fillEffectGaps(kind, source, voices, targets, depthOf = null) {
    const effectNotes = buildEffectVoice(kind, source, depthOf);
    let placed = 0, trimmed = 0;
    for (const e of effectNotes) {
      for (const index of targets) {
        const voice = voices[index];
        if (!voice) continue;
        let at = 0;
        while (at < voice.length && voice[at].startGrid < e.startGrid) at++;
        const prev = voice[at - 1], next = voice[at];
        if (next && next.slur) continue;   // 다음 음이 앞 음과 이어지는 자리
        const end = Math.min(e.endGrid, next ? next.startGrid : Infinity);
        if (end - e.startGrid < EFFECT_MIN_GRID) continue;
        let cut = null;
        if (prev && Math.max(prev.endGrid, prev.fullEndGrid || 0) > e.startGrid) {
          if (prev.isBeat || prev.drumHit) continue;
          if (prev.endGrid <= e.startGrid) cut = "pedal";
          else {
            const kept = e.startGrid - prev.startGrid, len = prev.endGrid - prev.startGrid;
            if (kept < EFFECT_KEEP_MIN_GRID || kept < len * EFFECT_KEEP_RATIO) continue;
            cut = "tail";
          }
        }
        if (cut === "tail") { prev.endGrid = e.startGrid; prev.durGrid = prev.endGrid - prev.startGrid; trimmed++; }
        if (cut && prev.fullEndGrid > e.startGrid) prev.fullEndGrid = e.startGrid;
        voice.splice(at, 0, { ...e, endGrid: end, durGrid: end - e.startGrid, slur: false });
        placed++;
        break;
      }
    }
    return { kind, placed, trimmed, total: effectNotes.length, targets: targets.slice() };
  }


  function midiToMml(bytes, fileName = "MIDI", options = {}) {
    return withSilentRaise(convertMidiToMml, bytes, fileName, options);
  }

  function convertMidiToMml(bytes, _fileName, options, silentActive) {
    const midi = parseMidiFile(bytes, options);
    applySilentRaise(midi.notes, silentActive);
    if (midi.smpteDivision) throw new Error(tr("midi.err_smpte"));

    const ppq = midi.ppq;
    const ticksPerGrid = ppq / GRID_PER_BEAT; // 내부 격자는 공용 칸(1/48박). 양자화는 일반 · 셋잇단 격자를 창마다 고른다.
    const globalDivision = normalizeQuantizeDivision(options.quantizeDivision);
    // 채널별 양자화가 전체 값보다 촘촘하면(예: 전체 32, 채널 64) 가장 촘촘한 값으로 읽고, 굵은 채널은 배치 뒤에 다시 맞춘다.
    const channelQuantizeList = (Array.isArray(options.channelQuantize) ? options.channelQuantize : []).map(normalizeChannelQuantize);
    const channelSlurList = normalizeChannelSlurOption(options.channelSlur);
    const channelSlurWindow = normalizeChannelSlurWindowOption(options.channelSlurWindow);
    const channelDivisions = (Array.isArray(options.exportChannels) ? options.exportChannels : []).map(ch => normalizeChannelQuantize(ch?.quantizeDivision)).concat(channelQuantizeList);
    const quantizeDivision = channelDivisions.some(d => d === 64) ? 64 : globalDivision;
    const gridStep = quantizeGridStep(quantizeDivision);
    const warnings = [...midi.warnings];
    const unsupportedPitchCount = midi.notes.reduce((count, note) => count + (isMmlPitchSupported(note.midi) ? 0 : 1), 0);
    if (unsupportedPitchCount > 0) {
      warnings.push(tr("midi.warn_pitch_skipped", [fmt(unsupportedPitchCount), midiName(MML_MIN_MIDI), midiName(MML_MAX_MIDI)]));
    }
    const sourceGroups = buildInstrumentSourceGroups(midi, ticksPerGrid, gridStep);
    const instrumentGroups = buildInstrumentChoices(sourceGroups);
    const choiceMap = new Map(instrumentGroups.map(g => [g.id, g]));
    const sourceToChoice = new Map();
    for (const choice of instrumentGroups) {
      for (const sourceId of choice.sourceGroupIds || []) sourceToChoice.set(sourceId, choice.id);
    }
    // 병렬 악보(Player 12채널) 메뉴얼은 12칸을 그대로 넘긴다(scoreSize 6: 0 · 6번 채널이 각 악보의 템포를 갖는다).
    const partCount = clampInt(options.partCount ?? (Array.isArray(options.exportChannels) ? options.exportChannels.length : 3), 1, 12);
    const manualScoreSize = clampInt(options.scoreSize ?? partCount, 1, 12);
    const exportChannels = normalizeExportChannels(options, partCount, instrumentGroups);
    const roles = exportChannels.map(ch => ch.role);
    const selectedSet = new Set(exportChannels.flatMap(ch => ch.selectedInstrumentGroups));

    const normalizedMidiTempos = normalizeMidiTempos(midi.tempoEvents);
    const tempoGridEvents = normalizeGridTempos(normalizedMidiTempos.map(t => ({
      grid: quantizeGridValue(t.tick / ticksPerGrid, gridStep, 0),
      bpm: t.bpm
    })));

    let nextNoteId = 1;
    // 셋잇단을 알아보는 양자화: 고른 악기의 음만 모아 트랙 · 채널마다 박 단위로 일반 · 셋잇단 격자를 정한다.
    const selectedMidiNotes = midi.notes.filter(n => {
      if (!isMmlPitchSupported(n.midi)) return false;
      const info = getInstrumentGroupInfo(n);
      return selectedSet.has(sourceToChoice.get(info.id) || info.choiceId);
    });
    const spanOf = new Map();
    // V0 음이 소리 나는 음의 격자 판단에 끼지 않게 따로 맞춘다.
    for (const list of [selectedMidiNotes.filter(n => !n.silent), selectedMidiNotes.filter(n => n.silent)]) {
      if (list.length) quantizeTickNotes(list, ticksPerGrid, quantizeDivision).forEach((span, index) => spanOf.set(list[index], span));
    }
    const rawNotes = midi.notes
      .map(n => {
        if (!isMmlPitchSupported(n.midi)) return null;
        const sourceInfo = getInstrumentGroupInfo(n);
        const choiceId = sourceToChoice.get(sourceInfo.id) || sourceInfo.choiceId;
        const choice = choiceMap.get(choiceId);
        if (!selectedSet.has(choiceId)) return null;
        const span = spanOf.get(n);
        const startGrid = span.start;
        const durGrid = span.end - span.start;
        return {
          id: `note-${nextNoteId++}`,
          midi: n.midi,
          startGrid,
          endGrid: startGrid + durGrid,
          durGrid,
          midiVelocity: playbackVelocity(n),
          ...(n.silent ? { silent: true } : {}),
          ...(n.raised ? { raised: true } : {}),
          ...(n.silentKey != null ? { silentKey: n.silentKey } : {}),
          velocity: n.silent ? 0 : (choice?.isBeat || sourceInfo.isBeat) ? drumHitVolume(beatDrumKey(n), playbackVelocity(n)) : midiVelocityToMmlVolume(playbackVelocity(n)),
          startTick: n.startTick,
          endTick: n.endTick,
          // 벤드로 나뉜 뒤 조각은 늘 슬러(다시 치지 않음), 레가토 · 포르타멘토 페달은 가져오기 설정을 따른다.
          slur: Boolean(n.bendLink) || (Boolean(n.legato) && window.MobibardImportSlur !== false),
          ...(n.reverb > 0 ? { reverb: n.reverb } : {}),
          ...(n.chorus > 0 ? { chorus: n.chorus } : {}),
          pedalEndGrid: pedalEndGridOf(n, startGrid, startGrid + durGrid, ticksPerGrid, gridStep, tempoGridEvents),
          channel: n.channel,
          trackIndex: n.trackIndex,
          program: normalizeProgram(n.program),
          bankMsb: normalizeBank(n.bankMsb),
          bankLsb: normalizeBank(n.bankLsb),
          // UI 선택은 악기명 기준이지만, 완전 중복 병합은 원본 연주 그룹 기준으로만 한다.
          instrumentGroupId: sourceInfo.id,
          instrumentChoiceId: choiceId,
          isBeat: Boolean(choice?.isBeat || sourceInfo.isBeat),
          isPercussion: Boolean(choice?.isBeat || sourceInfo.isBeat)
        };
      })
      .filter(Boolean);

    // 드럼 해석(Player): "mabi" = 마비노기식 북 · 심벌, "raw" = 파일의 길이 · 세기 그대로. 없으면 종류별 볼륨 표.
    if (options.drumStyle === "mabi" || options.drumStyle === "raw") {
      for (const note of rawNotes) {
        if (note.channel !== 9 || note.silent) continue;
        const hit = options.drumStyle === "mabi" ? mabiDrumHit(note.midi, note.midiVelocity) : null;
        if (options.drumStyle === "raw") {
          note.drumRaw = true;
          note.velocity = midiVelocityToMmlVolume(note.midiVelocity);
        } else if (hit) {
          note.drumHit = hit;
          note.velocity = hit.volume;
          // 배치하는 동안은 32분으로 두어 타격끼리 자리를 뺏지 않게 한다(길이는 배치 뒤에 준다).
          note.durGrid = 2 * GRID_64;
          note.endGrid = note.startGrid + 2 * GRID_64;
        }
      }
    }

    if (!rawNotes.length) throw new Error(tr("midi.err_selected_no_notes"));
    // MABI_MAX_SUSTAIN: 채널에 나눠 담는 동안만 3초를 넘는 음을 3초까지로 본다(그 뒤로는 다른 음이 그 자리를 쓸 수 있다).
    capGridNotesSustain(rawNotes, tempoGridEvents, gridStep);
    // 페달(서스테인 · 소스테누토): 배정은 건반을 뗀 길이로 하고, 배정 뒤 같은 채널의 다음 음 전까지 페달 길이로 늘린다.
    for (const note of rawNotes) {
      if (note.pedalEndGrid > Math.max(note.endGrid, note.fullEndGrid || 0)) note.fullEndGrid = note.pedalEndGrid;
    }

    // Player 메뉴얼 모드(options.smartAuto): 신형 노트 분류기로 음마다 주선율/대선율/베이스/화음을 표시하고,
    // "자동" 노트 배치 채널이 맡을 역할과 "자동" 겹침 병합 판단에 쓴다. 다른 호출(에디터 등)은 예전 그대로다.
    let smartAuto = false;
    if (options.smartAuto === true && exportChannels.some(ch => ch.role === "auto" || ch.overlapMergeMode === "auto")) {
      smartAuto = labelNotesWithArranger(rawNotes, midi, ppq, options.arrangeWindow);
      if (smartAuto) resolveAutoTargets(rawNotes, exportChannels);
    }

    const { notes, mergedCount } = mergeDuplicateGridNotes(rawNotes);
    notes.sort((a, b) => a.startGrid - b.startGrid || b.midi - a.midi || b.velocity - a.velocity);

    const maxEndGrid = Math.max(0, ...notes.map(n => n.endGrid));
    const assignable = notes.filter(note => exportChannels.some(ch => canChannelUseNote(note, ch)));
    // V0 음은 소리 나는 음의 배치 · 후처리가 모두 끝난 뒤 빈자리에 넣는다(모두 V0이면 보통 음처럼 배치한다).
    const silentNotes = assignable.some(note => !note.silent) ? assignable.filter(note => note.silent) : [];
    const assignableNotes = silentNotes.length ? assignable.filter(note => !note.silent) : assignable;
    const assignment = assignNotesToVoices(assignableNotes, exportChannels, null, {
      ignoreSingle64thOverlap: options.ignoreSingle64thOverlap === true,
      // One quantize step: with 32nd-note quantization (6 cells) overlaps are multiples of the step, so a fixed
      // 64th-note tolerance would never apply.
      ignorableOverlapGrid: Math.max(IGNORABLE_OVERLAP_GRID, gridStep)
    });
    const { voices, placed, overlapMerged } = assignment;
    let { skipped } = assignment;
    restoreSustainCappedVoices(voices);   // 소리 길이는 원래대로(다음 음 전까지)
    // 채널별 후처리: 이 채널의 양자화(없으면 전체 값)가 기준보다 굵으면 다시 맞추고, 켜 둔 유형의 자동 슬러를 붙인다.
    const slurStats = [];
    voices.forEach((v, i) => {
      const cfg = exportChannels[i] || {};
      const division = cfg.quantizeDivision || channelQuantizeList[i] || globalDivision;
      if (quantizeGridStep(division) > gridStep) requantizeVoiceNotes(v, division);
      applyMabiDrumLengths(v);
      const slurTypes = cfg.slurTypes?.length ? cfg.slurTypes : channelSlurList[i];
      slurStats[i] = slurTypes?.length && window.MabiAutoSlur && !v.some(n => n.isBeat) ? window.MabiAutoSlur.apply(v, slurTypes, { sustainBlocked: (first, curEnd, nextStart, nextEnd) => slurSustainBlocked(first, curEnd, nextStart, nextEnd, tempoGridEvents, channelSlurWindow[i]) }) : null;
    });
    // 효과(에코 · 코러스): 멜로디(첫 채널)의 효과 음을 멜로디와 같은 악기 채널들의 빈 구간에 채운다(멜로디 채널이 먼저).
    // 같은 악기: 그 채널에서 가장 많이 쓰인 원본 악기 선택(instrumentChoiceId)이 멜로디와 같은 채널.
    const effects = [];
    const effectKinds = normalizeEffects(options.effects);
    if (effectKinds.length && voices[0]?.length) {
      const mainChoice = voice => {
        const count = new Map();
        for (const n of voice) if (!n.isBeat && n.instrumentChoiceId != null) count.set(n.instrumentChoiceId, (count.get(n.instrumentChoiceId) || 0) + 1);
        let best = null, max = 0;
        for (const [id, c] of count) if (c > max) { max = c; best = id; }
        return best;
      };
      const melodyChoice = mainChoice(voices[0]);
      const targets = [0];
      for (let i = 1; i < voices.length; i++) if (voices[i].length && melodyChoice != null && mainChoice(voices[i]) === melodyChoice) targets.push(i);
      const source = voices[0].slice();
      effectKinds.forEach(kind => effects.push(fillEffectGaps(kind, source, voices, targets)));
    }
    const silentPlacement = new Map([...assignable.filter(note => note.silentKey != null).map(note => [note.silentKey, -1]), ...finishRaisedNotes(voices)]);
    if (silentNotes.length) {
      skipped += placeSilentNotes(voices, silentNotes, (note, i) => canChannelUseNote(note, exportChannels[i]));
      voices.forEach((voice, i) => voice.forEach(note => { if (note.silentKey != null) silentPlacement.set(note.silentKey, i); }));
    }
    const finalEndGrid = Math.max(maxEndGrid, ...voices.flatMap(v => v.map(n => n.endGrid || 0)), 0);
    let parts = voices.map((v, i) => voiceToMml64(v, i % manualScoreSize === 0 ? tempoGridEvents : [], i % manualScoreSize === 0 ? finalEndGrid : 0, tempoGridEvents));
    // 채널별 볼륨 간소화: 전체를 같은 규칙으로 간소화한 뒤 켠 채널의 결과만 가져온다.
    if (exportChannels.some(ch => ch.volumeSimplify) && window.MabiOptimizer?.simplifyVolumesMml) {
      const simplified = window.MabiOptimizer.simplifyVolumesMml(`MML@${parts.join(",")};`, { partCount: Math.max(1, Math.min(6, parts.length)), maxDelta: 1 });
      if (Array.isArray(simplified?.parts)) parts = parts.map((part, i) => (exportChannels[i]?.volumeSimplify && typeof simplified.parts[i] === "string" ? simplified.parts[i] : part));
    }
    const mml = `MML@${parts.join(",")};`;
    const totalUsed = voices.reduce((sum, v) => sum + v.length, 0);
    const message = tr("midi.convert_result_brief", [
      fmt(exportChannels.length),
      fmt(rawNotes.length),
      fmt(totalUsed),
      fmt(skipped)
    ]);
    return { mml, parts, message, warnings, selectedInstrumentGroups: Array.from(selectedSet), partCount: exportChannels.length, roles, exportChannels, skipped, unsupportedPitchCount, mergedCount, placed, overlapMerged, quantizeDivision, silentPlacement,
      leadBeats: sourceLeadBeatsOf(midi),
      slurStats, effects, autoTargets: smartAuto ? exportChannels.map(ch => ch.autoTarget || null) : null,
      analysisWindow: smartAuto?.analysisWindow || null };
  }

  // ---- 메뉴얼 "추천 선택": 신형 노트 분류기로 악기 파트를 채널에 배분 ------------------------------------

  function recommendPolyphony(list) {
    if (!list.length) return 1;
    const events = [];
    let sum = 0;
    for (const n of list) {
      const d = Math.max(1, n.endTick - n.startTick);
      sum += d;
      events.push([n.startTick, 1], [n.startTick + d, -1]);
    }
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let depth = 0, last = 0, union = 0;
    for (const [t, d] of events) {
      if (depth > 0) union += t - last;
      depth += d;
      last = t;
    }
    return union > 0 ? Math.max(1, sum / union) : 1;
  }

  function recommendInstrumentAssignment(bytes, options = {}) {
    const midi = parseMidiFile(bytes, options);
    if (midi.smpteDivision) throw new Error(tr("midi.err_smpte"));
    const ppq = midi.ppq;
    const ticksPerGrid = ppq / GRID_PER_BEAT;
    const gridStep = quantizeGridStep(normalizeQuantizeDivision(options.quantizeDivision));
    const sourceGroups = buildInstrumentSourceGroups(midi, ticksPerGrid, gridStep);
    const choices = buildInstrumentChoices(sourceGroups);
    const choiceMap = new Map(choices.map(g => [g.id, g]));
    const sourceToChoice = new Map();
    for (const choice of choices) for (const sourceId of choice.sourceGroupIds || []) sourceToChoice.set(sourceId, choice.id);

    const rawNotes = [];
    for (const n of midi.notes) {
      if (!isMmlPitchSupported(n.midi) || !(n.endTick > n.startTick)) continue;
      const info = getInstrumentGroupInfo(n);
      const choiceId = sourceToChoice.get(info.id) || info.choiceId;
      const choice = choiceMap.get(choiceId);
      if (!choice) continue;
      rawNotes.push({
        midi: n.midi, startTick: n.startTick, endTick: n.endTick, channel: n.channel,
        midiVelocity: playbackVelocity(n), program: normalizeProgram(n.program), silent: Boolean(n.silent),
        choiceId, isBeat: Boolean(choice.isBeat || info.isBeat)
      });
    }
    const labelled = labelNotesWithArranger(rawNotes, midi, ppq);
    const pitchedAll = rawNotes.filter(n => !n.isBeat && !n.silent);
    if (!labelled && pitchedAll.length) {
      const sorted = pitchedAll.map(n => n.midi).sort((a, b) => a - b);
      const lo = sorted[Math.floor(sorted.length * 0.3)], hi = sorted[Math.floor(sorted.length * 0.7)];
      for (const n of pitchedAll) n.aiLabel = n.midi <= lo ? "bass" : n.midi >= hi ? "melody" : "harmony";
    }

    const stats = new Map();
    for (const choice of choices) {
      stats.set(choice.id, { id: choice.id, choice, notes: [], label: { melody: 0, counter: 0, bass: 0, harmony: 0 } });
    }
    for (const n of rawNotes) {
      const st = stats.get(n.choiceId);
      if (!st) continue;
      st.notes.push(n);
      if (!n.isBeat && n.aiLabel) st.label[n.aiLabel]++;
    }
    // V0 음은 추천 판단에서 뺀다. V0 음만 있는 악기는 채널에서 빠져 음이 사라지지 않게 그대로 센다.
    for (const st of stats.values()) if (st.notes.some(n => !n.silent)) st.notes = st.notes.filter(n => !n.silent);
    // options.excludeIds: 추천에서 뺄 악기(Player의 "미분류: 제외" 등). 빠진 악기는 어느 채널에도 넣지 않는다.
    const excluded = new Set((options.excludeIds || []).map(String));
    const all = Array.from(stats.values()).filter(st => st.notes.length > 0 && !excluded.has(String(st.id)));
    const isDrumGroup = st => Boolean(st.choice.isBeat || st.choice.isDrumNoteGroup || Number.isInteger(st.choice.drumMidi));
    const pitched = all.filter(st => !isDrumGroup(st));
    const drums = all.filter(isDrumGroup);
    // 심벌 채널: 금속 그룹(하이햇 · 크래시 · 라이드 · 카우벨 …) 타악기. 나머지 드럼은 북 채널로 간다.
    const cymbalGroups = drums.filter(st => (st.choice.drumKind || (Number.isInteger(st.choice.drumMidi) ? getDrumGroup(st.choice.drumMidi).key : "")) === "metal");
    const drumGroups = drums.filter(st => !cymbalGroups.includes(st));

    const total = clampInt(options.total ?? 6, 1, 12); // 병렬 악보는 A + B 채널 수
    const channels = Array.from({ length: total }, () => []);
    const cfgs = Array.from({ length: total }, (_, i) => options.channels?.[i] || {});
    const useCymbal = options.cymbal === true && cymbalGroups.length > 0;
    const useDrum = options.drum === true && drumGroups.length > 0;
    let poolEnd = total;
    let drumChannel = -1, cymbalChannel = -1;
    if (useDrum && poolEnd > 1) { drumChannel = --poolEnd; for (const st of drumGroups) channels[drumChannel].push(st.id); }
    if (useCymbal && poolEnd > 1) { cymbalChannel = --poolEnd; for (const st of cymbalGroups) channels[cymbalChannel].push(st.id); }

    let mainId = null;
    let mainCount = 0;
    if (pitched.length) {
      const main = [...pitched].sort((a, b) =>
        (b.label.melody * 3 + b.label.counter) - (a.label.melody * 3 + a.label.counter) || b.notes.length - a.notes.length)[0];
      mainId = main.id;
      mainCount = clampInt(options.mainCount ?? 3, 1, Math.max(1, poolEnd));
      for (let i = 0; i < mainCount; i++) channels[i].push(main.id);
    }

    // 나머지 주자: 채널의 노트 배치 역할과 겹침 병합 설정을 보고 악기 파트를 나눠 넣는다.
    const pool = [];
    for (let i = mainCount; i < poolEnd; i++) pool.push(i);
    const pitchedTotal = pitched.reduce((sum, st) => sum + st.notes.length, 0);
    const minNotes = Math.max(6, Math.round(pitchedTotal * 0.01));
    const others = pitched.filter(st => st.id !== mainId).sort((a, b) => b.notes.length - a.notes.length);
    const kept = others.filter(st => st.notes.length >= minNotes);
    let skipped = others.length - kept.length;
    const AFFINITY = {
      high: { melody: 1, counter: 0.8, bass: 0, harmony: 0.2 },
      low: { melody: 0, counter: 0.1, bass: 1, harmony: 0.2 },
      auto: { melody: 0.2, counter: 0.6, bass: 0.3, harmony: 0.8 }
    };
    const mergeFactor = (mode, poly) => {
      const extra = Math.max(0, poly - 1);
      if (mode === "none") return 1 / (1 + extra);
      if (mode === "half") return 1 / (1 + 0.5 * extra);
      return 1;
    };
    const score = (st, ch) => {
      const aff = AFFINITY[cfgs[ch].role] || AFFINITY.auto;
      const n = Math.max(1, st.label.melody + st.label.counter + st.label.bass + st.label.harmony);
      let v = 0;
      for (const r of ["melody", "counter", "bass", "harmony"]) v += (st.label[r] / n) * aff[r];
      const mode = cfgs[ch].overlapMergeMode ?? (cfgs[ch].overlapMerge === false ? "none" : "all");
      return v * mergeFactor(mode, recommendPolyphony(st.notes)) + 0.0001 * (total - ch);
    };
    if (pool.length && kept.length) {
      const topN = Math.min(pool.length, kept.length, 6);
      const top = kept.slice(0, topN);
      let best = null, bestScore = -Infinity;
      const used = new Set();
      const walk = (k, acc, sc) => {
        if (k === top.length) { if (sc > bestScore) { bestScore = sc; best = acc.slice(); } return; }
        for (const ch of pool) {
          if (used.has(ch)) continue;
          used.add(ch); acc.push(ch);
          walk(k + 1, acc, sc + score(top[k], ch));
          acc.pop(); used.delete(ch);
        }
      };
      walk(0, [], 0);
      const load = new Map(pool.map(ch => [ch, 0]));
      top.forEach((st, k) => { channels[best[k]].push(st.id); load.set(best[k], 1); });
      for (const st of kept.slice(topN)) {
        let pick = pool[0], pickScore = -Infinity;
        for (const ch of pool) {
          const v = score(st, ch) / (1 + 0.5 * load.get(ch));
          if (v > pickScore) { pickScore = v; pick = ch; }
        }
        channels[pick].push(st.id);
        load.set(pick, load.get(pick) + 1);
      }
    } else if (kept.length) {
      skipped += kept.length;
    }
    // 남는 채널: 악기 그룹이 채널보다 적으면 채널이 비므로(병렬 악보면 악보 B 전체가 빔), 동시에 나는 음이 그 악기를 맡은 채널 수보다
    // 많은 악기를 한 번 더 넣는다(같은 악기를 맡은 채널끼리 성부를 나눠 가진다). 그런 악기가 없으면 비워 둔다.
    {
      const holders = new Map();
      channels.forEach(list => list.forEach(id => holders.set(id, (holders.get(id) || 0) + 1)));
      // 동시음 수: 소리가 나는 시간 기준 90% 지점(잠깐 겹치는 꾸밈음 때문에 채널을 늘리지 않게).
      const polyP90 = list => {
        const ev = [];
        for (const n of list) ev.push([n.startTick, 1], [Math.max(n.startTick + 1, n.endTick), -1]);
        ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
        const time = new Map();
        let depth = 0, last = 0;
        for (const [t, d] of ev) { if (depth > 0) time.set(depth, (time.get(depth) || 0) + (t - last)); depth += d; last = t; }
        const total = [...time.values()].reduce((x, y) => x + y, 0);
        let acc = 0;
        for (const k of [...time.keys()].sort((x, y) => x - y)) { acc += time.get(k); if (acc >= total * 0.9) return k; }
        return 1;
      };
      const polyOf = new Map(pitched.map(st => [st.id, polyP90(st.notes)]));
      for (const ch of pool) {
        if (channels[ch].length) continue;
        let best = null, bestGap = 0;
        for (const st of pitched) {
          if (!polyOf.has(st.id)) continue;
          const gap = polyOf.get(st.id) - (holders.get(st.id) || 0);
          if (gap > bestGap || (gap === bestGap && gap > 0 && best && st.notes.length > best.notes.length)) { bestGap = gap; best = st; }
        }
        if (!best || bestGap <= 0) break;
        channels[ch].push(best.id);
        holders.set(best.id, (holders.get(best.id) || 0) + 1);
      }
    }
    return {
      channels, mainId, mainCount, drumChannel, cymbalChannel, skipped,
      hasCymbal: cymbalGroups.length > 0, hasDrum: drumGroups.length > 0,
      classified: labelled
    };
  }

  // ---- 메뉴얼 "자동": 신형 노트 분류기(MabiArranger classifyOnly) 연결 ---------------------------------
  const AUTO_LINE_ROLES = ["melody", "bass", "counter"];
  const AUTO_BEAT_GRID = GRID_PER_BEAT;   // 1박(칸)

  function labelNotesWithArranger(rawNotes, midi, ppq, windowOption = "auto") {
    const arranger = window.MabiArranger;
    if (!arranger?.arrangeSource) return false;
    const pitched = rawNotes.filter(n => !n.isBeat && !n.silent && Number.isFinite(n.startTick) && Number.isFinite(n.endTick) && n.endTick > n.startTick);
    if (!pitched.length) return false;
    const chOf = n => (n.channel === 9 ? 15 : clampInt(n.channel, 0, 15));
    const notes = pitched.map(n => ({ s: n.startTick, e: n.endTick, p: n.midi, v: Math.max(1, n.midiVelocity || 64), ch: chOf(n) }))
      .sort((a, b) => a.s - b.s || a.p - b.p);
    const progs = {};
    for (const n of pitched) if (!(chOf(n) in progs)) progs[chOf(n)] = normalizeProgram(n.program);
    const tempos = normalizeMidiTempos(midi.tempoEvents)
      .map(t => [Math.max(0, Math.round(t.tick || 0)), Math.max(1, Math.round(Number(t.mpqn) || 60000000 / (Number(t.bpm) || 120)))]);
    if (!tempos.length) tempos.push([0, 500000]);
    // MABI_MAX_SUSTAIN: 편곡 엔진이 채널을 나누는 동안만 3초를 넘는 음을 3초까지로 본다(끝에서 원래 길이로 되살린다).
    capTickNotesSustain(notes, tempos, ppq);
    const tsigs = (midi.timeSignatures || []).map(ts => [Math.max(0, ts.tick || 0), ts.numerator || 4, ts.denominator || 4]);
    const window_ = resolveArrangeWindow(windowOption, quantizeTickNotes(notes, ppq / GRID_PER_BEAT, 64, n => n.s, n => n.e), notes.map(n => n.s / (ppq / GRID_PER_BEAT)),
      barCellsOf(tsigs, notes.reduce((m, n) => Math.max(m, n.e), 0), ppq));
    let result;
    try {
      result = arranger.arrangeSource({ div: ppq, notes, tempos, tsigs, progs }, { total: 6, mainCount: 3, trust: 0.5, gridPerBeat: window_.gridPerBeat, ...(window_.windowMap ? { windowMap: window_.windowMap } : {}), classifyOnly: true });
    } catch (_) {
      return false;
    }
    if (!result?.labelOf) return false;
    for (const n of pitched) n.aiLabel = result.labelOf(n.startTick, n.midi) || "harmony";
    return { analysisWindow: window_ };
  }

  // 각 채널이 맡을 역할: 고음 = 주선율, 저음 = 베이스, 자동 = 자기 채널에 배정된 악기로 가장 잘 맡을 수 있는 역할.
  // 주선율·베이스·대선율은 한 채널씩, 남은 자동 채널은 화음을 맡는다.
  function resolveAutoTargets(rawNotes, exportChannels) {
    const total = { melody: 0, bass: 0, counter: 0, harmony: 0 };
    for (const n of rawNotes) if (n.aiLabel) total[n.aiLabel]++;
    const coverage = exportChannels.map(cfg => {
      const c = { melody: 0, bass: 0, counter: 0, harmony: 0 };
      for (const n of rawNotes) if (n.aiLabel && canChannelUseNote(n, cfg)) c[n.aiLabel]++;
      return c;
    });
    const frac = (i, r) => (total[r] ? coverage[i][r] / total[r] : 0);
    const claimed = new Set();
    exportChannels.forEach((cfg, i) => {
      if (cfg.role === "high") { cfg.autoTarget = "melody"; if (frac(i, "melody") >= 0.3) claimed.add("melody"); }
      else if (cfg.role === "low") { cfg.autoTarget = "bass"; if (frac(i, "bass") >= 0.3) claimed.add("bass"); }
    });
    const autoIdx = exportChannels.map((cfg, i) => (cfg.role === "auto" ? i : -1)).filter(i => i >= 0);
    const weight = { melody: 4, bass: 3, counter: 2, harmony: 1 };
    const minNotes = Math.max(8, Math.round(0.02 * rawNotes.filter(n => !n.silent).length));
    const allowed = r => r === "harmony" || (!claimed.has(r) && total[r] >= minNotes);
    // 같은 악기 범위의 자동 채널끼리는 주선율이 앞 채널, 베이스가 뒤 채널로 가도록 아주 작은 순서 가산을 둔다.
    const value = (i, r) => {
      const f = frac(i, r);
      if (r !== "harmony" && f < 0.3) return -Infinity;
      const order = r === "melody" ? -0.001 * i : r === "bass" ? 0.001 * i : r === "counter" ? -0.0005 * i : 0;
      return weight[r] * f + order;
    };
    let best = null, bestScore = -Infinity;
    const pick = (k, used, acc, score) => {
      if (k === autoIdx.length) { if (score > bestScore) { bestScore = score; best = acc.slice(); } return; }
      const i = autoIdx[k];
      for (const r of ["melody", "bass", "counter", "harmony"]) {
        if (!allowed(r) || (r !== "harmony" && used.has(r))) continue;
        const v = value(i, r);
        if (!Number.isFinite(v)) continue;
        if (r !== "harmony") used.add(r);
        acc.push(r);
        pick(k + 1, used, acc, score + v);
        acc.pop();
        if (r !== "harmony") used.delete(r);
      }
    };
    pick(0, new Set(), [], 0);
    (best || []).forEach((r, k) => { exportChannels[autoIdx[k]].autoTarget = r; });
  }

  // 에디터 '노트 모으기'용: 공용 칸 격자 노트에 신형 노트 분류기 라벨(aiLabel)을 붙이고, 채널별 역할 대상(autoTarget)을 정한다.
  // Player 메뉴얼의 "자동/고음/저음" 판단과 같은 규칙이다. 역할이 "자동"인 채널이 하나도 없으면 아무것도 하지 않는다(예전 규칙 그대로).
  // gridNotes: assignNotesToVoices에 넘길 노트(+ 선택 항목 sourceChannel, program). options.timeSignatures: [{ beat, numerator, denominator }]
  function applySmartAutoToGridNotes(gridNotes, exportChannels, options = {}) {
    if (!Array.isArray(gridNotes) || !gridNotes.length || !(exportChannels || []).some(ch => ch.role === "auto" || ch.overlapMergeMode === "auto")) return false;
    const ppq = 960;
    const ticksPerGrid = ppq / GRID_PER_BEAT;
    for (const note of gridNotes) {
      note.startTick = note.startGrid * ticksPerGrid;
      note.endTick = note.endGrid * ticksPerGrid;
      note.channel = Number.isFinite(note.sourceChannel) ? note.sourceChannel : 0;
    }
    const midi = {
      tempoEvents: [],
      timeSignatures: (options.timeSignatures || []).map(ts => ({ tick: Math.round((Number(ts.beat) || 0) * ppq), numerator: ts.numerator || 4, denominator: ts.denominator || 4 })),
    };
    if (!labelNotesWithArranger(gridNotes, midi, ppq, options.arrangeWindow)) return false;
    resolveAutoTargets(gridNotes, exportChannels);
    return true;
  }

  // 자동 채널이 이 음을 얼마나 원하는지(역할 방향 점수 자리, 0~1000; 예전 자동은 500 고정).
  function autoTargetDirectionScore(note, cfg) {
    const target = cfg?.autoTarget;
    const label = note?.aiLabel;
    if (!target || !label) return 500;
    if (label === target) return 900;
    if (target === "harmony") return AUTO_LINE_ROLES.includes(label) ? 200 : 500;
    return 100;
  }

  function normalizeExportChannels(options, partCount, instrumentGroups) {
    const active = (instrumentGroups || []).filter(group => group.noteCount > 0);
    const validIds = new Set(active.map(group => group.id));
    const rawChannels = Array.isArray(options.exportChannels) ? options.exportChannels : null;
    const roles = normalizeRoles(options.roles, partCount);
    const globalSelected = normalizeSelectedInstrumentGroups(options.selectedInstrumentGroups, instrumentGroups);

    return Array.from({ length: partCount }, (_, i) => {
      const raw = rawChannels?.[i] || null;
      const role = normalizeExportRole(raw?.role || roles[i] || "auto");
      const selected = Array.isArray(raw?.selectedInstrumentGroups)
        ? raw.selectedInstrumentGroups.map(String).filter(id => validIds.has(id))
        : globalSelected.filter(id => validIds.has(id));
      const overlapMergeMode = normalizeOverlapMergeMode(raw?.overlapMergeMode ?? raw?.overlapMerge ?? true);
      return {
        role,
        overlapMergeMode,
        overlapMerge: overlapMergeMode !== "none",
        selectedInstrumentGroups: [...new Set(selected)],
        // 채널별 후처리: 양자화(0이면 전체 공통), 볼륨 간소화, 자동 슬러 유형
        quantizeDivision: normalizeChannelQuantize(raw?.quantizeDivision),
        volumeSimplify: raw?.volumeSimplify === true,
        slurTypes: window.MabiAutoSlur ? window.MabiAutoSlur.normalizeTypes(raw?.slurTypes) : []
      };
    });
  }

  function normalizeSelectedInstrumentGroups(input, groups) {
    const active = (groups || []).filter(group => group.noteCount > 0);
    const validIds = new Set(active.map(group => group.id));
    const list = Array.isArray(input) ? input.map(String).filter(id => validIds.has(id)) : [];
    return [...new Set(list)];
  }

  function normalizeRoles(input, partCount) {
    const defaults = defaultRoles(partCount);
    return Array.from({ length: partCount }, (_, i) => {
      const raw = Array.isArray(input) ? String(input[i] || defaults[i] || "auto") : (defaults[i] || "auto");
      return normalizeExportRole(raw);
    });
  }

  function normalizeExportRole(role) {
    const raw = String(role || "auto").toLowerCase();
    return ["auto", "high", "low"].includes(raw) ? raw : "auto";
  }

  function defaultRoles(partCount) {
    const roles = Array.from({ length: partCount }, () => "auto");
    if (partCount >= 1) roles[0] = "high";
    if (partCount >= 3) roles[2] = "low";
    return roles;
  }

  function mergeDuplicateGridNotes(rawNotes) {
    const byKey = new Map();
    for (const n of rawNotes) {
      const key = `${n.instrumentGroupId}|${n.midi}|${n.startGrid}|${n.endGrid}|${n.silent ? "s" : n.raised ? "r" : ""}`;
      let item = byKey.get(key);
      if (!item) {
        item = { ...n, midiVelocities: [n.midiVelocity], sourceCount: 1, mergedIds: [n.id] };
        byKey.set(key, item);
      } else {
        item.sourceCount++;
        item.midiVelocities.push(n.midiVelocity);
        item.mergedIds.push(n.id);
      }
    }
    let nextMergedId = 1;
    const notes = Array.from(byKey.values()).map(n => {
      const mergedMidiVelocity = mergeMidiVelocity(n.midiVelocities);
      return {
        ...n,
        id: n.sourceCount > 1 ? `merged-${nextMergedId++}` : n.id,
        midiVelocity: mergedMidiVelocity,
        velocity: noteMmlVolume(n, mergedMidiVelocity),
        durGrid: Math.max(1, n.endGrid - n.startGrid)
      };
    });
    const mergedCount = rawNotes.length - notes.length;
    return { notes, mergedCount };
  }

  function mergeMidiVelocity(values) {
    const nums = values.map(v => clampInt(Math.round(v), 0, 127));
    const max = Math.max(...nums);
    if (nums.length <= 1) return max;
    // 완전 중복은 대체로 제작/변환 과정의 중복이므로 과증폭하지 않고 약간만 보정한다.
    return clampInt(Math.round(max * (1 + 0.12 * Math.min(nums.length - 1, 4))), 0, 127);
  }

  function normalizeOverlapMergeMode(value) {
    if (value === true || value === "true") return "all";
    if (value === false || value === "false") return "none";
    const mode = String(value || "all").toLowerCase();
    return ["auto", "all", "half", "none"].includes(mode) ? mode : "all";
  }

  // V0 음(silent)은 배치 판단에서 빼고, 소리 나는 음을 배치한 뒤 빈자리에 넣는다. 모두 V0이면 보통 음처럼 배치한다.
  function assignNotesToVoices(notes, exportChannelsOrCount, oldRoles = null, assignmentOptions = {}) {
    const silentNotes = notes.filter(note => note.silent);
    if (!silentNotes.length || silentNotes.length === notes.length) return assignAudibleNotes(notes, exportChannelsOrCount, oldRoles, assignmentOptions);
    const result = assignAudibleNotes(notes.filter(note => !note.silent), exportChannelsOrCount, oldRoles, assignmentOptions);
    const configs = Array.isArray(exportChannelsOrCount) ? exportChannelsOrCount : null;
    result.skipped += placeSilentNotes(result.voices, silentNotes, configs ? (note, i) => canChannelUseNote(note, configs[i]) : null, { keepStart: true });
    return result;
  }

  function assignAudibleNotes(notes, exportChannelsOrCount, oldRoles = null, assignmentOptions = {}) {
    const exportChannels = Array.isArray(exportChannelsOrCount)
      ? exportChannelsOrCount
      : Array.from({ length: clampInt(exportChannelsOrCount || 3, 1, 6) }, (_, i) => ({ role: oldRoles?.[i] || defaultRoles(exportChannelsOrCount || 3)[i] || "auto", overlapMergeMode: "none", overlapMerge: false, selectedInstrumentGroups: [] }));
    const partCount = exportChannels.length;
    const voices = Array.from({ length: partCount }, () => []);
    const voiceEnd = Array(partCount).fill(0);
    const usedNoteIds = new Set();
    let skipped = 0;
    let placed = 0;
    let overlapMerged = 0;
    const startupRoleContexts = buildStartupRoleContexts(notes, exportChannels);
    let i = 0;

    while (i < notes.length) {
      const startGrid = notes[i].startGrid;
      const group = [];
      while (i < notes.length && notes[i].startGrid === startGrid) group.push(notes[i++]);
      const remaining = group.filter(note => !usedNoteIds.has(note.id));
      const assignedChannels = new Set();

      // 1차: 정상 배치를 우선하되, 고음/저음 역할과 반대로 1옥타브를 초과해 튀는 노트는
      // 겹침 병합 허용 채널까지 포함해 더 가까운 성부가 있는지 먼저 비교한다.
      while (remaining.length) {
        const best = findBestNormalPlacement(remaining, exportChannels, voices, voiceEnd, assignedChannels, startGrid, startupRoleContexts, assignmentOptions);
        if (!best) break;
        const [chosen] = remaining.splice(best.noteIndex, 1);
        if (best.isMerge) {
          trimActiveNoteAt(voices[best.channelIndex], startGrid);
          voices[best.channelIndex].push(chosen);
          voices[best.channelIndex].sort((a, b) => a.startGrid - b.startGrid || a.endGrid - b.endGrid || a.midi - b.midi);
          voiceEnd[best.channelIndex] = Math.max(chosen.endGrid, getVoiceEnd(voices[best.channelIndex]));
          overlapMerged++;
        } else {
          // A <= 64th-note overlap is quantization jitter, not an overlap-merge event.
          // Resolve only the tiny boundary and keep the placement on the normal path,
          // so this works even when overlapMergeMode is "none".
          if (best.trimIgnorableOverlap) trimActiveNoteAt(voices[best.channelIndex], startGrid);
          voices[best.channelIndex].push(chosen);
          voices[best.channelIndex].sort((a, b) => a.startGrid - b.startGrid || a.endGrid - b.endGrid || a.midi - b.midi);
          voiceEnd[best.channelIndex] = Math.max(chosen.endGrid, getVoiceEnd(voices[best.channelIndex]));
          placed++;
        }
        assignedChannels.add(best.channelIndex);
        usedNoteIds.add(chosen.id);
      }

      // 2차: 정상 배치가 불가능한 노트만 겹침 병합으로 구제한다.
      while (remaining.length) {
        const best = findBestOverlapMergePlacement(remaining, exportChannels, voices, assignedChannels, startGrid, startupRoleContexts);
        if (!best) break;
        const [chosen] = remaining.splice(best.noteIndex, 1);
        trimActiveNoteAt(voices[best.channelIndex], startGrid);
        voices[best.channelIndex].push(chosen);
        voices[best.channelIndex].sort((a, b) => a.startGrid - b.startGrid || a.endGrid - b.endGrid || a.midi - b.midi);
        voiceEnd[best.channelIndex] = Math.max(chosen.endGrid, getVoiceEnd(voices[best.channelIndex]));
        assignedChannels.add(best.channelIndex);
        usedNoteIds.add(chosen.id);
        overlapMerged++;
      }

      skipped += remaining.length;
    }

    return { voices, skipped, placed, overlapMerged };
  }

  function findBestNormalPlacement(remaining, exportChannels, voices, voiceEnd, assignedChannels, startGrid, startupRoleContexts = null, assignmentOptions = {}) {
    let best = null;
    const pitchSpread = getMelodicPitchSpread(remaining);
    for (let noteIndex = 0; noteIndex < remaining.length; noteIndex++) {
      const note = remaining[noteIndex];
      const normalCandidates = [];
      const mergeCandidates = [];
      for (let channelIndex = 0; channelIndex < exportChannels.length; channelIndex++) {
        if (assignedChannels.has(channelIndex)) continue;
        const cfg = exportChannels[channelIndex];
        if (!canChannelUseNote(note, cfg)) continue;

        if (voiceEnd[channelIndex] <= startGrid) {
          const referenceNote = findLastNoteBefore(voices[channelIndex], startGrid);
          normalCandidates.push({
            type: "normal",
            noteIndex,
            channelIndex,
            cfg,
            referenceNote,
            pitchDistance: notePitchDistance(note, referenceNote),
            playedLength: 0,
            trimIgnorableOverlap: false
          });
        } else {
          const ignorableOverlap = assignmentOptions.ignoreSingle64thOverlap
            ? getIgnorableOverlapCandidateInfo(voices[channelIndex], startGrid, assignmentOptions.ignorableOverlapGrid)
            : null;
          if (ignorableOverlap) {
            normalCandidates.push({
              type: "normal",
              noteIndex,
              channelIndex,
              cfg,
              referenceNote: ignorableOverlap.active,
              pitchDistance: notePitchDistance(note, ignorableOverlap.active),
              playedLength: ignorableOverlap.playedLength,
              trimIgnorableOverlap: true
            });
          } else {
            const mergeInfo = getOverlapMergeCandidateInfo(cfg, voices[channelIndex], startGrid, note);
            if (mergeInfo) {
              mergeCandidates.push({
                type: "merge",
                noteIndex,
                channelIndex,
                cfg,
                referenceNote: mergeInfo.active,
                pitchDistance: notePitchDistance(note, mergeInfo.active),
                playedLength: mergeInfo.playedLength
              });
            }
          }
        }
      }

      const allCandidates = normalCandidates.concat(mergeCandidates);
      const nearestPitchDistance = nearestFinitePitchDistance(allCandidates);
      const guardedNormalDistance = nearestGuardedNormalDistance(note, normalCandidates, nearestPitchDistance, pitchSpread);
      const eligibleMergeCandidates = Number.isFinite(guardedNormalDistance)
        ? mergeCandidates.filter(candidate => Number.isFinite(candidate.pitchDistance) && candidate.pitchDistance < guardedNormalDistance)
        : [];
      const candidates = normalCandidates.concat(eligibleMergeCandidates);

      for (const candidate of candidates) {
        const isMerge = candidate.type === "merge";
        const score = channelNoteScore(note, candidate.cfg, candidate.channelIndex, {
          referenceNote: candidate.referenceNote,
          pitchDistance: candidate.pitchDistance,
          nearestPitchDistance,
          pitchSpread,
          isMerge,
          playedLength: candidate.playedLength,
          mergeAsNormalCandidate: isMerge,
          startupRoleContext: getStartupRoleContextForNote(note, startupRoleContexts)
        });
        const item = {
          noteIndex,
          channelIndex: candidate.channelIndex,
          score,
          isMerge,
          trimIgnorableOverlap: Boolean(candidate.trimIgnorableOverlap)
        };
        if (!best || compareScore(item.score, best.score) > 0) best = item;
      }
    }
    return best;
  }

  function findBestOverlapMergePlacement(remaining, exportChannels, voices, assignedChannels, startGrid, startupRoleContexts = null) {
    let best = null;
    const pitchSpread = getMelodicPitchSpread(remaining);
    for (let noteIndex = 0; noteIndex < remaining.length; noteIndex++) {
      const note = remaining[noteIndex];
      const candidates = [];
      for (let channelIndex = 0; channelIndex < exportChannels.length; channelIndex++) {
        if (assignedChannels.has(channelIndex)) continue;
        const cfg = exportChannels[channelIndex];
        if (!canChannelUseNote(note, cfg)) continue;
        const mergeInfo = getOverlapMergeCandidateInfo(cfg, voices[channelIndex], startGrid, note);
        if (!mergeInfo) continue;
        candidates.push({
          noteIndex,
          channelIndex,
          cfg,
          active: mergeInfo.active,
          playedLength: mergeInfo.playedLength,
          pitchDistance: notePitchDistance(note, mergeInfo.active)
        });
      }

      const nearestPitchDistance = nearestFinitePitchDistance(candidates);
      for (const candidate of candidates) {
        const score = channelNoteScore(note, candidate.cfg, candidate.channelIndex, {
          referenceNote: candidate.active,
          pitchDistance: candidate.pitchDistance,
          nearestPitchDistance,
          pitchSpread,
          isMerge: true,
          playedLength: candidate.playedLength,
          startupRoleContext: getStartupRoleContextForNote(note, startupRoleContexts)
        });
        const item = { noteIndex, channelIndex: candidate.channelIndex, score };
        if (!best || compareScore(item.score, best.score) > 0) best = item;
      }
    }
    return best;
  }

  function isPastOverlapMergeHalfPoint(active, startGrid) {
    if (!active) return false;
    const activeStart = Number(active.startGrid) || 0;
    const activeEnd = Number(active.endGrid) || activeStart;
    if (activeEnd <= activeStart) return false;
    const halfPoint = activeStart + (activeEnd - activeStart) * 0.5;
    return startGrid >= halfPoint;
  }


  function getIgnorableOverlapCandidateInfo(voice, startGrid, toleranceGrid = IGNORABLE_OVERLAP_GRID) {
    const active = findActiveNoteAt(voice, startGrid);
    if (!active) return null;
    const plan = getIgnorableSequentialOverlapTrim(
      active.startGrid,
      active.endGrid,
      startGrid,
      toleranceGrid,
      Math.min(toleranceGrid, IGNORABLE_OVERLAP_GRID),
    );
    if (!plan) return null;
    return { active, playedLength: plan.trimmedDuration };
  }

  function getOverlapMergeCandidateInfo(cfg, voice, startGrid, note = null) {
    const mergeMode = normalizeOverlapMergeMode(cfg?.overlapMergeMode ?? cfg?.overlapMerge);
    if (mergeMode === "none") return null;
    const active = findActiveNoteAt(voice, startGrid);
    if (!active) return null;
    if (mergeMode === "half" && !isPastOverlapMergeHalfPoint(active, startGrid)) return null;
    if (mergeMode === "auto" && !isAutoOverlapMergeAllowed(cfg, active, startGrid, note)) return null;
    const activeStart = Number(active.startGrid);
    const playedLength = Math.max(0, startGrid - (Number.isFinite(activeStart) ? activeStart : startGrid));
    return { active, playedLength };
  }

  // 겹침 병합 "자동": 채널이 맡은 선율(주선율·베이스·대선율)의 다음 음이면 울리던 음을 끊고 잇는다(단선율 흐름).
  // 그 밖의 음(화음 등)은 울리던 음이 1박 이상 울렸을 때만 끊는다(정리 엔진의 화음 성부 규칙). 분류가 없으면 "절반"과 같다.
  function isAutoOverlapMergeAllowed(cfg, active, startGrid, note) {
    const target = cfg?.autoTarget;
    const label = note?.aiLabel;
    if (!target || !label) return isPastOverlapMergeHalfPoint(active, startGrid);
    if (AUTO_LINE_ROLES.includes(target) && label === target) return true;
    return startGrid - (Number(active.startGrid) || 0) >= AUTO_BEAT_GRID;
  }

  function canChannelUseNote(note, cfg) {
    if (!cfg) return false;
    const selected = cfg.selectedInstrumentGroups;
    if (!Array.isArray(selected) || !selected.length) return false;
    return selected.includes(note.instrumentChoiceId);
  }

  function getMelodicPitchSpread(notes) {
    const melodic = (notes || []).filter(n => !isBeatCandidate(n));
    const src = melodic.length ? melodic : (notes || []);
    let minMidi = Infinity;
    let maxMidi = -Infinity;
    for (const n of src) {
      const midi = Number(n?.midi);
      if (!Number.isFinite(midi)) continue;
      minMidi = Math.min(minMidi, midi);
      maxMidi = Math.max(maxMidi, midi);
    }
    if (!Number.isFinite(minMidi) || !Number.isFinite(maxMidi)) return { minMidi: 0, maxMidi: 0 };
    return { minMidi, maxMidi };
  }

  function buildStartupRoleContexts(notes, exportChannels) {
    const contexts = new Map();
    const melodicChannels = (exportChannels || [])
      .map((cfg, channelIndex) => ({ cfg, channelIndex }));
    if (!melodicChannels.length) return contexts;

    const instrumentIds = [...new Set((notes || [])
      .filter(n => !isBeatCandidate(n) && n?.instrumentChoiceId != null)
      .map(n => String(n.instrumentChoiceId)))]
      .filter(Boolean);

    for (const instrumentId of instrumentIds) {
      const channels = melodicChannels.filter(item => {
        const selected = item.cfg?.selectedInstrumentGroups;
        return Array.isArray(selected) && selected.map(String).includes(instrumentId);
      });
      const validChannelCount = channels.length;
      if (!validChannelCount) continue;

      const source = (notes || []).filter(n => !isBeatCandidate(n) && String(n.instrumentChoiceId) === instrumentId);
      if (!source.length) continue;

      // 도입부에서 모든 채널이 비어 있을 때는 선행 노트가 없으므로 고음/저음 기준이 사라진다.
      // 그래서 첫 발생 음부터 유효 채널 수만큼의 초기 노트 묶음을 보고,
      // 그 묶음 안의 최고음/최저음을 각각 고음/저음 역할의 초기 기준으로 쓴다.
      // 같은 시작점에 여러 음이 있으면 그 시작점의 음들은 통째로 포함해 성부 순서를 보존한다.
      const initialNotes = [];
      let idx = 0;
      while (idx < source.length && initialNotes.length < validChannelCount) {
        const start = source[idx].startGrid;
        while (idx < source.length && source[idx].startGrid === start) {
          initialNotes.push(source[idx++]);
        }
      }
      if (initialNotes.length < 2) continue;

      const spread = getMelodicPitchSpread(initialNotes);
      if (!(spread.maxMidi > spread.minMidi)) continue;
      contexts.set(instrumentId, {
        noteIds: new Set(initialNotes.map(n => n.id)),
        minMidi: spread.minMidi,
        maxMidi: spread.maxMidi,
        hasHigh: channels.some(item => item.cfg?.role === "high"),
        hasLow: channels.some(item => item.cfg?.role === "low"),
        hasAuto: channels.some(item => item.cfg?.role === "auto"),
        validChannelCount
      });
    }
    return contexts;
  }

  function getStartupRoleContextForNote(note, contexts) {
    if (!note || !contexts || typeof contexts.get !== "function") return null;
    return contexts.get(String(note.instrumentChoiceId)) || null;
  }

  function startupRoleSeedScore(note, role, referenceNote, context) {
    if (!context || referenceNote || !context.noteIds?.has(note?.id)) return 0;
    const noteMidi = Number(note?.midi);
    const minMidi = Number(context.minMidi);
    const maxMidi = Number(context.maxMidi);
    if (!Number.isFinite(noteMidi) || !Number.isFinite(minMidi) || !Number.isFinite(maxMidi) || maxMidi <= minMidi) return 0;

    const isHighEdge = noteMidi >= maxMidi;
    const isLowEdge = noteMidi <= minMidi;
    const pos = Math.max(0, Math.min(1, (noteMidi - minMidi) / (maxMidi - minMidi)));

    if (role === "high") {
      if (isHighEdge) return 30;
      // 자동 채널이 없는 2파트 구성에서는, 최고음이 아닌 초기음도 높은 쪽에 가까우면 약하게 받을 수 있게 한다.
      return context.hasAuto ? 0 : Math.round(pos * 10);
    }
    if (role === "low") {
      if (isLowEdge) return 30;
      return context.hasAuto ? 0 : Math.round((1 - pos) * 10);
    }
    if (role === "auto") {
      if ((isHighEdge && context.hasHigh) || (isLowEdge && context.hasLow)) return 0;
      return 20;
    }
    return 0;
  }

  function melodicRoleDirectionScore(note, role, pitchSpread) {
    if (role !== "high" && role !== "low") return 500;

    // 같은 시작 시점에 여러 음이 있으면 그 안에서 고/저 역할을 먼저 나눈다.
    // 단일 음처럼 비교 폭이 없을 때는 전체 곡 음역으로 억지 판정하지 않고 중립으로 둔다.
    // 그래야 고음/저음 채널의 입력 조건이 사실상 동률인 상황에서 선행 노트와 더 가까운 채널이 자연스럽게 가져간다.
    const minMidi = Number(pitchSpread?.minMidi);
    const maxMidi = Number(pitchSpread?.maxMidi);
    if (!Number.isFinite(minMidi) || !Number.isFinite(maxMidi) || maxMidi <= minMidi) return 500;

    const pos = Math.max(0, Math.min(1, ((Number(note.midi) || 0) - minMidi) / (maxMidi - minMidi)));
    return role === "high" ? Math.round(pos * 1000) : Math.round((1 - pos) * 1000);
  }

  function findLastNoteBefore(voice, grid) {
    for (let i = voice.length - 1; i >= 0; i--) {
      const n = voice[i];
      if (n.startGrid <= grid && n.endGrid <= grid) return n;
    }
    return null;
  }

  function notePitchDistance(note, referenceNote) {
    const noteMidi = Number(note?.midi);
    const referenceMidi = Number(referenceNote?.midi);
    if (!Number.isFinite(noteMidi) || !Number.isFinite(referenceMidi)) return null;
    return Math.abs(noteMidi - referenceMidi);
  }

  function nearestFinitePitchDistance(candidates) {
    let nearest = Infinity;
    for (const candidate of candidates || []) {
      const distance = candidate?.pitchDistance;
      if (Number.isFinite(distance)) nearest = Math.min(nearest, distance);
    }
    return Number.isFinite(nearest) ? nearest : null;
  }


  function nearestGuardedNormalDistance(note, normalCandidates, nearestPitchDistance, pitchSpread = null) {
    let nearest = Infinity;
    for (const candidate of normalCandidates || []) {
      if (!shouldRelaxRolePriority(note, candidate.cfg?.role, candidate.referenceNote, candidate.pitchDistance, nearestPitchDistance, pitchSpread)) continue;
      if (Number.isFinite(candidate.pitchDistance)) nearest = Math.min(nearest, candidate.pitchDistance);
    }
    return Number.isFinite(nearest) ? nearest : null;
  }

  function isReverseOctaveRoleJump(note, role, referenceNote) {
    const noteMidi = Number(note?.midi);
    const referenceMidi = Number(referenceNote?.midi);
    if (!Number.isFinite(noteMidi) || !Number.isFinite(referenceMidi)) return false;
    // 예: 고음 파트의 마지막 음이 F5라면 F4까지는 역할 우선 유지, E4 이하는 가까운 다른 채널을 먼저 찾는다.
    if (role === "high") return noteMidi < referenceMidi - 12;
    // 예: 저음 파트의 마지막 음이 E2라면 E3까지는 역할 우선 유지, F3 이상은 가까운 다른 채널을 먼저 찾는다.
    if (role === "low") return noteMidi > referenceMidi + 12;
    return false;
  }

  function isRoleEdgeNoteInPitchSpread(note, role, pitchSpread) {
    if (role !== "high" && role !== "low") return false;
    const noteMidi = Number(note?.midi);
    const minMidi = Number(pitchSpread?.minMidi);
    const maxMidi = Number(pitchSpread?.maxMidi);
    if (!Number.isFinite(noteMidi) || !Number.isFinite(minMidi) || !Number.isFinite(maxMidi) || maxMidi <= minMidi) return false;
    // 같은 시작 시점에 여러 음이 있으면 고음 파트는 그 묶음의 가장 높은 음,
    // 저음 파트는 가장 낮은 음을 먼저 가져가야 성부 순서가 뒤집히지 않는다.
    // 이 경우에는 직전 음과 1옥타브를 초과해 떨어져도 역할 우선권을 유지한다.
    if (role === "high") return noteMidi >= maxMidi;
    if (role === "low") return noteMidi <= minMidi;
    return false;
  }

  function shouldRelaxRolePriority(note, role, referenceNote, pitchDistance, nearestPitchDistance, pitchSpread = null) {
    if (isRoleEdgeNoteInPitchSpread(note, role, pitchSpread)) return false;
    if (!isReverseOctaveRoleJump(note, role, referenceNote)) return false;
    const distance = pitchDistance;
    const nearest = nearestPitchDistance;
    return Number.isFinite(distance) && Number.isFinite(nearest) && distance > nearest;
  }

  function channelNoteScore(note, cfg, channelIndex, options = {}) {
    const role = cfg?.role || "auto";
    const referenceNote = options.referenceNote || null;
    const playedLength = Math.max(0, Number(options.playedLength) || 0);
    const durGrid = note.durGrid || Math.max(1, note.endGrid - note.startGrid);

    // C4 같은 고정 옥타브 기준은 쓰지 않는다.
    // 고음/저음 역할은 성부 연속성보다 먼저 본다.
    // 같은 시작 시점에 여러 음이 있으면 그 안에서
    // 고음 채널은 더 높은 음, 저음 채널은 더 낮은 음을 우선한다.
    // 단일 음처럼 고/저 입력 조건이 동률이면 역할 방향 점수는 중립으로 두고 선행 노트 근접성을 우선한다.
    // 다만 단일 음이나 역할 끝점이 아닌 음이 역할 방향과 반대로 1옥타브를 초과해 튀는 경우에는,
    // 정상 배치 후보와 겹침 병합 허용 후보를 함께 보고 더 가까운 채널이 있으면 역할 우선권을 내려준다.
    // 같은 시작 시점의 최고음/최저음은 성부 순서 보존을 위해 이 완화에서 제외한다.
    // 예: 고음 F5 뒤의 F4까지는 고음 우선 유지, E4 이하는 더 가까운 후보를 먼저 본다.
    const optionPitchDistance = options.pitchDistance;
    const pitchDistance = Number.isFinite(optionPitchDistance)
      ? optionPitchDistance
      : notePitchDistance(note, referenceNote);
    const proximity = pitchDistance === null ? 0 : Math.max(0, 128 - Math.min(128, pitchDistance));
    const roleDirection = role === "auto" && cfg?.autoTarget
      ? autoTargetDirectionScore(note, cfg)
      : melodicRoleDirectionScore(note, role, options.pitchSpread);
    // 도입부 가산점(아직 비어 있는 채널 우대): 분류기가 역할(autoTarget)을 정해 준 자동 채널은 역할 점수가 같을 때만 쓴다.
    // 역할보다 먼저 비교하면 첫 음이 역할과 상관없이 비어 있는 채널로 떨어진다.
    const startupSeed = startupRoleSeedScore(note, role, referenceNote, options.startupRoleContext);
    const seedAfterRole = role === "auto" && Boolean(cfg?.autoTarget);
    const startupRoleFit = seedAfterRole ? 0 : startupSeed;
    const startupTieBreak = seedAfterRole ? startupSeed : 0;
    const relaxRolePriority = shouldRelaxRolePriority(note, role, referenceNote, pitchDistance, options.nearestPitchDistance, options.pitchSpread);
    // 고음/저음 역할은 자동보다 기본 우선권을 가진다.
    // 단, 역할 방향과 반대로 1옥타브를 초과해 튀고 더 가까운 후보가 있으면 우선권을 내려준다.
    // 이렇게 해야 중간 음역에서 자동 500점이 가까운 고음/저음 성부를 빼앗지 않는다.
    const roleTier = relaxRolePriority ? 0 : ((role === "high" || role === "low") ? 2 : 1);
    const effectiveRoleDirection = relaxRolePriority ? -1000 : roleDirection;
    const mergePlayed = options.isMerge ? playedLength : 0;

    if (options.isMerge && options.mergeAsNormalCandidate) {
      return [
        startupRoleFit,
        roleTier,
        effectiveRoleDirection,
        startupTieBreak,
        proximity,
        mergePlayed,
        note.velocity || 0,
        durGrid,
        -channelIndex
      ];
    }

    return options.isMerge ? [
      startupRoleFit,
      roleTier,
      effectiveRoleDirection,
      startupTieBreak,
      mergePlayed,
      proximity,
      note.velocity || 0,
      durGrid,
      -channelIndex
    ] : [
      startupRoleFit,
      roleTier,
      effectiveRoleDirection,
      startupTieBreak,
      proximity,
      note.velocity || 0,
      durGrid,
      -channelIndex
    ];
  }

  function findActiveNoteAt(voice, grid) {
    for (let i = voice.length - 1; i >= 0; i--) {
      const n = voice[i];
      if (n.startGrid < grid && n.endGrid > grid) return n;
      if (n.endGrid <= grid) break;
    }
    return null;
  }

  function trimActiveNoteAt(voice, grid) {
    const n = findActiveNoteAt(voice, grid);
    if (!n) return false;
    n.endGrid = Math.max(n.startGrid, grid);
    n.durGrid = Math.max(0, n.endGrid - n.startGrid);
    if (n.durGrid <= 0) {
      const idx = voice.indexOf(n);
      if (idx >= 0) voice.splice(idx, 1);
    }
    return true;
  }

  function getVoiceEnd(voice) {
    return voice.reduce((max, n) => Math.max(max, n.endGrid || 0), 0);
  }

  function isBeatCandidate(n) {
    return Boolean(n?.isBeat || n?.isPercussion || n?.channel === 9);
  }

  function compareScore(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const av = a[i] ?? 0;
      const bv = b[i] ?? 0;
      if (av !== bv) return av - bv;
    }
    return 0;
  }

  // sustainTempos: 슬러 길이(3초) 판단용 템포. 템포 명령은 첫 채널에만 쓰지만 판단은 모든 채널이 같은 템포로 한다.
  function voiceToMml64(notes, tempoEvents = [], finalGrid = 0, sustainTempos = tempoEvents) {
    let out = "";
    let pos = 0;
    let octave = 4;
    let volume = 8;
    const playableNotes = Array.from(notes || []).filter(note => isMmlPitchSupported(note?.midi));
    const tempos = (tempoEvents && tempoEvents.length ? normalizeGridTempos(tempoEvents) : []).filter(t => t.grid <= Math.max(finalGrid, ...playableNotes.map(n => n.endGrid), 0));
    let tempoIndex = 0;
    // 길이 쓰기(공용 MabiTime): 쓸 수 없는 칸 수(1 · 2 · 5칸)가 나오면 가장 가까운 길이로 쓰고 차이를 다음 길이로 넘긴다.
    const writer = MabiTime.createLengthWriter();
    const durationToMmlTokens = (prefix, grids, tie) => {
      const { tokens } = writer.take(grids, { note: tie });
      return tokens.map(token => prefix + token).join(tie ? "&" : "");
    };

    const peekTempoGrid = () => tempoIndex < tempos.length ? tempos[tempoIndex].grid : Infinity;
    const emitTemposAtCurrentPos = () => {
      while (tempoIndex < tempos.length && tempos[tempoIndex].grid === pos) {
        out += `T${tempos[tempoIndex].bpm}`;
        tempoIndex++;
      }
    };
    const nextTempoInside = (end) => {
      const grid = peekTempoGrid();
      return grid > pos && grid < end ? grid : end;
    };
    const emitRestTo = (target) => {
      while (pos < target) {
        emitTemposAtCurrentPos();
        const segEnd = nextTempoInside(target);
        if (segEnd > pos) {
          out += durationToMmlTokens("r", segEnd - pos, false);
          pos = segEnd;
        }
      }
      emitTemposAtCurrentPos();
    };
    const emitNoteTo = (note, name) => {
      while (pos < note.endGrid) {
        emitTemposAtCurrentPos();
        const segEnd = nextTempoInside(note.endGrid);
        if (segEnd > pos) {
          out += durationToMmlTokens(name, segEnd - pos, true);
          pos = segEnd;
        }
        if (pos < note.endGrid) out += "&";
      }
      emitTemposAtCurrentPos();
    };

    let previousNote = null;
    let chainStartMidi = null;
    let chainStartGrid = 0;
    let afterSlurChain = false;
    for (const n of playableNotes) {
      // SLUR_WINDOW_RULE · SLUR_SAME_OCTAVE(utils.js 참고): 첫 음 기준 창 안이면서 같은 옥타브일 때만 잇는다.
      // 이어진 음에는 V·O를 쓰지 않는다(게임이 이어진 동안은 무시). T는 이어진 동안에도 먹으므로 & 뒤에 둔다.
      const adjacentSlur = Boolean(n.slur) && previousNote && previousNote.midi !== n.midi && n.startGrid === pos && previousNote.endGrid === pos
        && chainStartMidi != null && window.MabiUtils.canSlurMidi(chainStartMidi, n.midi)
        // MABI_MAX_SUSTAIN: 슬러로 이어 온 길이가 3초에 닿았거나, 이 음이 3초 안에서 절반도 못 울리면 잇지 않고 새로 울린다.
        && !slurSustainBlocked(chainStartGrid, pos, n.startGrid, n.endGrid, sustainTempos);
      if (n.startGrid <= pos && n.endGrid <= pos) continue;
      if (n.startGrid > pos) emitRestTo(n.startGrid);
      else {
        if (adjacentSlur) out += "&";
        emitTemposAtCurrentPos();
      }
      if (n.endGrid <= pos) continue;
      previousNote = n;
      const slurNow = adjacentSlur && n.startGrid <= pos;
      if (slurNow && window.MabiUtils.isMabinogiMmlRule()) {
        afterSlurChain = true;
      } else if (slurNow) {
        // 스탠다드 규칙: 이어진 음도 & 뒤에 제 V·O를 그대로 쓴다.
        if (n.velocity !== volume) { out += `V${n.velocity}`; volume = n.velocity; }
        const slurOct = Math.floor(n.midi / 12) - 1;
        if (slurOct !== octave) { out += `O${slurOct}`; octave = slurOct; }
      } else {
        chainStartMidi = n.midi;
        chainStartGrid = Math.max(pos, n.startGrid);
        const noteOct = Math.floor(n.midi / 12) - 1;
        // 슬러가 끝난 뒤 새로 시작하는 음에는 O를 반드시 다시 쓴다. V는 바뀔 때만 쓴다.
        if (afterSlurChain) { octave = null; afterSlurChain = false; }
        if (n.velocity !== volume) { out += `V${n.velocity}`; volume = n.velocity; }
        if (noteOct !== octave) { out += `O${noteOct}`; octave = noteOct; }
      }
      const name = NOTE_NAMES[((n.midi % 12) + 12) % 12];
      emitNoteTo(n, name);
    }

    if (finalGrid > pos && tempoIndex < tempos.length) emitRestTo(finalGrid);
    emitTemposAtCurrentPos();
    return out;
  }

  // 노트 분배기의 분포를 들여다볼 창: "auto"(가변: 구간마다 곡의 음 간격 · 흔들림을 보고 고름) 또는 16 · 32 · 64(분음표, 곡 전체 고정).
  //   spans: 양자화한 노트({ start }, 칸), rawStarts: 원래 시작(칸), barCells: 한 마디 칸 수.
  //   결과 { mode, gridPerBeat, windowMap? } — windowMap은 정리 엔진의 opt.windowMap([[시작 칸, 4분음표당 창 수]]).
  function normalizeArrangeWindow(value) {
    const n = Number(value);
    return n === 16 || n === 32 || n === 64 ? n : "auto";
  }
  function resolveArrangeWindow(option, spans, rawStarts, barCells = MabiTime.CELLS_PER_WHOLE) {
    const fixed = normalizeArrangeWindow(option);
    if (fixed !== "auto") return { mode: "fixed", division: fixed, gridPerBeat: fixed / 4 };
    const items = (spans || []).map((span, i) => ({ start: span.start, offset: (Number(rawStarts?.[i]) || 0) - span.start }));
    const map = MabiTime.chooseAnalysisWindowMap(items, { barCells });
    return { mode: "variable", gridPerBeat: map.finest, windowMap: map.sections, sections: map.sections.map(([cell, perBeat]) => ({ beat: cell / GRID_PER_BEAT, division: perBeat * 4 })) };
  }
  // 한 마디 칸 수: 박자표 가운데 가장 오래 쓰인 것(없으면 4/4).
  function barCellsOf(tsigs, endTick, ppq) {
    const list = (tsigs || []).filter(ts => Array.isArray(ts) ? ts[1] > 0 : ts?.numerator > 0)
      .map(ts => Array.isArray(ts) ? { tick: ts[0], n: ts[1], d: ts[2] } : { tick: ts.tick || 0, n: ts.numerator, d: ts.denominator || 4 })
      .sort((a, b) => a.tick - b.tick);
    if (!list.length) return MabiTime.CELLS_PER_WHOLE;
    const span = new Map();
    list.forEach((ts, i) => {
      const key = `${ts.n}/${ts.d}`;
      const until = i + 1 < list.length ? list[i + 1].tick : Math.max(ts.tick + 1, endTick || 0);
      span.set(key, (span.get(key) || 0) + Math.max(0, until - ts.tick));
    });
    const [n, d] = [...span].sort((a, b) => b[1] - a[1])[0][0].split("/").map(Number);
    return Math.max(GRID_PER_BEAT, Math.round(MabiTime.CELLS_PER_WHOLE * n / d));
  }

  function normalizeGridTempos(events) {
    const sorted = [...(events || [])]
      .map(t => ({ grid: Math.max(0, Math.round(Number(t.grid) || 0)), bpm: clampInt(t.bpm, 32, 255) }))
      .sort((a, b) => a.grid - b.grid);
    const out = [];
    for (const ev of sorted) {
      const last = out[out.length - 1];
      if (last && last.grid === ev.grid) last.bpm = ev.bpm;
      else out.push(ev);
    }
    if (!out.length || out[0].grid !== 0) out.unshift({ grid: 0, bpm: 120 });
    return out.filter((ev, i, arr) => i === 0 || ev.bpm !== arr[i - 1].bpm || ev.grid === 0);
  }

  function programName(program) {
    const p = clampInt(program, 0, 127);
    return `${p + 1}. ${GM_PROGRAM_NAMES[p] || "Unknown"}`;
  }

  // 페달(서스테인 · 홀드 · 소스테누토 · 소프트)은 곡에 원래 들어 있는 소리이므로 늘 반영한다.
  // options.performance: 벤드 표현(피치벤드 · 포르타멘토 · 모노 모드를 슬러로). false면 끈다. 없으면 켠다.
  function performanceOptions(options = {}) {
    const value = options?.performance;
    const src = value && typeof value === "object" ? value : {};
    return { pedal: true, bend: value !== false && src.bend !== false };
  }

  function parseMidiFile(bytes, options = {}) {
    const parser = window.MabiMidiParser;
    if (!parser?.parse) throw new Error("공용 MIDI 파서를 불러오지 못했습니다.");
    const midi = parser.parse(bytes, {
      type2Policy: "first-track",
      translate: tr,
    });
    // 음소거 · 드럼 파트 · 조율 · 페달은 늘 반영하고, 벤드는 벤드 표현 옵션을 따른다.
    if (parser.applyPerformance) midi.notes = parser.applyPerformance(midi, performanceOptions(options));
    return midi;
  }

  // 페달로 늘어난 끝(pedalEndTick)을 격자로: 마비노기 한 음 최대 길이(3초) 안에서만 살린다.
  function pedalEndGridOf(note, startGrid, endGrid, ticksPerGrid, gridStep, tempoGridEvents) {
    if (!(note.pedalEndTick > note.endTick)) return 0;
    const cap = sustainCapGrid(startGrid, normalizeGridTempos(tempoGridEvents || []));
    const end = Math.min(quantizeGridValue(note.pedalEndTick / ticksPerGrid, gridStep, 0), Math.floor(cap / gridStep) * gridStep);
    return end > endGrid ? end : 0;
  }

  function normalizeMidiTempos(events) {
    const parser = window.MabiMidiParser;
    const normalized = parser?.normalizeTempoEvents
      ? parser.normalizeTempoEvents(events)
      : [...(events || [])].sort((left, right) => left.tick - right.tick);
    return normalized.map(event => ({
      tick: Math.max(0, Math.round(Number(event.tick) || 0)),
      bpm: clampInt(Math.round(Number(event.bpm) || 120), 32, 255),
    }));
  }

  // MML 채널 정리 엔진(plugins/common/mml-arranger.js, window.MabiArranger)으로 채널을 나눈 뒤 MML로 만든다.
  // 기존 고음/자동/저음 배치(midiToMml)를 대신하는 경로. 타악기(드럼 채널·타악기 음색)는 넣지 않는다.
  // options: { channelCount(1~6), mainCount(1~3), quantizeDivision(64|32), trust(0~1) }
  //   확장(여러 악보를 함께 연주): players(주자 구성, 엔진 일반형), scoreSize(악보 하나의 채널 수, 각 악보 첫 채널에 템포 · 끝 길이를 넣는다),
  //   alignStart(모든 채널 중 가장 먼저 나는 음을 0으로 당긴다. 악보마다 앞 무음을 따로 걷으면 서로 어긋나므로).
  //   scores(Player 확장 채널): [악보 A 설정, 악보 B 설정] — 각각 { channelCount, mainCount, mainInst, mainMode, rows, rowModes, cymbalDensity, drumDensity }.
  //     악보마다 주자 구성을 만들어 한 번에 정리한다(앞 악보 주자가 주선율 · 핵심 화음을 먼저 받는다).
  //     결과는 악보마다 6칸으로 채운 12채널(A 0~5, B 6~11)이고, 0 · 6번 채널이 각 악보의 템포를 갖는다.
  // scoreIndex: 몇 번째 악보인가. 악보마다 첫 주자를 그 악보의 메인(scoreMain)으로 표시하고, 선율 주자의 악보 안 순서(scoreRank)를 붙인다.
  function buildScorePlayers(score, seenDrums, scoreIndex = 0) {
    const total = clampInt(score?.channelCount ?? 3, 1, 6);
    const mainCount = clampInt(score?.mainCount ?? 3, 1, Math.min(3, total));
    const MODES = ["part", "blend", "context"];
    const rowList = Array.isArray(score?.rows) ? score.rows.slice(0, total - mainCount).map(id => String(id || "auto")) : [];
    while (rowList.length < total - mainCount) rowList.push("auto");
    const modeOf = value => MODES.includes(value) ? value : "context";
    const players = [{ channels: 0, inst: String(score?.mainInst || "auto"), mode: modeOf(score?.mainMode), score: scoreIndex, scoreRank: 0, scoreMain: true }];
    let melodic = mainCount;
    let rank = 0;
    rowList.forEach((id, index) => {
      if ((id === "cymbal" || id === "bigdrum") && !seenDrums.has(id)) {
        seenDrums.add(id);
        players.push({ drum: id === "cymbal" ? "cymbal" : "drum", density: String((id === "cymbal" ? score?.cymbalDensity : score?.drumDensity) || "max") });
      } else {
        melodic += 1;
        players.push({ channels: 1, inst: id === "cymbal" || id === "bigdrum" ? "auto" : id, mode: modeOf(score?.rowModes?.[index]), score: scoreIndex, scoreRank: ++rank });
      }
    });
    // 메인 주자 채널 수는 그대로, 나머지 1채널 주자는 행 수만큼. 드럼 행은 드럼 주자 1채널이 된다.
    players[0].channels = mainCount;
    return { players, total, melodic };
  }

  // 원곡에서 가장 먼저 나는 음의 박 위치(채널 배정 · 악기 선택과 관계없이 파일의 모든 음 기준).
  // 맨앞 무음을 걷을 때 이 위치까지만 걷어, 배정하지 않은 악기가 먼저 시작해도 곡의 시작점을 원곡에 맞춘다.
  function sourceLeadBeatsOf(midi) {
    const ppq = Number(midi?.ppq) || 0;
    let first = Infinity;
    for (const n of midi?.notes || []) if (n.endTick > n.startTick && n.startTick < first) first = n.startTick;
    return ppq > 0 && Number.isFinite(first) ? Math.max(0, first / ppq) : null;
  }

  function arrangeMidiToMml(bytes, fileName = "MIDI", options = {}) {
    return withSilentRaise(convertArrangedMidi, bytes, fileName, options);
  }

  function convertArrangedMidi(bytes, _fileName, options, silentActive) {
    const arranger = window.MabiArranger;
    if (!arranger?.arrangeSource) throw new Error("MML arranger is unavailable");
    const midi = parseMidiFile(bytes, options);
    applySilentRaise(midi.notes, silentActive);
    if (midi.smpteDivision) throw new Error(tr("midi.err_smpte"));
    const ppq = midi.ppq;
    const quantizeDivision = normalizeQuantizeDivision(options.quantizeDivision);
    const gridStep = quantizeGridStep(quantizeDivision);
    const warnings = [...midi.warnings];

    // 정리에 넣을 악기 그룹(악기 선택 목록의 id). 없으면 전부 넣는다.
    let allowChoice = null;
    if (Array.isArray(options.selectedInstrumentGroups)) {
      const sourceGroups = buildInstrumentSourceGroups(midi, ppq / GRID_PER_BEAT, gridStep);
      const choices = buildInstrumentChoices(sourceGroups);
      const sourceToChoice = new Map();
      for (const choice of choices) for (const sourceId of choice.sourceGroupIds || []) sourceToChoice.set(sourceId, choice.id);
      const selected = new Set(options.selectedInstrumentGroups.map(String));
      allowChoice = info => selected.has(String(sourceToChoice.get(info.id) || info.choiceId));
    }
    // 확장 채널: 악보별 설정을 엔진 일반형 주자 구성으로 바꾼다.
    let scoreList = Array.isArray(options.scores) && options.scores.length ? options.scores.slice(0, 2) : null;
    // 효과(에코 · 코러스): 채널을 따로 남기지 않고, 정리가 끝난 뒤 멜로디와 같은 악기 채널의 빈 구간에 채운다.
    const effectKinds = normalizeEffects(options.effects);
    let scoreLayout = null;
    if (scoreList) {
      const seenDrums = new Set();
      const built = scoreList.map((score, index) => buildScorePlayers(score, seenDrums, index));
      options = Object.assign({}, options, { players: built.flatMap(item => item.players), scoreSize: 6 });
      scoreLayout = built.map(item => item.total);
      options.rows = scoreList.flatMap(score => Array.isArray(score?.rows) ? score.rows : []);
    }
    const rowLimit = scoreList ? options.rows.length : Math.max(0, clampInt(options.channelCount ?? 3, 1, 6) - clampInt(options.mainCount ?? 3, 1, Math.min(3, clampInt(options.channelCount ?? 3, 1, 6))));
    const rows = Array.isArray(options.rows) ? options.rows.slice(0, rowLimit).map(id => String(id || "auto")) : null;
    // 주자별 기준(선택): mainMode, rowModes[] = "part"(악기) | "blend"(균형) | "context"(문맥). 없으면 trust 하나로 곡 전체를 정리(예전 동작).
    const ARRANGE_MODES = ["part", "blend", "context"];
    const perPlayer = ARRANGE_MODES.includes(options.mainMode) || (Array.isArray(options.rowModes) && options.rowModes.some(m => ARRANGE_MODES.includes(m)));
    const rowModes = perPlayer ? Array.from({ length: rowLimit }, (_, i) => ARRANGE_MODES.includes(options.rowModes?.[i]) ? options.rowModes[i] : "context") : null;
    const cymbalOn = Boolean(rows && rows.includes("cymbal"));
    const drumOn = Boolean(rows && rows.includes("bigdrum"));
    const useDrums = cymbalOn || drumOn;

    const notes = [];
    const progs = {};
    // 슬러로 이을 자리(벤드 조각 · 레가토 · 포르타멘토): 엔진은 노트의 다른 정보를 넘기지 않으므로 [양자화한 시작 칸 | 음이름]으로 기억했다가 되찾는다.
    const linkKeys = new Set();
    const linkKey = (grid, pitch) => `${grid}|${((pitch % 12) + 12) % 12}`;
    // 효과 깊이(리버브 · 코러스)도 같은 열쇠로 기억한다.
    const fxDepth = { reverb: new Map(), chorus: new Map() };
    const ordered = [...midi.notes].sort((a, b) => a.startTick - b.startTick);
    // V0 음은 엔진에 넘기지 않고 따로 모아 두었다가 빈자리에 넣는다.
    let silentNotes = [];
    const pitchKey = (tick, pitch) => `${tick}|${((pitch % 12) + 12) % 12}`;
    const audibleKeys = new Set(silentActive ? midi.notes.filter(n => !n.silent && !n.raised).map(n => pitchKey(n.startTick, n.midi)) : []);
    for (const n of ordered) {
      if (!(n.endTick > n.startTick)) continue;
      const info = getInstrumentGroupInfo(n);
      if (allowChoice && !allowChoice(info)) continue;
      const ch = clampInt(n.channel, 0, 15);
      // 드럼(10번 채널)과 북 · 심벌즈로 소리 내는 타악기(팀파니 등)는 나머지 주자 악기로 드럼 심벌/드럼 북을 고른 경우에만 엔진에 넘긴다.
      // 10번 채널이 아닌 타악기는 드럼 채널의 대표 번호(북 = 낮은 탐, 심벌즈 = 크래시)로 옮겨 드럼 줄에서 함께 다룬다.
      if (ch !== 9 && !info.isBeat && AUTO_SKIP_PROGRAMS.has(normalizeProgram(n.program))) continue;
      if (info.isBeat && !useDrums) continue;
      const asDrum = info.isBeat && ch !== 9;
      if (!(ch in progs) && ch !== 9 && !asDrum) progs[ch] = normalizeProgram(n.program);
      // len: 겹침 정리 전의 원본 길이(드럼을 파일 그대로 옮길 때 쓴다).
      // 소리 나는 음과 같은 자리 · 같은 음이름이면 어차피 하나로 합쳐지므로 V0 쪽은 빈자리로 돌린다.
      const covered = n.raised && audibleKeys.has(pitchKey(n.startTick, n.midi));
      const target = n.silent || covered ? silentNotes : notes;
      target.push({ s: n.startTick, e: n.endTick, p: asDrum ? beatDrumKey(n) : clampInt(n.midi, 0, 127), v: Math.max(1, playbackVelocity(n)), ch: asDrum ? 9 : ch, len: n.endTick - n.startTick,
        ...(n.silentKey != null ? { silentKey: n.silentKey, raised: Boolean(n.raised) } : {}),
        trackIndex: n.trackIndex, sourceChannel: ch,
        ...(ch !== 9 && !asDrum ? { prog: normalizeProgram(n.program) } : {}),
        link: ch !== 9 && Boolean(n.bendLink || (n.legato && window.MobibardImportSlur !== false)),
        ...(ch !== 9 && n.reverb > 0 ? { reverb: n.reverb } : {}),
        ...(ch !== 9 && n.chorus > 0 ? { chorus: n.chorus } : {}),
        ...(n.pedalEndTick > n.endTick && ch !== 9 ? { pe: n.pedalEndTick } : {}) });
    }
    // 고른 악기가 모두 V0이면 보통 음처럼 정리하고 볼륨만 V0으로 쓴다.
    const allSilent = !notes.length && silentNotes.length > 0;
    if (allSilent) { notes.push(...silentNotes); silentNotes = []; }
    if (!notes.length) throw new Error(tr("midi.err_selected_no_notes"));
    notes.sort((a, b) => a.s - b.s || a.p - b.p);
    // 겹침 무시(공용 규칙 MabiNoteTiming): 64분음표 이하로 겹치면 앞 노트를 잘라 둘 다 살린다. editor와 같은 규칙.
    const trimmedNotes = window.MabiNoteTiming.trimOverlaps(notes, { tolerance: ppq / 16, getStart: n => n.s, getEnd: n => n.e, setEnd: (n, e) => { n.e = e; } });
    notes.length = 0; notes.push(...trimmedNotes);
    const tempos = normalizeMidiTempos(midi.tempoEvents)
      .map(t => [Math.max(0, Math.round(t.tick || 0)), Math.max(1, Math.round(Number(t.mpqn) || 60000000 / (Number(t.bpm) || 120)))]);
    if (!tempos.length) tempos.push([0, 500000]);
    // MABI_MAX_SUSTAIN: 편곡 엔진이 채널을 나누는 동안만 3초를 넘는 음을 3초까지로 본다(끝에서 원래 길이로 되살린다).
    capTickNotesSustain(notes, tempos, ppq);
    const tsigs = (midi.timeSignatures || []).map(ts => [Math.max(0, ts.tick || 0), ts.numerator || 4, ts.denominator || 4]);
    // 노트 위치: 셋잇단을 알아보는 양자화로 정확한 칸(cs · ce · cfe)을 정한다. 엔진은 이 위치를 결과까지 그대로 돌려준다.
    // 분포를 들여다볼 창(엔진의 판단 격자)은 노트 위치와 따로, 자동(곡에서 고름) 또는 고정 값으로 정한다.
    const cellTicks = ppq / GRID_PER_BEAT;
    const groupNote = n => ({ startTick: n.s, endTick: n.e, trackIndex: n.trackIndex, channel: n.sourceChannel ?? n.ch });
    const noteViews = notes.map(groupNote);
    const gridOffset = estimateGridOffsetTicks(notes.map(n => n.s), cellTicks, quantizeDivision);
    const exactSpans = quantizeTickNotes(noteViews, cellTicks, quantizeDivision, undefined, undefined, gridOffset);
    const fullSpans = quantizeTickNotes(notes.map((n, i) => ({ ...noteViews[i], endTick: n.fe != null ? n.fe : n.e })), cellTicks, quantizeDivision, undefined, undefined, gridOffset);
    notes.forEach((n, i) => {
      n.cs = exactSpans[i].start;
      n.ce = exactSpans[i].end;
      if (n.fe != null) n.cfe = Math.max(n.ce, fullSpans[i].end);
      if (n.link) linkKeys.add(linkKey(n.cs, n.p));
      if (n.reverb > 0 || n.chorus > 0) {
        const key = linkKey(n.cs, n.p);
        for (const f of ["reverb", "chorus"]) if (n[f] > 0) fxDepth[f].set(key, Math.max(fxDepth[f].get(key) || 0, n[f]));
      }
    });
    const pitchedIdx = notes.map((n, i) => (n.ch !== 9 ? i : -1)).filter(i => i >= 0);
    const analysisWindow = resolveArrangeWindow(options.arrangeWindow, pitchedIdx.map(i => exactSpans[i]), pitchedIdx.map(i => Math.max(0, notes[i].s - gridOffset) / cellTicks),
      barCellsOf(tsigs, notes.reduce((m, n) => Math.max(m, n.e), 0), ppq));

    const customPlayers = Array.isArray(options.players) && options.players.length
      ? options.players.map(p => Object.assign({}, p))
      : null;
    const channelCount = customPlayers
      ? clampInt(customPlayers.reduce((sum, p) => sum + (p.drum ? 1 : Math.max(0, Math.round(Number(p.channels) || 0))), 0), 1, 12)
      : clampInt(options.channelCount ?? 3, 1, 6);
    const mainCount = clampInt(options.mainCount ?? Math.min(3, channelCount), 1, Math.min(3, channelCount));
    const scoreSize = clampInt(options.scoreSize ?? channelCount, 1, 12);
    const result = arranger.arrangeSource({ div: ppq, notes, tempos, tsigs, progs }, {
      ...(customPlayers ? { players: customPlayers } : {}),
      total: channelCount,
      mainCount,
      mainInst: String(options.mainInst || "auto"),
      trust: Number.isFinite(Number(options.trust)) ? Number(options.trust) : 0.5,
      rows: rows ? rows.slice(0, Math.max(0, channelCount - mainCount)) : Array.from({ length: Math.max(0, channelCount - mainCount) }, () => "auto"),
      ...(perPlayer ? { mainMode: ARRANGE_MODES.includes(options.mainMode) ? options.mainMode : "context", rowModes: rowModes.slice(0, Math.max(0, channelCount - mainCount)) } : {}),
      cymbal: { on: cymbalOn, density: String(options.cymbalDensity || "max") },
      drum: { on: drumOn, density: String(options.drumDensity || "max") },
      gridPerBeat: analysisWindow.gridPerBeat,
      ...(analysisWindow.windowMap ? { windowMap: analysisWindow.windowMap } : {}),
    });

    // 엔진 틱 → 공용 칸. 엔진이 시간 단위를 늘렸으면(result.div) 그 기준으로 나눈다. 정확한 위치(xs · xe)가 있으면 그것을 쓴다.
    const ticksPerGrid = result.div / GRID_PER_BEAT;
    const fold = p => { let v = p; while (v < MML_MIN_MIDI) v += 12; while (v > MML_MAX_MIDI) v -= 12; return v; };
    // 드럼 채널도 MML 채널 하나로 그대로 둔다(엔진이 정한 순서 = MML 채널 순서).
    const voiceChannels = result.channels;
    const voiceInstIds = voiceChannels.map(c => c.instId || (c.drum === 'cymbal' ? 'cymbal' : c.drum ? 'bigdrum' : 'piano'));
    while (voiceInstIds.length < channelCount) voiceInstIds.push('piano');
    // 소리 나게 된 V0 음: 엔진은 노트의 다른 정보를 넘기지 않으므로 같은 자리 · 같은 음이름으로 되찾는다(소리 나는 음과 겹치는 자리는 소리 나는 음으로 본다).
    const raisedKeys = new Map();
    if (!allSilent) {
      const keyOf = n => `${n.ch === 9 ? "d" : ""}${linkKey(n.cs, n.p)}`;
      for (const n of notes) if (n.raised) raisedKeys.set(keyOf(n), n.silentKey);
      if (raisedKeys.size) for (const n of notes) if (!n.raised) raisedKeys.delete(keyOf(n));
    }
    const raisedKeyOf = (n, startGrid) => {
      if (!raisedKeys.size) return null;
      if (!Array.isArray(n.src) || !n.src.length) return raisedKeys.get(linkKey(startGrid, n.p)) ?? null;
      const keys = n.src.map(([key]) => raisedKeys.get(`d${linkKey(startGrid, key)}`) ?? null);
      return keys.every(key => key != null) ? keys[0] : null;
    };
    const voices = voiceChannels.map(c => c.notes.map(n => {
      const startGrid = n.xs != null ? Math.round(n.xs) : quantizeGridValue(n.s / ticksPerGrid, gridStep, 0);
      let endGrid = n.xe != null ? Math.max(startGrid + GRID_64, Math.round(n.xe)) : Math.max(startGrid + gridStep, quantizeGridValue(n.e / ticksPerGrid, gridStep, 0));
      // 드럼 북 · 심벌 채널: 같은 자리에서 친 원본 타악기들 중 대표 타격 하나로 볼륨 · 길이를 정한다.
      let velocity = midiVelocityToMmlVolume(n.v);
      let drumHit = null;
      if (Array.isArray(n.src) && n.src.length) {
        if (options.drumStyle === "mabi") {
          drumHit = n.src.map(([key, v]) => mabiDrumHit(key, v)).filter(Boolean)
            .sort((a, b) => b.volume - a.volume || b.len - a.len)[0] || null;
        }
        if (drumHit) velocity = drumHit.volume;
        else if (options.drumStyle === "raw") {
          velocity = Math.max(...n.src.map(([, v]) => midiVelocityToMmlVolume(v)));
          const length = Math.max(0, ...n.src.map(item => Number(item[2]) || 0)) * (result.div / ppq);
          if (length > 0) endGrid = startGrid + Math.max(gridStep, quantizeGridValue(length / ticksPerGrid, gridStep, 0));
        } else velocity = Math.max(...n.src.map(([key, v]) => drumHitVolume(key, v)));
      }
      const raisedKey = raisedKeyOf(n, startGrid);
      return { midi: fold(n.p), startGrid, endGrid, durGrid: endGrid - startGrid, velocity: allSilent ? 0 : velocity, drumHit, ...(raisedKey != null ? { raised: true, silentKey: raisedKey } : {}) };
    }).sort((a, b) => a.startGrid - b.startGrid));
    for (const voice of voices) for (let i = 1; i < voice.length; i++) {
      if (voice[i - 1].endGrid > voice[i].startGrid) { voice[i - 1].endGrid = voice[i].startGrid; voice[i - 1].durGrid = voice[i - 1].endGrid - voice[i - 1].startGrid; }
    }
    let cleanVoices = voices.map(v => v.filter(n => n.endGrid > n.startGrid));
    // 벤드 조각 · 레가토 · 포르타멘토: 같은 채널에서 바로 앞 음에 붙어 이어지면 슬러로 잇는다.
    if (linkKeys.size) for (const voice of cleanVoices) for (let i = 1; i < voice.length; i++) {
      const note = voice[i], prev = voice[i - 1];
      if (prev.endGrid === note.startGrid && prev.midi !== note.midi && linkKeys.has(linkKey(note.startGrid, note.midi))) note.slur = true;
    }
    while (cleanVoices.length < channelCount) cleanVoices.push([]);
    // 확장 채널: 악보 A · B를 각각 6칸으로 채워 12채널(A 0~5, B 6~11)로 놓는다.
    let slotChannels = voiceChannels;
    if (scoreLayout) {
      const paddedVoices = [], paddedInst = [], paddedChannels = [];
      let cursor = 0;
      scoreLayout.forEach(count => {
        for (let k = 0; k < 6; k++) {
          const used = k < count;
          paddedVoices.push(used ? (cleanVoices[cursor + k] || []) : []);
          paddedInst.push(used ? (voiceInstIds[cursor + k] || "piano") : "piano");
          paddedChannels.push(used ? voiceChannels[cursor + k] : null);
        }
        cursor += count;
      });
      cleanVoices = paddedVoices;
      voiceInstIds.length = 0; voiceInstIds.push(...paddedInst);
      slotChannels = paddedChannels;
    }
    // 채널별 양자화: 기본 격자보다 굵게 고른 채널(예: 16)만 다시 맞춘다.
    const channelQuantizeList = (Array.isArray(options.channelQuantize) ? options.channelQuantize : []).map(normalizeChannelQuantize);
    cleanVoices.forEach((voice, i) => {
      const division = channelQuantizeList[i] || quantizeDivision;
      if (quantizeGridStep(division) > gridStep) requantizeVoiceNotes(voice, division);
      applyMabiDrumLengths(voice);
    });
    const srcTicksPerGrid = ppq / GRID_PER_BEAT;
    // alignStart: 모든 채널에서 가장 먼저 나는 음까지의 무음을 한꺼번에 걷는다(템포도 같은 만큼 당긴다).
    let startShift = 0;
    if (options.alignStart) {
      const firstStart = Math.min(Infinity, ...cleanVoices.flatMap(v => v.map(n => n.startGrid)));
      startShift = Number.isFinite(firstStart) && firstStart > 0 ? firstStart : 0;
      if (startShift > 0) for (const voice of cleanVoices) for (const n of voice) {
        n.startGrid -= startShift;
        n.endGrid -= startShift;
        if (n.fullEndGrid != null) n.fullEndGrid -= startShift;
      }
    }
    const tempoGridEvents = normalizeGridTempos(normalizeMidiTempos(midi.tempoEvents).map(t => ({
      grid: Math.max(0, quantizeGridValue(t.tick / srcTicksPerGrid, gridStep, 0) - startShift),
      bpm: t.bpm
    })));
    // 채널별 자동 슬러(드럼 채널 제외)
    const channelSlurList = normalizeChannelSlurOption(options.channelSlur);
    const channelSlurWindow = normalizeChannelSlurWindowOption(options.channelSlurWindow);
    const slurStats = cleanVoices.map((voice, i) => {
      const isDrum = Boolean(slotChannels[i]?.drum);
      return channelSlurList[i]?.length && window.MabiAutoSlur && !isDrum ? window.MabiAutoSlur.apply(voice, channelSlurList[i], { sustainBlocked: (first, curEnd, nextStart, nextEnd) => slurSustainBlocked(first, curEnd, nextStart, nextEnd, tempoGridEvents, channelSlurWindow[i]) }) : null;
    });
    // 효과: 멜로디(첫 채널)의 효과 음을 멜로디와 같은 악기(모비바드 악기 id)인 채널들의 빈 구간에 채운다(멜로디 채널이 먼저).
    const effects = [];
    if (effectKinds.length && cleanVoices[0]?.length) {
      const targets = [0];
      for (let i = 1; i < cleanVoices.length; i++) if (cleanVoices[i]?.length && !slotChannels[i]?.drum && voiceInstIds[i] === voiceInstIds[0]) targets.push(i);
      const source = cleanVoices[0].slice();
      const depthOf = (n, field) => fxDepth[field].get(linkKey(n.startGrid, n.midi)) || 0;
      effectKinds.forEach(kind => effects.push(fillEffectGaps(kind, source, cleanVoices, targets, depthOf)));
    }
    const silentPlacement = new Map([...notes, ...silentNotes].filter(n => n.silentKey != null).map(n => [n.silentKey, -1]));
    finishRaisedNotes(cleanVoices).forEach((channel, key) => silentPlacement.set(key, channel));
    if (allSilent) for (const voice of cleanVoices) for (const n of voice) n.velocity = 0;
    if (silentNotes.length) {
      const spans = quantizeTickNotes(silentNotes.map(groupNote), cellTicks, quantizeDivision, undefined, undefined, gridOffset);
      const drumKindOf = n => (getDrumGroup(n.p).key === "metal" ? "cymbal" : "drum");
      const list = silentNotes.map((n, i) => ({
        midi: fold(n.p), startGrid: spans[i].start - startShift, endGrid: spans[i].end - startShift, durGrid: spans[i].end - spans[i].start,
        velocity: 0, silentKey: n.silentKey, drumKind: n.ch === 9 ? drumKindOf(n) : ""
      }));
      placeSilentNotes(cleanVoices, list, (n, i) => (scoreLayout ? i % 6 < scoreLayout[Math.floor(i / 6)] : i < channelCount) && String(slotChannels[i]?.drum || "") === n.drumKind);
      cleanVoices.forEach((voice, i) => voice.forEach(n => {
        if (n.silentKey == null) return;
        silentPlacement.set(n.silentKey, i);
        // 북 · 심벌 채널의 음높이는 하나로 정해져 있다.
        if (n.drumKind) n.midi = voice.find(other => !other.drumKind)?.midi ?? n.midi;
      }));
    }
    const finalEndGrid = Math.max(0, ...cleanVoices.flatMap(v => v.map(n => n.endGrid)));
    // 악보마다(scoreSize 채널 묶음) 첫 채널에 템포와 끝 길이를 넣는다. 확장이 아니면 0번 채널만.
    const parts = cleanVoices.map((v, i) => voiceToMml64(v, i % scoreSize === 0 ? tempoGridEvents : [], i % scoreSize === 0 ? finalEndGrid : 0, tempoGridEvents));
    const mml = `MML@${parts.join(",")};`;
    return {
      mml, parts, partCount: parts.length, scoreLayout, warnings: warnings.concat(result.warnings || []), notices: result.notices || [],
      leadBeats: sourceLeadBeatsOf(midi),
      quantizeDivision, analysisWindow, preserved: result.preserved, slurStats, effects, silentPlacement,
      instIds: voiceInstIds, // MML 채널 순서대로 모비바드 악기 id (재생용)
      channels: result.channels.map(c => ({ mml: c.mml, player: c.player, main: c.main, role: c.role, roleKey: c.roleKey, inst: c.inst, noteCount: c.notes.length, shift: c.shift })),
    };
  }

  window.MabiMidi = Object.freeze({ version: "5.3.0", drumGroupOf: getDrumGroup, buildEffectLine, mabiDrumHit, drumHitVolume, instrumentGroupOf: getInstrumentGroupInfo, midiToMml, arrangeMidiToMml, analyzeMidi, buildMidiInstrumentPreview, buildMidiFilePreview, sparseInstrumentGroupIds, parseMidiFile, assignNotesToVoices, recommendInstrumentAssignment, applySmartAutoToGridNotes });
})();
