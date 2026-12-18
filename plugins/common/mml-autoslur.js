/* MobiBard 자동 슬러
 * 채널(파트) 하나의 노트 목록에서 슬러(&)로 이을 만한 곳을 찾아 노트에 slur 표시를 붙인다.
 * 슬러를 쓰는 상황을 7가지 유형으로 나누고, 채널마다 켠 유형만 적용한다.
 *
 *   phrase    프레이즈 레가토  쉼표 없이 이어지는 선율에서 작은 음정으로 움직이는 3음 이상
 *   bow       활긋기·호흡 단위  한 박을 꽉 채우는 2~4음 묶음
 *   run       음계·경과음      한 방향으로 계단식으로 움직이는 빠른 음 4개 이상
 *   resolve   해결·한숨        센박에서 약박으로 반음·온음 내려오는 2음
 *   ornament  꾸밈음·트릴      아주 짧은 꾸밈음 → 본음, 두 음이 빠르게 번갈아 나오는 트릴·모르덴트
 *   arpeggio  분산화음         3도~옥타브씩 한 방향으로 뛰는 3음 이상
 *   motif     반복 모티프      같은 음정·리듬의 묶음이 두 번 이상 나오면 모두 슬러로 통일
 *
 * 입력 노트: { midi, startGrid, endGrid, velocity(MML 볼륨), isPercussion? }  (격자 1칸 = 64분음표, 4/4 가정)
 * 어떤 유형이든 공통으로 지킨다: 같은 음끼리는 잇지 않는다(타이가 아니다), 쉼표·겹침이 있으면 잇지 않는다,
 *   음정 차이 12반음 이하, 슬러 안에서 볼륨 차이 3 이하(마비노기는 이은 음이 첫 음 볼륨을 쓴다),
 *   마비노기 규칙의 E~D# 창을 벗어나면 끊는다, 한 슬러는 2마디 이하.
 */
(function (root) {
  "use strict";

  const TYPES = ["phrase", "bow", "run", "resolve", "ornament", "arpeggio", "motif"];
  // 격자는 공용 칸(4분음표 = 48칸, 64분음표 = 3칸). 아래 길이 기준(dur)은 읽기 쉽게 64분음표 개수로 센다.
  const GRID_PER_BEAT = 48;
  const GRID_PER_BAR = GRID_PER_BEAT * 4;
  const GRID_64 = GRID_PER_BEAT / 16;
  const GAP_FILL_MAX = 2 * GRID_64;      // 이 이하의 틈은 앞 음을 늘려 메운다(32분음표)
  const MAX_VEL_DIFF = 3;
  const MAX_INTERVAL = 12;
  const MAX_CHAIN_GRID = GRID_PER_BAR * 2;

  function normalizeTypes(input) {
    const list = Array.isArray(input) ? input : (input instanceof Set ? Array.from(input) : []);
    return TYPES.filter(id => list.includes(id));
  }

  function apply(notes, typeIds, options = {}) {
    const selected = new Set(normalizeTypes(typeIds));
    const stats = { linked: 0, groups: Object.fromEntries(TYPES.map(id => [id, 0])) };
    if (!selected.size || !Array.isArray(notes) || notes.length < 2) return stats;

    const seq = notes.filter(n => n && !n.isPercussion && Number.isFinite(n.midi)).sort((a, b) => a.startGrid - b.startGrid || a.endGrid - b.endGrid);
    const len = seq.length;
    if (len < 2) return stats;

    const dur = i => (seq[i].endGrid - seq[i].startGrid) / GRID_64;   // 64분음표 개수(셋잇단은 소수)
    const gap = i => seq[i + 1].startGrid - seq[i].endGrid;
    const cont = i => i + 1 < len && gap(i) >= 0 && gap(i) <= GAP_FILL_MAX;
    const iv = i => seq[i + 1].midi - seq[i].midi;
    const bar = i => Math.floor(seq[i].startGrid / GRID_PER_BAR);

    // ---- 유형별 탐지: [시작 인덱스, 끝 인덱스](끝 포함) 목록을 돌려준다 ----
    const detect = {
      phrase() {
        const out = [];
        let s = 0;
        const close = e => { if (e - s >= 2) out.push([s, e]); };
        for (let i = 0; i < len - 1; i++) {
          const ok = cont(i) && iv(i) !== 0 && Math.abs(iv(i)) <= 4
            && seq[i + 1].endGrid - seq[s].startGrid <= MAX_CHAIN_GRID;
          if (!ok) { close(i); s = i + 1; }
        }
        close(len - 1);
        return out;
      },
      bow() {
        const out = [];
        let i = 0;
        while (i < len) {
          const beatStart = Math.floor(seq[i].startGrid / GRID_PER_BEAT) * GRID_PER_BEAT;
          if (seq[i].startGrid !== beatStart) { i++; continue; }
          let j = i;
          while (j + 1 < len && cont(j) && seq[j + 1].startGrid < beatStart + GRID_PER_BEAT && iv(j) !== 0 && Math.abs(iv(j)) <= 7) j++;
          const count = j - i + 1;
          let fits = count >= 2 && count <= 4 && seq[j].endGrid === beatStart + GRID_PER_BEAT;
          for (let k = i; fits && k <= j; k++) if (dur(k) > 12) fits = false;
          if (fits) { out.push([i, j]); i = j + 1; } else i++;
        }
        return out;
      },
      run() {
        const out = [];
        let i = 0;
        while (i < len - 1) {
          const dir = Math.sign(iv(i));
          if (!cont(i) || !dir || Math.abs(iv(i)) > 2 || dur(i) > 8) { i++; continue; }
          let j = i + 1;
          while (j < len - 1 && cont(j) && Math.sign(iv(j)) === dir && Math.abs(iv(j)) <= 2 && dur(j) <= 8) j++;
          if (dur(j) > 8) j--;
          if (j - i + 1 >= 4) {
            let cs = i;
            for (let k = i + 1; k <= j + 1 && k <= j; k++) {
              if (bar(k) !== bar(cs) || k - cs + 1 > 8) { if (k - 1 - cs >= 2) out.push([cs, k - 1]); cs = k; }
            }
            if (j - cs >= 2) out.push([cs, j]);
          }
          i = j + 1;
        }
        return out;
      },
      resolve() {
        const out = [];
        for (let i = 0; i < len - 1; i++) {
          if (!cont(i)) continue;
          const d = iv(i);
          if ((d === -1 || d === -2) && seq[i].startGrid % GRID_PER_BEAT === 0 && dur(i) >= 4
            && dur(i + 1) <= dur(i) && seq[i + 1].velocity <= seq[i].velocity) {
            out.push([i, i + 1]);
            i++;
          }
        }
        return out;
      },
      ornament() {
        const out = [];
        // 꾸밈음: 아주 짧은 음 1~3개 + 그보다 두 배 이상 긴 본음
        for (let i = 0; i < len - 1; i++) {
          if (dur(i) > 3 || dur(i) < 1) continue;
          let j = i;
          while (j + 1 < len && j - i < 2 && cont(j) && dur(j + 1) <= 3 && Math.abs(iv(j)) <= 5 && iv(j) !== 0) j++;
          if (cont(j) && dur(j + 1) >= 4 && dur(j + 1) >= dur(j) * 2 && iv(j) !== 0 && Math.abs(iv(j)) <= 5) {
            out.push([i, j + 1]);
            i = j + 1;
          }
        }
        // 트릴·모르덴트: 가까운 두 음이 번갈아 나온다
        for (let i = 0; i < len - 2; i++) {
          const a = seq[i].midi, b = seq[i + 1].midi, d = Math.abs(a - b);
          if (!cont(i) || d < 1 || d > 2) continue;
          let j = i + 1;
          while (j + 1 < len && cont(j) && seq[j + 1].midi === (((j - i) % 2) ? a : b)) j++;
          const count = j - i + 1;
          let fastest = true;
          for (let k = i; k <= j; k++) if (dur(k) > (count >= 4 ? 4 : 3)) fastest = false;
          if (count >= 3 && fastest) { out.push([i, j]); i = j; }
        }
        return out;
      },
      arpeggio() {
        const out = [];
        let i = 0;
        while (i < len - 1) {
          const dir = Math.sign(iv(i));
          const step = Math.abs(iv(i));
          if (!cont(i) || !dir || step < 3 || step > MAX_INTERVAL || dur(i) > 8) { i++; continue; }
          let j = i + 1;
          while (j < len - 1 && cont(j) && Math.sign(iv(j)) === dir && Math.abs(iv(j)) >= 3 && Math.abs(iv(j)) <= MAX_INTERVAL && dur(j) <= 8) j++;
          if (dur(j) > 8) j--;
          let cs = i;
          for (let k = i + 1; k <= j; k++) {
            const half = n => Math.floor(seq[n].startGrid / (GRID_PER_BAR / 2));
            if (half(k) !== half(cs) || k - cs + 1 > 6) { if (k - 1 - cs >= 2) out.push([cs, k - 1]); cs = k; }
          }
          if (j - cs >= 2) out.push([cs, j]);
          i = j + 1;
        }
        return out;
      },
    };

    const all = {};
    for (const id of TYPES) if (id !== "motif") all[id] = detect[id]();

    // 반복 모티프: 음정·리듬이 같은 묶음이 두 번 이상 나오면 그 모양을 모두 슬러로 묶는다.
    const signature = (a, b) => {
      const parts = [];
      for (let k = a; k <= b; k++) parts.push(`${k < b ? iv(k) : "x"}:${dur(k)}`);
      return parts.join("|");
    };
    const groups = [];
    for (const id of TYPES) {
      if (id === "motif" || !selected.has(id)) continue;
      for (const g of all[id]) { groups.push(g); stats.groups[id]++; }
    }
    if (selected.has("motif")) {
      const seedCount = new Map();
      const addSeed = g => seedCount.set(signature(g[0], g[1]), (seedCount.get(signature(g[0], g[1])) || 0) + 1);
      Object.values(all).forEach(list => list.forEach(addSeed));
      const seeds = new Set();
      seedCount.forEach((count, sig) => { if (count >= 2) seeds.add(sig); });
      for (const id of TYPES) if (id !== "motif" && selected.has(id)) all[id].forEach(g => seeds.add(signature(g[0], g[1])));
      for (const sig of seeds) {
        const size = sig.split("|").length;
        if (size < 2) continue;
        for (let a = 0; a + size - 1 < len; a++) {
          let contiguous = true;
          for (let k = a; contiguous && k < a + size - 1; k++) if (!cont(k)) contiguous = false;
          if (contiguous && signature(a, a + size - 1) === sig) { groups.push([a, a + size - 1]); stats.groups.motif++; }
        }
      }
    }
    if (!groups.length) return stats;

    // ---- 묶음을 이음 표시로 합친 뒤 공통 규칙으로 걸러낸다 ----
    const linkedEdge = new Uint8Array(len);
    for (const [a, b] of groups) for (let k = a; k < b; k++) linkedEdge[k] = 1;

    const canSlur = root.MabiUtils?.canSlurMidi || (() => true);
    let chainStart = -1;
    for (let i = 0; i < len - 1; i++) {
      if (!linkedEdge[i] || !cont(i) || iv(i) === 0 || Math.abs(iv(i)) > MAX_INTERVAL) { chainStart = -1; continue; }
      if (chainStart < 0) chainStart = i;
      const first = seq[chainStart];
      const next = seq[i + 1];
      // options.sustainBlocked(첫 음 시작, 지금 음 끝, 다음 음 시작, 다음 음 끝): 이어 온 길이가 게임 최대 지속(T120 L1+L2, 3초)에 닿았거나
      //   다음 음이 그 3초 안에서 절반도 못 울리면 더 잇지 않는다.
      const ok = canSlur(first.midi, next.midi)
        && Math.abs(next.velocity - first.velocity) <= MAX_VEL_DIFF
        && next.endGrid - first.startGrid <= MAX_CHAIN_GRID
        && !(typeof options.sustainBlocked === "function" && options.sustainBlocked(first.startGrid, seq[i].endGrid, next.startGrid, next.endGrid));
      if (!ok) { chainStart = -1; continue; }
      if (!next.slur) stats.linked++;
      next.slur = true;
      if (seq[i].endGrid < next.startGrid) seq[i].endGrid = next.startGrid;
    }
    return stats;
  }

  root.MabiAutoSlur = Object.freeze({ TYPES, apply, normalizeTypes });
})(typeof window !== "undefined" ? window : globalThis);
