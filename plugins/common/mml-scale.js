(() => {
  "use strict";

  // 음계 바꾸기: 길이 · 템포 · 볼륨은 그대로 두고 음높이만 다른 음계로 옮긴다.
  // 원곡 으뜸음을 0으로 보고, 원곡 음계의 1~7도를 고른 음계의 음으로 짝지은 뒤 12반음 표를 만든다.
  // 표는 늘 오름차순이라 선율의 오르내림이 뒤집히지 않고, 결과 음은 모두 고른 음계 안에 있다.
  // 드럼 채널은 부르는 쪽이 parts로 빼서 넘긴다(여기서는 어떤 채널이 드럼인지 알 수 없다).
  const SOURCE_DEGREES = Object.freeze({ major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] });
  // steps: 음계의 음, degrees: 원곡 1~7도가 옮겨 갈 음(12 = 위 으뜸음). minor가 없으면 major와 같다.
  // 장르마다 자주 쓰는 음계 하나를 대표로 골랐다.
  const SCALES = Object.freeze([
    { id: "major", steps: [0, 2, 4, 5, 7, 9, 11], major: [0, 2, 4, 5, 7, 9, 11] },
    { id: "minor", steps: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 3, 5, 7, 8, 10] },
    // 현대
    { id: "rock", steps: [0, 3, 5, 7, 10], major: [0, 3, 3, 5, 7, 10, 10], minor: [0, 3, 3, 5, 7, 7, 10] },       // 단조 펜타토닉
    { id: "blues", steps: [0, 3, 5, 6, 7, 10], major: [0, 3, 5, 6, 7, 10, 10], minor: [0, 3, 3, 6, 7, 7, 10] },   // 블루스 음계(블루 노트 ♭5)
    { id: "soul", steps: [0, 3, 5, 7, 9, 10], major: [0, 3, 3, 5, 7, 9, 10] },               // 도리안 6음
    { id: "jazz", steps: [0, 2, 4, 6, 7, 9, 10], major: [0, 2, 4, 6, 7, 9, 10] },            // 리디안 도미넌트
    { id: "metal", steps: [0, 1, 3, 5, 7, 8, 10], major: [0, 1, 3, 5, 7, 8, 10] },           // 프리지안
    { id: "trot", steps: [0, 2, 3, 7, 8], major: [0, 2, 3, 3, 7, 8, 8] },                    // 단조 5음(라시도미파)
    // 시대별
    { id: "medieval", steps: [0, 2, 3, 5, 7, 9, 10], major: [0, 2, 3, 5, 7, 9, 10] },        // 도리아 선법
    { id: "renaissance", steps: [0, 2, 4, 5, 7, 9], major: [0, 2, 4, 5, 7, 9, 9] },          // 헥사코드(6음)
    { id: "baroque", steps: [0, 2, 3, 5, 7, 8, 11], major: [0, 2, 3, 5, 7, 8, 11] },         // 화성 단음계
    { id: "romantic", steps: [0, 2, 4, 5, 7, 8, 11], major: [0, 2, 4, 5, 7, 8, 11] },        // 화성 장음계
    { id: "impression", steps: [0, 2, 4, 6, 8, 10], major: [0, 2, 4, 6, 8, 10, 10], minor: [0, 2, 4, 6, 8, 8, 10] }, // 온음 음계
    { id: "modern", steps: [0, 2, 3, 5, 6, 8, 9, 11], major: [0, 2, 3, 5, 6, 9, 11], minor: [0, 2, 3, 5, 6, 8, 11] }, // 8음 음계
    // 영화 · 게임
    { id: "fantasy", steps: [0, 2, 4, 6, 7, 9, 11], major: [0, 2, 4, 6, 7, 9, 11] },         // 리디안
    { id: "noir", steps: [0, 2, 3, 5, 7, 9, 11], major: [0, 2, 3, 5, 7, 9, 11] },            // 가락 단음계
    { id: "horror", steps: [0, 1, 3, 5, 6, 8, 10], major: [0, 1, 3, 5, 6, 8, 10] },          // 로크리안
    // 민족 · 전통
    { id: "pyeongjo", steps: [0, 2, 5, 7, 9], major: [0, 2, 5, 5, 7, 9, 9] },                // 평조
    { id: "gong", steps: [0, 2, 4, 7, 9], major: [0, 2, 4, 4, 7, 9, 9] },                    // 궁조
    { id: "miyako", steps: [0, 1, 5, 7, 8], major: [0, 1, 5, 5, 7, 8, 12] },                 // 미야코부시
    { id: "ryukyu", steps: [0, 4, 5, 7, 11], major: [0, 0, 4, 5, 7, 11, 11], minor: [0, 0, 4, 5, 7, 7, 11] },
    { id: "gamelan", steps: [0, 1, 3, 7, 8], major: [0, 1, 3, 3, 7, 8, 8] },                 // 펠로그(12음에 맞춘 근사)
    { id: "raga", steps: [0, 1, 3, 6, 7, 8, 11], major: [0, 1, 3, 6, 7, 8, 11] },            // 라가 토디
    { id: "persian", steps: [0, 1, 4, 5, 6, 8, 11], major: [0, 1, 4, 5, 6, 8, 11] },         // 페르시아 음계
    { id: "arab", steps: [0, 1, 4, 5, 7, 8, 11], major: [0, 1, 4, 5, 7, 8, 11] },            // 히자즈 카르
    { id: "klezmer", steps: [0, 2, 3, 6, 7, 9, 10], major: [0, 2, 3, 6, 7, 9, 10] },         // 미셰베라흐
    { id: "gypsy", steps: [0, 2, 3, 6, 7, 8, 11], major: [0, 2, 3, 6, 7, 8, 11] },           // 헝가리 단음계
    { id: "flamenco", steps: [0, 1, 4, 5, 7, 8, 10], major: [0, 1, 4, 5, 7, 8, 10] },        // 프리지안 도미넌트
    { id: "celtic", steps: [0, 2, 4, 5, 7, 9, 10], major: [0, 2, 4, 5, 7, 9, 10] }           // 믹솔리디안
  ]);
  const byId = new Map(SCALES.map(scale => [scale.id, scale]));
  const mod12 = value => ((Math.round(Number(value) || 0) % 12) + 12) % 12;
  const modeOf = value => (value === "minor" ? "minor" : "major");

  // 12반음 표: 으뜸음에서 rel반음 위의 음 → 으뜸음에서 table[rel]반음 위의 음
  function buildTable(scaleId, mode) {
    const scale = byId.get(scaleId);
    if (!scale) return null;
    const source = SOURCE_DEGREES[modeOf(mode)];
    if (scale.id === modeOf(mode)) return Array.from({ length: 12 }, (_, i) => i); // 원곡과 같은 음계: 그대로
    const target = scale[modeOf(mode)] || scale.major;
    return Array.from({ length: 12 }, (_, rel) => {
      const degree = source.indexOf(rel);
      if (degree >= 0) return target[degree];
      // 원곡 음계에 없는 음(임시표): 양옆 도수가 옮겨 간 음 사이에서 가장 가까운 음계 음. 같으면 위쪽.
      const below = source.filter(step => step < rel).length - 1;
      const lo = target[below], hi = below + 1 < 7 ? target[below + 1] : 12;
      let best = hi;
      for (const step of [...scale.steps, 12]) {
        if (step < lo || step > hi) continue;
        const gap = Math.abs(step - rel) - Math.abs(best - rel);
        if (gap < 0 || (gap === 0 && step > best)) best = step;
      }
      return best;
    });
  }

  // midi → midi 함수. tonic: 원곡 으뜸음(0 = C)
  function createMap({ id, tonic = 0, mode = "major" } = {}) {
    const table = buildTable(id, mode);
    if (!table) return null;
    const root = mod12(tonic);
    return midi => {
      const rel = mod12(midi - root);
      return midi - rel + table[rel];
    };
  }

  // 음계의 실제 음 이름 번호(0~11), 으뜸음부터
  function scalePitchClasses(id, tonic) {
    return (byId.get(id)?.steps || []).map(step => mod12(step + tonic));
  }

  // 조 추정: 음 이름별 길이 합을 장 · 단조 24개의 표준 분포(Krumhansl-Kessler)와 견준다. 마지막 최저음이 으뜸음이면 조금 더한다.
  const PROFILE = {
    major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
  };
  function correlation(a, b) {
    const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
    let top = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) { const x = a[i] - ma, y = b[i] - mb; top += x * y; da += x * x; db += y * y; }
    return da && db ? top / Math.sqrt(da * db) : 0;
  }
  // notes: [{ midi, start, end }]
  function detectKey(notes) {
    const weights = new Array(12).fill(0);
    let lastEnd = 0;
    for (const note of notes || []) {
      weights[mod12(note.midi)] += Math.min(2, Math.max(0, note.end - note.start));
      lastEnd = Math.max(lastEnd, note.end);
    }
    if (!weights.some(Boolean)) return null;
    let finalBass = null;
    for (const note of notes) if (note.end >= lastEnd - 0.1 && (finalBass == null || note.midi < finalBass)) finalBass = note.midi;
    let best = null;
    for (const mode of ["major", "minor"]) {
      for (let tonic = 0; tonic < 12; tonic++) {
        const rotated = Array.from({ length: 12 }, (_, i) => weights[(i + tonic) % 12]);
        const score = correlation(rotated, PROFILE[mode]) + (finalBass != null && mod12(finalBass) === tonic ? 0.05 : 0);
        if (!best || score > best.score) best = { tonic, mode, score };
      }
    }
    return { tonic: best.tonic, mode: best.mode };
  }

  window.MabiScale = Object.freeze({ version: "1.0.0", SCALE_IDS: Object.freeze(SCALES.map(scale => scale.id)), buildTable, createMap, scalePitchClasses, detectKey });
})();
