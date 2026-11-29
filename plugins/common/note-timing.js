(() => {
  "use strict";

  // Shared note timing rules for MIDI import (editor channels and simple/player MML parts).
  //  - quantizeSpan: snap a note to the quantize grid so that NO note collapses to zero length and
  //    abutting notes stay abutting (the end is snapped itself, not start + snapped duration).
  //  - canChain: may `next` follow `prev` on the same voice/part? Yes when it starts later (also on the
  //    grid) and overlaps prev by no more than `tolerance`; the earlier note is then trimmed.
  //  - voiceCollides: two notes of one voice that snap to the same grid onset would collapse into one, so
  //    callers keep them on separate voices instead of dropping a note.
  const EPS = 1e-7;

  const toNumber = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };

  function snap(value, unit) {
    const u = Math.max(Number.EPSILON, toNumber(unit, 1));
    return Math.round(toNumber(value) / u + 1e-9) * u;
  }

  function quantizeSpan(start, end, unit) {
    const u = Math.max(Number.EPSILON, toNumber(unit, 1));
    const s = Math.max(0, snap(start, u));
    let e = snap(Math.max(toNumber(end, start), toNumber(start)), u);
    if (e < s + u - EPS) e = s + u;
    return { start: s, end: e, duration: e - s };
  }

  function sameGridOnset(startA, startB, unit) {
    return Math.abs(snap(startA, unit) - snap(startB, unit)) <= EPS;
  }

  // prev/next values are in the same time domain (beats, or grid cells); `unit` is the quantize unit there.
  function canChain({ prevStart, prevEnd, nextStart, tolerance = 0, unit = 0 }) {
    const ps = toNumber(prevStart);
    const pe = toNumber(prevEnd, ps);
    const ns = toNumber(nextStart);
    if (ns <= ps + EPS) return false;           // simultaneous (or earlier) start: never chain
    if (unit > 0 && snap(ns, unit) <= snap(ps, unit) + EPS) return false;   // would collapse on the grid
    if (pe <= ns + EPS) return true;            // no overlap at all
    return pe - ns <= Math.max(0, toNumber(tolerance)) + EPS;
  }

  // 겹침 무시 규칙(단일 출처): 뒤 노트가 앞 노트보다 늦게 시작하고, 앞 노트 끝과 겹치는 양이 tolerance 이하(0 초과)면
  // 앞 노트를 뒤 노트 시작에서 잘라 둘 다 살린다. 잘린 길이가 minimumDuration보다 짧아지면 무시하지 않는다.
  // 반환: null | { overlap, trimmedEnd, trimmedDuration }. editor / simple / player가 모두 이 함수를 쓴다.
  function overlapTrim({ prevStart, prevEnd, nextStart, tolerance = 0, minimumDuration = 0 }) {
    const ps = toNumber(prevStart);
    const pe = toNumber(prevEnd, ps);
    const ns = toNumber(nextStart, ps);
    if (ns <= ps + EPS) return null;
    const overlap = pe - ns;
    if (!(overlap > EPS && overlap <= Math.max(0, toNumber(tolerance)) + EPS)) return null;
    const trimmedDuration = ns - ps;
    if (trimmedDuration + EPS < Math.max(0, toNumber(minimumDuration))) return null;
    return { overlap, trimmedEnd: ns, trimmedDuration };
  }

  // 노트 목록 전체에 같은 규칙을 적용한다(복사본을 돌려줌). 접근자로 {startBeat,durationBeat} / {s,e} 등 어떤 모양도 받는다.
  // 같은 시작의 화음은 건드리지 않는다.
  function trimOverlaps(notes, { tolerance = 0, getStart, getEnd, setEnd } = {}) {
    const copies = (notes || []).map((note) => ({ ...note }));
    if (!(toNumber(tolerance) > 0)) return copies;
    const sorted = copies.slice().sort((left, right) => getStart(left) - getStart(right));
    for (let i = 0; i < sorted.length; i += 1) {
      const note = sorted[i];
      for (let j = i + 1; j < sorted.length; j += 1) {
        const next = sorted[j];
        if (getStart(next) >= getEnd(note) - EPS) break;
        if (getStart(next) <= getStart(note) + EPS) continue;
        const trim = overlapTrim({ prevStart: getStart(note), prevEnd: getEnd(note), nextStart: getStart(next), tolerance });
        if (trim) { setEnd(note, trim.trimmedEnd); break; }
      }
    }
    return copies;
  }

  window.MabiNoteTiming = Object.freeze({ snap, quantizeSpan, sameGridOnset, canChain, overlapTrim, trimOverlaps });
})();
