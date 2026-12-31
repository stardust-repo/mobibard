#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
mabimml.py - 마비노기 MML 읽기 · 검사 · 편집 · 변환 도구

  Python 3.8 이상, 표준 라이브러리만 쓴다(설치 · 네트워크 불필요). 파일 하나로 동작한다.
  규칙의 근거는 같은 꾸러미의 docs/ 문서다. 이 스크립트는 그 규칙을 그대로 코드로 옮긴 것이다.

  빠른 사용법
    python mabimml.py help                      명령 목록
    python mabimml.py selftest                  동작 점검
    python mabimml.py check  곡.txt             문법 · 게임 규칙 점검
    python mabimml.py info   곡.txt             채널별 요약
    python mabimml.py to-json 곡.txt -o 곡.json  노트 목록(JSON)으로 풀기 → 고친 뒤 from-json 으로 다시 MML
    python mabimml.py transpose 곡.txt --semitones 2 -o 결과.txt
    python mabimml.py split  곡.txt -o 나눔.txt  채널당 2,400자 이하 페이지로 나누기
    python mabimml.py from-midi 곡.mid --channels 6 -o 곡.txt
    python mabimml.py to-midi 곡.txt --instruments piano,violin,flute -o 곡.mid

  파이썬에서 직접 쓰기
    import mabimml as mm
    score = mm.load("곡.txt")[0]          # 악보(MML@...; 한 줄) 목록
    for note in score.channels[0]: ...   # note.start / note.dur (칸: 4분음표 = 48칸), note.pitch(MIDI), note.vol, note.slur
    text, report = mm.write_score(score)  # 다시 MML로
"""
import argparse
import base64
import bz2
import json
import math
import os
import re
import struct
import sys
from fractions import Fraction

VERSION = "1.1.2"

# ───────────────────────── 기본 상수 (docs/01-mml-spec.md) ─────────────────────────
CELLS_PER_WHOLE = 192          # 온음표 = 192칸
CELLS_PER_BEAT = 48            # 4분음표(1박) = 48칸, 64분음표 = 3칸, 셋잇단 32분(L48) = 4칸
MIN_NOTE_CELLS = 3             # 한 음은 3칸(64분음표) 이상
MAX_CHANNELS = 6               # 악보 한 장 = 최대 6채널
PAGE_CHARS = 2400              # 게임은 채널당 2,400자를 넘으면 잘라 버린다
SUSTAIN_SECONDS = 3.0          # 게임에서 모든 악기가 3초에 release된다
SOUND_MIN, SOUND_MAX = 28, 100 # 소리가 나는 범위 O1 E ~ O7 E (MIDI 번호)
TEMPO_MIN, TEMPO_MAX = 32, 255
DEFAULT_TEMPO, DEFAULT_OCTAVE, DEFAULT_VOLUME = 120, 4, 8
STRAIGHT = (1, 2, 4, 8, 16, 32, 64)
TRIPLET = (3, 6, 12, 24, 48)
VALID_LENGTHS = set(STRAIGHT) | set(TRIPLET)
NOTE_BASE = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
NAMES = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"]
NAMES_UP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# 악기: id → (한국어 이름, 모비바드 음원 프리셋 번호, MIDI 저장용 GM 프로그램(0부터), 소리가 나는 아래 끝)
INSTRUMENTS = {
    "piano": ("피아노", 0, 0, SOUND_MIN),
    "chalumeau": ("샬루모", 1, 71, 40),
    "flute": ("플루트", 2, 73, 40),
    "harp": ("하프", 3, 46, SOUND_MIN),
    "lute": ("류트", 4, 24, SOUND_MIN),
    "mandolin": ("만돌린", 5, 15, SOUND_MIN),
    "violin": ("바이올린", 6, 40, SOUND_MIN),
    "xylophone": ("실로폰", 7, 13, SOUND_MIN),
    "musicbox": ("오르골", 8, 10, SOUND_MIN),
    "guitar": ("포크 기타", 9, 25, SOUND_MIN),
    "harmonica": ("하모니카", 10, 22, SOUND_MIN),
    "cat": ("고양이의 하모니카", 11, 53, 67),
    "drum": ("북", 12, None, None),
    "cymbals": ("심벌즈", 13, None, None),
    "gramophone": ("축음기", 14, 0, SOUND_MIN),
}
PRESET_NAMES = ["Piano", "Chalumeau", "Flute", "Harp", "Lute", "Mandolin", "Violin", "Xylophone",
                "MusicBox", "Guitar", "Harmonica", "Cat", "BigDrum", "Cymbals", "Gramophone"]
ALIASES = {"folkguitar": "guitar", "folk_guitar": "guitar", "vocal": "cat", "catharmonica": "cat",
           "bigdrum": "drum", "metal": "cymbals", "cymbal": "cymbals", "music_box": "musicbox",
           "피아노": "piano", "샬루모": "chalumeau", "플루트": "flute", "하프": "harp", "류트": "lute",
           "만돌린": "mandolin", "바이올린": "violin", "실로폰": "xylophone", "오르골": "musicbox",
           "기타": "guitar", "포크기타": "guitar", "하모니카": "harmonica", "고양이": "cat",
           "고양이의하모니카": "cat", "북": "drum", "심벌즈": "cymbals", "심벌": "cymbals", "축음기": "gramophone"}
DRUM_MIDI_KEY = {"drum": 36, "cymbals": 49}   # MIDI로 저장할 때 북 · 심벌즈 → GM 드럼 채널의 음 번호


def instrument_id(name):
    """악기 이름(영문 id, 별칭, 한국어)을 표준 id로. 모르면 None."""
    if name is None:
        return None
    key = re.sub(r"\s+", "", str(name)).lower()
    if key in INSTRUMENTS:
        return key
    return ALIASES.get(key)


# GM 프로그램(0부터) → 마비노기 악기 추천 (docs/04-midi-and-files.md)
def _program_table():
    table = ["piano"] * 128
    def put(target, ranges=(), programs=()):
        for a, b in ranges:
            for p in range(a, b + 1):
                table[p] = target
        for p in programs:
            table[p] = target
    put("musicbox", programs=(8, 10, 112))
    put("xylophone", programs=(9, 11, 12, 13, 14, 93, 108, 113, 114, 115))
    put("mandolin", programs=(15, 45, 105, 106, 107))
    put("harmonica", ranges=((20, 23), (80, 83)))
    put("lute", programs=(24, 104))
    put("guitar", ranges=((25, 39),), programs=(84, 87))
    put("violin", ranges=((40, 44), (48, 51), (88, 90), (92, 92), (94, 95)), programs=(55, 86, 110))
    put("harp", programs=(46,))
    put("chalumeau", ranges=((56, 71),), programs=(109, 111))
    put("flute", ranges=((72, 79),))
    for p in (52, 53, 54, 85, 91, 101, 121, 123):
        table[p] = "violin"    # 보컬 · 합창(고양이의 하모니카는 직접 고를 때만)
    return table
PROGRAM_TO_INSTRUMENT = _program_table()
VOCAL_NAME_RE = re.compile(r"(choir|chorus|voice|vocal|vocoder|aahs?|oohs?|sing|chant|합창|보컬|목소리|코러스|성악)", re.I)
PERC_PROGRAMS = {47: "drum", 116: "drum", 117: "drum", 118: "drum", 119: "cymbals"}  # 10번 채널이 아닌 타악기
SKIN_KEYS = {35, 36, 37, 38, 40, 41, 43, 45, 47, 48, 50, 60, 61, 62, 63, 64, 65, 66, 78, 79}
METAL_KEYS = {42, 44, 46, 49, 51, 52, 53, 54, 55, 56, 57, 59, 67, 68, 69, 80, 81}


def _drum_db_table():
    t = {}
    def s(keys, db):
        for k in keys:
            t[k] = db
    s(range(27, 35), -11); s((35, 36), 0); s((38, 40), -1); s((39,), -3); s((37,), -7)
    s((41, 43, 45), -3); s((47, 48, 50), -4.5); s((49, 57), -2); s((52,), -3); s((55,), -5)
    s((53,), -6); s((51, 59), -8); s((46,), -7); s((42,), -10); s((44,), -13); s((54, 56), -10)
    s((58,), -11); s((60, 61, 62, 63, 64), -6); s((65, 66), -4.5); s((67, 68, 71, 72, 75, 76, 77), -8)
    s((73, 74, 78, 79, 81, 83, 84, 85), -10); s((69, 70, 80, 82), -14); s((86,), -4); s((87,), -2)
    return t
DRUM_HIT_DB = _drum_db_table()


def velocity_to_volume(velocity):
    """MIDI 세기 0~127 → MML 볼륨 V0~V15 (1→V1, 2~127을 V2~V15로 고르게)."""
    v = max(0, min(127, int(round(velocity))))
    if v <= 0:
        return 0
    if v == 1:
        return 1
    return max(2, min(15, 2 + (v - 2) // 9))


def drum_hit_volume(key, velocity):
    """GM 드럼 키와 세기 → 북 · 심벌즈 채널 볼륨(1~13)."""
    v = max(0, min(127, int(round(velocity))))
    if v <= 0:
        return 0
    kind_db = DRUM_HIT_DB.get(int(key), -6)
    vel_db = max(-10.0, min(1.5, 20 * math.log10(v / 100)))
    return max(1, min(13, int(round(13 * 10 ** ((kind_db + vel_db) / 32)))))


def volume_to_velocity(volume):
    """MML 볼륨 V1~V15 → MIDI 세기. velocity_to_volume으로 다시 읽으면 같은 V가 된다. V0은 소리가 없으므로 MIDI에 쓰지 않는다."""
    v = max(1, min(15, int(round(volume))))
    return max(1, min(127, int(math.floor(v * 127 / 15 + 0.5)), 9 * v - 8))


# ───────────────────────── 길이 (칸) ─────────────────────────
def _atoms():
    out = {}
    for n in STRAIGHT:
        c = CELLS_PER_WHOLE // n
        out.setdefault(c, str(n))
        if n != 64:                      # 64. 은 쓸 수 없다(4.5칸)
            out.setdefault(c * 3 // 2, "%d." % n)
    for n in TRIPLET:                    # 셋잇단에는 점을 붙이지 않는다
        out.setdefault(CELLS_PER_WHOLE // n, str(n))
    return sorted(out.items(), reverse=True)
ATOMS = _atoms()                         # [(칸, "토큰"), ...] 긴 것부터
_TRIPLET_TEXT = {str(n) for n in TRIPLET}


def is_writable(cells):
    """이 칸 수를 쉼표 · 음 길이로 쓸 수 있는가(0, 3, 4, 6 이상). 1 · 2 · 5칸은 어떤 조합으로도 못 쓴다."""
    c = int(cells)
    return c == 0 or c == 3 or c == 4 or c >= 6


_PLAN = None
_PLAN_LIMIT = 960


def _plan_table():
    global _PLAN
    if _PLAN is None:
        best = [None] * (_PLAN_LIMIT + 1)
        best[0] = (0, 0, 0, None, -1)
        for i in range(1, _PLAN_LIMIT + 1):
            pick = None
            for cells, text in ATOMS:
                if cells > i or best[i - cells] is None:
                    continue
                prev = best[i - cells]
                cand = (prev[0] + 1, prev[1] + len(text), prev[2] + (1 if text in _TRIPLET_TEXT else 0), (cells, text), i - cells)
                if pick is None or cand[:3] < pick[:3]:
                    pick = cand
            best[i] = pick
        _PLAN = best
    return _PLAN


def plan_cells(cells):
    """칸 수 → 길이 토큰 목록(긴 것부터). 토큰 수가 가장 적고, 같으면 글자 수 · 셋잇단 수가 적은 조합. 못 쓰면 None."""
    c = int(cells)
    if c == 0:
        return []
    if not is_writable(c):
        return None
    if c > _PLAN_LIMIT:
        wholes = (c - 480) // CELLS_PER_WHOLE
        return ["1"] * wholes + plan_cells(c - wholes * CELLS_PER_WHOLE)
    best = _plan_table()
    out = []
    i = c
    while i > 0:
        out.append(best[i][3])
        i = best[i][4]
    out.sort(key=lambda a: -a[0])
    return [t for _, t in out]


def length_cells(n, dots=0):
    """길이 숫자와 점 개수 → 칸(Fraction). 비표준 길이(l5 등)는 옛 도구처럼 온음표 = 384틱(1칸 = 2틱)에서 버림한다."""
    base = max(1, 2 * CELLS_PER_WHOLE // n)
    total, add = base, base // 2
    for _ in range(dots):
        total += add
        add //= 2
    return Fraction(total, 2)


def is_standard_length(n, dots):
    if n not in VALID_LENGTHS or dots > 1:
        return False
    if dots == 1 and (n in TRIPLET or n == 64):
        return False
    return True


def rnd(x):
    return int(math.floor(Fraction(x) + Fraction(1, 2)))


# ───────────────────────── 음높이 ─────────────────────────
def pitch_name(midi):
    """MIDI 번호 → "C4"(O4 C = 60). """
    m = int(midi)
    return "%s%d" % (NAMES_UP[m % 12], m // 12 - 1)


def parse_pitch_name(text):
    m = re.fullmatch(r"\s*([A-Ga-g])([#+\-]?)(-?\d+)\s*", str(text))
    if not m:
        raise ValueError("음 이름을 읽지 못했습니다: %r (예: C4, F#3, Bb2는 A#2로)" % text)
    semi = NOTE_BASE[m.group(1).lower()] + {"#": 1, "+": 1, "-": -1, "": 0}[m.group(2)]
    return (int(m.group(3)) + 1) * 12 + semi


def slur_fold(start_pitch, pitch):
    """마비노기 규칙: 슬러로 이어진 음은 첫 음 기준 E~한 옥타브 위 D#(12반음) 창 안에서 음 이름만으로 정해진다."""
    base = start_pitch - (((start_pitch % 12) - 4) % 12)
    return base + (((pitch % 12) - 4) % 12)


def can_slur(start_pitch, pitch):
    """두 규칙(마비노기 · 스탠다드)의 해석이 같아지는 슬러인가: 창 안이면서 같은 옥타브."""
    return slur_fold(start_pitch, pitch) == pitch and start_pitch // 12 == pitch // 12


def sound_pitch(pitch, instrument=None):
    """게임에서 실제로 나는 음높이(범위 밖 음은 같은 음 이름으로 옮겨서 난다)."""
    lo = INSTRUMENTS.get(instrument_id(instrument) or "piano", INSTRUMENTS["piano"])[3]
    if lo is None:
        return pitch
    m = pitch
    while m < lo:
        m += 12
    while m > SOUND_MAX:
        m -= 12
    return m


# ───────────────────────── 악보 모델 ─────────────────────────
class Note:
    """start · dur: 칸(4분음표 = 48칸). pitch: MIDI 번호(O4 C = 60). vol: V0~15. slur: 앞 음에서 새로 치지 않고 이어지는 음."""
    __slots__ = ("start", "dur", "pitch", "vol", "slur")

    def __init__(self, start, dur, pitch, vol=DEFAULT_VOLUME, slur=False):
        self.start, self.dur, self.pitch, self.vol, self.slur = start, dur, int(pitch), int(vol), bool(slur)

    @property
    def end(self):
        return self.start + self.dur

    def copy(self):
        return Note(self.start, self.dur, self.pitch, self.vol, self.slur)

    def __repr__(self):
        return "Note(%s, start=%s, dur=%s, V%d%s)" % (pitch_name(self.pitch), self.start, self.dur, self.vol, ", slur" if self.slur else "")


class Score:
    """channels: 채널마다 Note 목록. tempos: [(칸, BPM)] (0칸에 하나는 꼭 있다). 6채널을 넘으면 6개씩 악보 여러 장(병렬 악보)."""

    def __init__(self, channels=None, tempos=None, names=None, instruments=None, lengths=None):
        self.channels = channels or []
        self.tempos = sorted(tempos or [(0, DEFAULT_TEMPO)])
        if not self.tempos or self.tempos[0][0] != 0:
            self.tempos.insert(0, (0, DEFAULT_TEMPO))
        self.names = names or []
        self.instruments = instruments or []   # 채널별 악기 id(모르면 None)
        self.lengths = lengths or []           # 채널별 전체 길이(끝 쉼표 포함, 읽은 MML 기준)

    def copy(self):
        return Score([[n.copy() for n in ch] for ch in self.channels], list(self.tempos), list(self.names),
                     list(self.instruments), list(self.lengths))

    def end(self):
        ends = [n.end for ch in self.channels for n in ch] + list(self.lengths) + [c for c, _ in self.tempos]
        return max(ends) if ends else 0

    def instrument(self, index):
        return self.instruments[index] if index < len(self.instruments) else None


class TempoMap:
    def __init__(self, tempos):
        self.points = sorted((Fraction(c), b) for c, b in tempos) or [(Fraction(0), DEFAULT_TEMPO)]
        if self.points[0][0] != 0:
            self.points.insert(0, (Fraction(0), DEFAULT_TEMPO))

    def bpm_at(self, cell):
        bpm = self.points[0][1]
        for c, b in self.points:
            if c <= cell:
                bpm = b
            else:
                break
        return bpm

    def seconds(self, cell):
        cell = Fraction(cell)
        total = 0.0
        for i, (c, b) in enumerate(self.points):
            nxt = self.points[i + 1][0] if i + 1 < len(self.points) else None
            if cell <= c:
                break
            seg_end = cell if nxt is None or cell < nxt else nxt
            total += float(seg_end - c) / CELLS_PER_BEAT * 60.0 / b
        return total

    def cell_after(self, start, secs):
        """start 칸에서 secs 초 뒤의 칸(Fraction 근사)."""
        start = Fraction(start)
        remaining = secs
        pos = start
        idx = 0
        while idx + 1 < len(self.points) and self.points[idx + 1][0] <= pos:
            idx += 1
        while True:
            bpm = self.points[idx][1]
            nxt = self.points[idx + 1][0] if idx + 1 < len(self.points) else None
            cells_per_sec = CELLS_PER_BEAT * bpm / 60.0
            if nxt is None or (nxt - pos) / cells_per_sec >= remaining:
                return pos + Fraction(remaining * cells_per_sec).limit_denominator(1000)
            remaining -= float(nxt - pos) / cells_per_sec
            pos = nxt
            idx += 1


# ───────────────────────── MML 읽기 ─────────────────────────
class MmlError(Exception):
    pass


class _ChannelParser:
    def __init__(self, text, index, rule, issues):
        self.s, self.index, self.rule, self.issues = text, index, rule, issues
        self.i = 0

    def err(self, msg):
        raise MmlError("채널 %d, %d번째 글자: %s" % (self.index + 1, self.i + 1, msg))

    def num(self):
        start = self.i
        while self.i < len(self.s) and self.s[self.i].isdigit():
            self.i += 1
        return int(self.s[start:self.i]) if self.i > start else None

    def dots(self):
        d = 0
        while self.i < len(self.s) and self.s[self.i] == ".":
            d += 1
            self.i += 1
        return d

    def length(self, default):
        n = self.num()
        d = self.dots()
        if n is None:
            if d:
                base = default
                total, add = base, base / 2
                for _ in range(d):
                    total += add
                    add /= 2
                if d > 1:
                    self.issues.append(("length", self.index, "점이 2개 이상"))
                return total
            return default
        if n <= 0:
            self.err("길이는 1 이상이어야 합니다")
        if not is_standard_length(n, d):
            self.issues.append(("length", self.index, "%d%s" % (n, "." * d)))
        return length_cells(n, d)

    def parse(self):
        s = self.s
        pos = Fraction(0)
        octave, deflen, vol = DEFAULT_OCTAVE, Fraction(48), DEFAULT_VOLUME
        notes, tempos = [], []
        pending = False
        last = None            # {"rest": bool, "pitch": int|None, "note": Note|None}
        chain_start = None
        order = 0
        mabi = self.rule == "mabinogi"
        while self.i < len(s):
            ch = s[self.i]
            if ch.isspace():
                self.i += 1
                continue
            c = ch.lower()
            if c in NOTE_BASE or c in "rn":
                self.i += 1
                if c == "r":
                    tok = {"rest": True, "pitch": None, "dur": self.length(deflen)}
                elif c == "n":
                    v = self.num()
                    if v is None:
                        self.err("N 뒤에 음 번호가 없습니다")
                    d = self.dots()
                    dur = deflen
                    if d:
                        total, add = deflen, deflen / 2
                        for _ in range(d):
                            total += add
                            add /= 2
                        dur = total
                    tok = {"rest": v == 0, "pitch": None if v == 0 else v + 12, "dur": dur}
                else:
                    semi = NOTE_BASE[c]
                    if self.i < len(s) and s[self.i] in "+#":
                        semi += 1
                        self.i += 1
                    elif self.i < len(s) and s[self.i] == "-":
                        semi -= 1
                        self.i += 1
                    tok = {"rest": False, "pitch": (octave + 1) * 12 + semi, "dur": self.length(deflen)}
                slurred = False
                if pending:
                    if last is None:
                        self.err("& 앞에 이을 음이 없습니다")
                    if last["rest"] != tok["rest"]:
                        self.err("음과 쉼표는 &로 이을 수 없습니다")
                    same = tok["rest"] or (last["pitch"] % 12 == tok["pitch"] % 12 if mabi else last["pitch"] == tok["pitch"])
                    pending = False
                    if same:
                        if last["note"] is not None:
                            last["note"].dur += tok["dur"]
                        pos += tok["dur"]
                        continue
                    slurred = True
                    if mabi and chain_start is not None:
                        tok["pitch"] = slur_fold(chain_start, tok["pitch"])
                if tok["rest"]:
                    pos += tok["dur"]
                    last = {"rest": True, "pitch": None, "note": None}
                    continue
                if tok["pitch"] < 0 or tok["pitch"] > 127:
                    self.err("음높이가 MIDI 0~127 범위를 벗어났습니다")
                nv = last["note"].vol if (slurred and mabi and last and last["note"] is not None) else vol
                note = Note(pos, tok["dur"], tok["pitch"], nv, slurred)
                if not slurred:
                    chain_start = tok["pitch"]
                notes.append(note)
                pos += tok["dur"]
                last = {"rest": False, "pitch": tok["pitch"], "note": note}
            elif c == "&":
                self.i += 1
                if last is None:
                    self.err("& 앞에 이을 음이 없습니다")
                if pending:
                    self.err("&를 연달아 썼습니다")
                pending = True
            elif c == "t":
                self.i += 1
                v = self.num()
                if v is None:
                    self.err("T 뒤에 숫자가 없습니다")
                if v < TEMPO_MIN or v > TEMPO_MAX:
                    self.err("템포 T%d은 %d~%d 밖입니다" % (v, TEMPO_MIN, TEMPO_MAX))
                tempos.append((pos, v, order))
                order += 1
            elif c == "o":
                self.i += 1
                v = self.num()
                if v is None:
                    self.err("O 뒤에 숫자가 없습니다")
                if v > 9:
                    self.err("옥타브 O%d은 0~9 밖입니다" % v)
                octave = v
            elif c == "l":
                self.i += 1
                v = self.num()
                if v is None or v <= 0:
                    self.err("L 뒤에 1 이상의 숫자가 필요합니다")
                d = self.dots()
                if not is_standard_length(v, d):
                    self.issues.append(("length", self.index, "L%d%s" % (v, "." * d)))
                deflen = length_cells(v, d)
            elif c == "v":
                self.i += 1
                v = self.num()
                if v is None:
                    self.err("V 뒤에 숫자가 없습니다")
                if v > 15:
                    self.err("볼륨 V%d은 0~15 밖입니다" % v)
                vol = v
            elif c == ">":
                self.i += 1
                octave += 1
                if octave > 9:
                    self.err("> 때문에 옥타브가 9를 넘었습니다")
            elif c == "<":
                self.i += 1
                octave -= 1
                if octave < 0:
                    self.err("< 때문에 옥타브가 0 아래로 내려갔습니다")
            elif c == ";":
                break
            else:
                self.err("알 수 없는 글자 %r" % ch)
        if pending:
            self.err("& 뒤에 음이 없습니다")
        return notes, tempos, pos


def parse_block(text, rule="mabinogi"):
    """MML@채널1,채널2,...; 한 덩어리 → (Score, issues)."""
    raw = str(text).strip()
    if "[" in raw or "]" in raw:
        raise MmlError("[ ] 는 MML에 쓸 수 없습니다")
    m = re.match(r"^\s*MML\s*@", raw, re.I)
    body = raw[m.end():] if m else raw
    semi = body.rfind(";")
    if semi >= 0:
        body = body[:semi]
    parts = body.split(",") if body.strip() else []
    issues = []
    channels, lengths, all_tempos = [], [], []
    for idx, part in enumerate(parts):
        notes, tempos, length = _ChannelParser(part.strip(), idx, rule, issues).parse()
        channels.append(notes)
        lengths.append(length)
        for pos, bpm, order in tempos:
            all_tempos.append((pos, idx, order, bpm))
            if idx != 0:
                issues.append(("tempo-channel", idx, "T%d" % bpm))
        if re.search(r"\s", part.strip()):
            issues.append(("space", idx, "공백/줄바꿈"))
    tempo_at = {0: DEFAULT_TEMPO}
    for pos, _, _, bpm in sorted(all_tempos):
        tempo_at[pos] = bpm           # 같은 박의 템포는 뒤 채널 · 뒤에 쓴 것이 이긴다
    tempos = sorted(tempo_at.items())
    return Score(channels, tempos, lengths=lengths), issues


def extract_blocks(text):
    """텍스트에서 MML@...; 덩어리들을 찾는다. 없으면 텍스트 전체를 한 덩어리로 본다."""
    blocks = re.findall(r"MML\s*@[^;]*;?", text, re.I)
    if blocks:
        return [b if b.rstrip().endswith(";") else b + ";" for b in blocks]
    stripped = text.strip()
    return [stripped] if stripped else []


def parse_mml(text, rule="mabinogi"):
    """MML 텍스트 → [(Score, issues), ...] 덩어리(악보 한 장)마다."""
    return [parse_block(b, rule) for b in extract_blocks(text)]


# ───────────────────────── 다른 MML 계열 파일 ─────────────────────────
MABIICCO_PROGRAMS = {}
for _ids, _target in (((0, 30, 50, 1024), "lute"), ((1, 20, 29, 31, 51), "guitar"), ((2, 32, 52, 1026), "mandolin"),
                      (tuple(range(3, 6)) + tuple(range(7, 18)) + (33, 34, 53, 54, 55, 56, 1029), "flute"),
                      ((6, 18, 1030), "chalumeau"), ((19, 24, 28, 1048), "harp"), ((21, 1045), "piano"),
                      ((22, 23, 25, 26, 1046), "violin"), ((27, 65, 66, 67, 1090), "drum"), ((68, 1092), "cymbals"),
                      (tuple(range(69, 77)) + (1053,), "musicbox"), ((77, 1101), "xylophone"),
                      ((80, 81, 82, 83, 84, 90, 91, 92, 93, 94, 100, 110, 120, 121), "violin")):
    for _p in _ids:
        MABIICCO_PROGRAMS[_p] = _target


def _shift(notes, offset):
    for n in notes:
        n.start += offset
    return notes


def parse_mmi(text, rule="mabinogi"):
    """MabiIcco(.mmi): [mml-score]의 mml-track마다 Melody · Chord 1 · Chord 2 · Song 파트. 템포는 tempo= 줄(4분음표 = 96틱)."""
    issues = []
    sec = text
    m = re.search(r"\[mml-score\]", text, re.I)
    if m:
        sec = text[m.end():]
        nxt = re.search(r"^\s*\[[^\]]+\]\s*$", sec, re.M)
        if nxt:
            sec = sec[:nxt.start()]
    tempos = {0: DEFAULT_TEMPO}
    tm = re.search(r"^\s*tempo\s*=\s*(.*)$", sec, re.M | re.I)
    if tm:
        for item in tm.group(1).split(","):
            mm_ = re.match(r"\s*(-?\d+)\s*T\s*(\d+)\s*$", item, re.I)
            if mm_:
                tempos[Fraction(max(0, int(mm_.group(1))), 2)] = max(TEMPO_MIN, min(TEMPO_MAX, int(mm_.group(2))))
    channels, names, instruments = [], [], []
    tracks = list(re.finditer(r"^\s*mml-track\s*=\s*(MML\s*@[\s\S]*?;)\s*$", sec, re.M | re.I))
    common_offset = 0
    prev_end = 0
    for ti, tr in enumerate(tracks):
        prelude = sec[prev_end:tr.start()]
        offs = re.findall(r"^\s*startOffset\s*=\s*(-?\d+)", prelude, re.M | re.I)
        if offs:
            common_offset = max(0, int(offs[-1]))
        d1 = re.findall(r"^\s*startDelta\s*=\s*(-?\d+)", prelude, re.M | re.I)
        d2 = re.findall(r"^\s*startSongDelta\s*=\s*(-?\d+)", prelude, re.M | re.I)
        delta = int(d1[-1]) if d1 else 0
        song_delta = int(d2[-1]) if d2 else 0
        nxt_start = tracks[ti + 1].start() if ti + 1 < len(tracks) else len(sec)
        props = sec[tr.end():nxt_start]
        def prop(key, default=None):
            mm2 = re.search(r"^\s*%s\s*=\s*(.*)$" % key, props, re.M | re.I)
            return mm2.group(1).strip() if mm2 else default
        tname = prop("name", "Track %d" % (ti + 1))
        program = int(prop("program", "0") or 0)
        song_program = int(prop("songProgram", "-1") or -1)
        score, iss = parse_block(_clamp_tempos(tr.group(1)), rule)
        issues += iss
        for pi, notes in enumerate(score.channels):
            if not notes:
                continue
            start_tick = max(0, common_offset + (song_delta if pi == 3 else delta))
            channels.append(_shift(notes, Fraction(start_tick, 2)))
            names.append("%s · %s" % (tname, ["Melody", "Chord 1", "Chord 2", "Song"][pi] if pi < 4 else "Part %d" % (pi + 1)))
            prog = song_program if (pi == 3 and song_program >= 0) else program
            instruments.append(MABIICCO_PROGRAMS.get(prog, "piano"))
        prev_end = tr.end()
    if not channels:
        raise MmlError("MMI 파일에서 mml-track을 찾지 못했습니다")
    return Score(channels, sorted(tempos.items()), names, instruments), issues


THREE_MLE_CHANNEL_RE = re.compile(r"^\s*\[Channel\s*(\d+)\]\s*$", re.M | re.I)


def is_mmi_text(text):
    return re.search(r"^\s*\[mml-score\]\s*$", text, re.M | re.I) is not None


def is_3mle_text(text):
    """확장자와 관계없이 내용이 3MLE인가(.mmi로 저장된 3MLE 파일도 있다)."""
    return not re.match(r"\s*MML\s*@", text, re.I) and not is_mmi_text(text) and THREE_MLE_CHANNEL_RE.search(text) is not None


def _clamp_tempos(code):
    """T32~255 밖의 템포를 범위 안으로."""
    return re.sub(r"[Tt](\d+)", lambda m: "T%d" % max(TEMPO_MIN, min(TEMPO_MAX, int(m.group(1)))), code)


def _clean_3mle_code(body):
    """3MLE 채널 섹션 → 성부(MML) 목록. 마디 주석과 게임에 없는 명령 · 연주 기호(d8*2의 *2)를 걷는다.

    보통 하나지만, 한 채널에 "MML@멜로디,화음1,화음2;"를 통째로 붙여 넣은 파일이면 쉼표마다 하나씩이다."""
    body = re.sub(r"/\*.*?\*/", "", body, flags=re.S)
    lines = []
    for line in body.splitlines():
        line = re.sub(r"//.*$", "", line).strip()
        if line and not line.startswith((";", "#")):
            lines.append(line)
    code = "".join(re.sub(r"\bEXx\S*", "", ln, flags=re.I) for ln in lines)   # 토큰 중간에서도 줄이 바뀌므로 먼저 잇는다
    code = re.sub(r"MML\s*(?:@|EVENT)", "", code, flags=re.I)
    code = re.sub(r"Y\s*\d+\s*,\s*-?\d+", "", code, flags=re.I)
    code = re.sub(r"@\s*-?\d+", "", code)
    code = re.sub(r"~\s*-?\d+(?:\s*,\s*-?\d+)*", "", code)
    code = re.sub(r"\*\d*", "", code)
    code = re.sub(r"[^cdefgabronltv<>+#\-&.0-9,]", "", code, flags=re.I)
    code = re.sub(r"V(\d+)", lambda m: "V%d" % (int(m.group(1)) if int(m.group(1)) <= 15 else rnd(Fraction(min(127, int(m.group(1))) * 15, 127))), code, flags=re.I)
    return [part for part in map(_fix_3mle_typos, code.split(",")) if part]


def _fix_3mle_typos(code):
    # 3MLE가 그냥 넘기는 오타(짝 없는 숫자 · +, 숫자 없는 L · O)와, 쉼표에 붙거나 이을 음이 없는 &를 버린다
    tokens = re.findall(r"[a-g][+#\-]?\d*\.*|r\d*\.*|n\d+\.*|[lotv]\d+\.*|[<>&]", code, re.I)
    out, prev, tie = [], "", False                # prev: 앞의 음/쉼표, tie: 아직 쓰지 않은 &
    for tok in tokens:
        kind = tok[0].lower()
        if kind == "&":
            tie = prev not in ("", "r")
            tie_at = len(out)
        elif kind in "abcdefgnr":
            if tie and kind != "r":
                out.insert(tie_at, "&")
            out.append(tok)
            prev, tie = kind, False
        else:
            out.append(tok)
    return _clamp_tempos("".join(out))


def _3mle_target(program, name):
    if re.search(r"드럼|팀파|탐탐|큰북|작은북|drum(?!stick)|timpani", name, re.I) and not re.search(r"스틸|steel", name, re.I):
        return "drum"
    if re.search(r"심벌|cymbal", name, re.I):
        return "cymbals"
    return PERC_PROGRAMS.get(program) or PROGRAM_TO_INSTRUMENT[program]


def read_3mle_channel_info(text):
    """[3MLE EXTENSION]의 채널 정보 → {채널 번호(1부터): (악기 id 또는 None, 이름)}. 읽지 못하면 빈 dict.

    d= 줄(base64)을 이으면 머리말 + bzip2. 풀면 [종류 1바이트][길이 4바이트 LE][내용]이 이어진다.
    종류 2: 채널(0부터)과 12바이트째의 GM 프로그램, 종류 3: 채널과 이름."""
    m = re.search(r"^\s*\[3MLE EXTENSION\]\s*$", text, re.M | re.I)
    if not m:
        return {}
    programs, names = {}, {}
    try:
        raw = "".join(re.findall(r"^\s*d=([A-Za-z0-9+/=]+)\s*$", text[m.end():], re.M)).rstrip("=")
        raw = base64.b64decode(raw + "=" * (-len(raw) % 4))
        start = raw.find(b"BZh")
        if start < 0:
            return {}
        data = bz2.BZ2Decompressor().decompress(raw[start:], 4 * 1024 * 1024)
        pos = 0
        while pos + 5 <= len(data):
            kind, size = struct.unpack_from("<BI", data, pos)
            rec = data[pos + 5:pos + 5 + size]
            if len(rec) < size:
                break
            if kind == 2 and size >= 16:
                program = struct.unpack_from("<I", rec, 12)[0]
                programs[rec[0] + 1] = program if program < 128 else 0
            elif kind == 3 and size >= 1:
                name = rec[1:].split(b"\0")[0].decode(_3mle_encoding(text), "replace").strip()
                names[rec[0] + 1] = "" if re.match(r"track\s*\d*$", name, re.I) else name
            pos += 5 + size
    except (ValueError, OSError, EOFError, struct.error):
        return {}
    chosen = any(programs.values())            # 모두 0번이면 악기를 고르지 않은 파일이다
    return {ch: (_3mle_target(programs.get(ch, 0), names.get(ch, "")) if chosen else None, names.get(ch, ""))
            for ch in set(programs) | set(names)}


def _3mle_encoding(text):
    m = re.search(r"^\s*Encoding\s*=\s*(\S+)", text, re.M | re.I)
    enc = m.group(1).lower() if m else ""
    return "cp932" if re.search(r"shift|sjis|932", enc) else "utf-8" if re.search(r"utf-?8", enc) else "cp949"


def parse_3mle(text, rule="mabinogi"):
    """3MLE(.mml, INI 형식): [Channel1] [Channel2] ... 섹션마다 한 채널. 음이 없는 채널은 뺀다(템포는 남긴다)."""
    sections = THREE_MLE_CHANNEL_RE.split(text)
    info = read_3mle_channel_info(text)
    parts = []
    for k in range(1, len(sections), 2):
        body = re.split(r"^\s*\[", sections[k + 1], maxsplit=1, flags=re.M)[0]
        parts += [(int(sections[k]), code) for code in _clean_3mle_code(body)]
    skipped = []
    for i, (number, code) in enumerate(parts):    # 채널 하나를 못 읽는다고 파일 전체를 버리지 않는다
        try:
            _ChannelParser(code, i, rule, []).parse()
        except MmlError as e:
            skipped.append(("skipped-channel", number, str(e)))
            print("[경고] 3MLE [Channel%d]을 읽지 못해 뺐습니다: %s" % (number, str(e).split(": ", 1)[-1]), file=sys.stderr)
            parts[i] = (number, "")
    score, issues = parse_block("MML@" + ",".join(p for _, p in parts) + ";", rule)
    keep = [i for i, notes in enumerate(score.channels) if notes]
    if not keep:
        raise MmlError("3MLE 파일에서 음이 있는 채널을 찾지 못했습니다")
    found = [info.get(parts[i][0], (None, "")) for i in keep]
    return Score([score.channels[i] for i in keep], score.tempos, [name for _, name in found],
                 [target for target, _ in found], [score.lengths[i] for i in keep]), issues + skipped


def decode_project(data):
    """모비바드 에디터 프로젝트(.mmlproj.json). schema-rows-v2 압축이면 푼다."""
    def rows(value, schemas):
        if isinstance(value, list):
            return [rows(v, schemas) for v in value]
        if isinstance(value, dict):
            if set(value.keys()) == {"$s", "$r"} and isinstance(value["$r"], list):
                fields = schemas[int(value["$s"])]
                return [{f: rows(r[i] if i < len(r) else None, schemas) for i, f in enumerate(fields)} for r in value["$r"]]
            return {k: rows(v, schemas) for k, v in value.items()}
        return value
    if data.get("encoding") == "schema-rows-v2" and isinstance(data.get("schemas"), list):
        decoded = rows(data["data"], data["schemas"])
        decoded["format"] = data.get("format")
        decoded["version"] = data.get("version", 31)
        data = decoded
    if data.get("format") != "mml-piano-roll-project" or not isinstance(data.get("channels"), list):
        raise MmlError("모비바드 에디터 프로젝트 파일이 아닙니다")
    return data


def project_to_score(data):
    data = decode_project(data)
    channels, names, instruments = [], [], []
    for ch in data["channels"]:
        notes = []
        for n in ch.get("notes") or []:
            notes.append(Note(Fraction(str(n.get("startBeat", 0))) * CELLS_PER_BEAT,
                              Fraction(str(n.get("durationBeat", 0))) * CELLS_PER_BEAT,
                              int(n.get("pitch", 60)), int(n.get("volume", 8) if n.get("volume") is not None else 8),
                              bool(n.get("slur"))))
        notes.sort(key=lambda x: x.start)
        channels.append(notes)
        names.append(ch.get("name") or "")
        inst = None
        if int(ch.get("instrumentBank") or 0) == 0 and isinstance(ch.get("instrumentProgram"), int) and 0 <= ch["instrumentProgram"] < len(PRESET_NAMES):
            inst = list(INSTRUMENTS.keys())[[v[1] for v in INSTRUMENTS.values()].index(ch["instrumentProgram"])]
        instruments.append(inst or instrument_id(ch.get("instrument")))
    tempos = [(Fraction(str(t.get("beat", 0))) * CELLS_PER_BEAT, int(round(float(t.get("bpm", 120))))) for t in data.get("tempos") or []]
    return Score(channels, tempos, names, instruments)


def score_to_project(score, name=""):
    """Score → 모비바드 에디터 프로젝트(dict). 에디터 · Simple · Player에서 열 수 있다."""
    norm, _ = normalize(score)
    out_channels = []
    note_id = 1
    for i, ch in enumerate(norm.channels):
        inst = instrument_id(score.instrument(i)) or "piano"
        preset = INSTRUMENTS[inst][1]
        notes = []
        for n in ch:
            item = {"id": note_id, "pitch": n.pitch, "startBeat": round(n.start / CELLS_PER_BEAT, 9),
                    "durationBeat": round(n.dur / CELLS_PER_BEAT, 9), "volume": n.vol}
            if n.slur:
                item["slur"] = True
            notes.append(item)
            note_id += 1
        out_channels.append({"id": i + 1, "name": (score.names[i] if i < len(score.names) and score.names[i] else "Ch%d" % (i + 1)),
                             "visible": True, "muted": False, "instrument": PRESET_NAMES[preset], "instrumentProgram": preset,
                             "instrumentBank": 0, "instrumentExactPreset": True, "groupId": None, "notes": notes})
    tempos = [{"id": k + 1, "beat": round(c / CELLS_PER_BEAT, 9), "bpm": b, "fixed": k == 0} for k, (c, b) in enumerate(norm.tempos)]
    text, _ = write_score(score)
    return {"format": "mml-piano-roll-project", "version": 36, "projectName": name, "nextNoteId": note_id,
            "channelGroups": [], "channels": out_channels, "tempos": tempos, "timeSignatures": [], "timelineParts": [],
            "timelineMarkers": [], "midiDocuments": [], "audioClips": [], "sourceMml": text}


# ───────────────────────── 정리(쓰기 전 칸 맞추기) ─────────────────────────
def _fix_pair(d, g):
    """음 길이 d와 뒤 쉼표 g를 합은 그대로 두고 둘 다 쓸 수 있는 길이로 맞춘다."""
    total = d + g
    if is_writable(d) and d >= MIN_NOTE_CELLS and is_writable(g):
        return d, g
    best = None
    for nd in range(MIN_NOTE_CELLS, total + 1):
        if is_writable(nd) and is_writable(total - nd):
            key = (abs(nd - d), -nd)
            if best is None or key < best[0]:
                best = (key, nd)
    return (best[1], total - best[1]) if best else None    # 합이 5칸이면 어떻게 나눠도 못 쓴다


def normalize(score):
    """정수 칸 · 겹침 없음 · 쓸 수 있는 길이로 맞춘 새 Score와 조정 기록을 돌려준다."""
    rep = {"adjusted": 0, "dropped_overlap": 0, "dropped_pitch": 0, "merged_tie": 0}
    out = score.copy()
    for ci, ch in enumerate(out.channels):
        items = []
        for n in sorted(ch, key=lambda x: (x.start, -x.pitch)):
            if n.pitch < 12 or n.pitch > 127:
                rep["dropped_pitch"] += 1
                continue
            s, e = rnd(n.start), rnd(n.start + n.dur)
            if s != n.start or e != n.start + n.dur:
                rep["adjusted"] += 1
            items.append(Note(max(0, s), max(MIN_NOTE_CELLS, e - max(0, s)), n.pitch, max(0, min(15, n.vol)), n.slur))
        clean = []
        for n in items:
            if clean:
                p = clean[-1]
                if n.start - p.start < MIN_NOTE_CELLS:
                    rep["dropped_overlap"] += 1
                    continue
                if n.start < p.end:
                    p.dur = n.start - p.start
                    rep["adjusted"] += 1
                if n.slur and p.end == n.start and p.pitch == n.pitch:
                    p.dur += n.dur
                    rep["merged_tie"] += 1
                    continue
            clean.append(n)
        if clean and not is_writable(clean[0].start):     # 맨 앞 쉼표가 1 · 2 · 5칸
            first = clean[0]
            ns = next(c for c in range(first.start, first.start + 8) if is_writable(c))
            first.dur = max(MIN_NOTE_CELLS, first.end - ns)
            first.start = ns
            rep["adjusted"] += 1
        for k, n in enumerate(clean):
            if k + 1 == len(clean):
                if not is_writable(n.dur):
                    n.dur = next(c for c in range(n.dur, n.dur + 8) if is_writable(c))
                    rep["adjusted"] += 1
                break
            nxt = clean[k + 1]
            while True:
                fixed = _fix_pair(n.dur, nxt.start - n.end)
                if fixed is not None:
                    break
                nxt.start += 1                     # 다음 음을 1칸 미뤄서 다시 맞춘다
                nxt.dur = max(MIN_NOTE_CELLS, nxt.dur - 1)
                rep["adjusted"] += 1
            if fixed[0] != n.dur:
                rep["adjusted"] += 1
                n.dur = fixed[0]
        out.channels[ci] = clean
    tempos = {}
    for c, b in out.tempos:
        tempos[rnd(c)] = max(TEMPO_MIN, min(TEMPO_MAX, int(round(b))))
    out.tempos = sorted(tempos.items())
    if out.tempos[0][0] != 0:
        out.tempos.insert(0, (0, DEFAULT_TEMPO))
    out.lengths = []
    return out, rep


# ───────────────────────── MML 쓰기 ─────────────────────────
def _pieces_ok(bounds):
    return all(b - a >= MIN_NOTE_CELLS and is_writable(b - a) for a, b in zip(bounds, bounds[1:]))


def write_channel(notes, tempos, tmap, rep, optimize=True):
    """정리된 Note 목록 → 채널 MML 문자열. tempos: 이 채널에 쓸 템포 [(칸, BPM)] (첫 채널만)."""
    elems = []
    cur = 0
    for n in notes:
        if n.start > cur:
            elems.append(["r", cur, n.start, None])
        elems.append(["n", n.start, n.end, n])
        cur = n.end
    tpoints = list(tempos or [])
    if tpoints:
        last_t = tpoints[-1][0]
        if last_t > cur:
            elems.append(["r", cur, last_t, None])
            cur = last_t
    # 템포를 요소에 배정(요소 안쪽이면 쪼갠다. 쪼갠 조각을 쓸 수 없으면 가까운 곳으로 옮긴다)
    before = {}          # 요소 번호 → 요소 앞에 쓸 템포
    inside = {}          # 요소 번호 → [(칸, bpm)]
    trailing = []
    head = []
    for c, b in tpoints:
        if c == 0:
            head.append(b)
            continue
        placed = False
        for k, (kind, s, e, _) in enumerate(elems):
            if c == s:
                before.setdefault(k, []).append(b)
                placed = True
                break
            if s < c < e:
                pts = sorted([p for p, _ in inside.get(k, [])] + [c])
                if not _pieces_ok([s] + pts + [e]):
                    moved = None
                    for d in (1, -1, 2, -2, 3, -3, 4, -4, 5, -5):
                        cc = c + d
                        if s < cc < e:
                            pts2 = sorted([p for p, _ in inside.get(k, [])] + [cc])
                            if _pieces_ok([s] + pts2 + [e]):
                                moved = cc
                                break
                    rep["tempo_moved"] = rep.get("tempo_moved", 0) + 1
                    if moved is None:
                        before.setdefault(k, []).append(b)
                        placed = True
                        break
                    c = moved
                inside.setdefault(k, []).append((c, b))
                placed = True
                break
        if not placed:
            trailing.append(b)
    # 슬러 판정
    modes = []
    chain_start_pitch, chain_start_cell = None, None
    prev = None
    for n in notes:
        mode = "attack"
        if n.slur and prev is not None and prev.end == n.start and chain_start_pitch is not None:
            elapsed = tmap.seconds(n.start) - tmap.seconds(chain_start_cell)
            dur_s = tmap.seconds(n.end) - tmap.seconds(n.start)
            if prev.pitch % 12 == n.pitch % 12:
                rep["slur_broken"] = rep.get("slur_broken", 0) + 1      # 같은 음 이름은 타이가 되어 버린다
            elif not can_slur(chain_start_pitch, n.pitch):
                rep["slur_broken"] = rep.get("slur_broken", 0) + 1
            elif elapsed >= SUSTAIN_SECONDS or (SUSTAIN_SECONDS - elapsed) < dur_s / 2:
                rep["slur_3s"] = rep.get("slur_3s", 0) + 1
            else:
                mode = "slur"
        elif n.slur:
            rep["slur_broken"] = rep.get("slur_broken", 0) + 1
        if mode == "attack":
            chain_start_pitch, chain_start_cell = n.pitch, n.start
        modes.append(mode)
        prev = n
    # 토큰 만들기
    toks = []            # ("raw", 글자) | ("len", 앞글자, 길이토큰)
    for b in head:
        toks.append(("raw", "T%d" % b))
    octave, vol = DEFAULT_OCTAVE, DEFAULT_VOLUME
    ni = 0
    for k, (kind, s, e, n) in enumerate(elems):
        pts = sorted(inside.get(k, []))
        bounds = [s] + [p for p, _ in pts] + [e]
        tb = [None] + [bb for _, bb in pts]
        if kind == "r":
            for b in before.get(k, []):
                toks.append(("raw", "T%d" % b))
            for j in range(len(bounds) - 1):
                if tb[j] is not None:
                    toks.append(("raw", "T%d" % tb[j]))
                for a in plan_cells(bounds[j + 1] - bounds[j]):
                    toks.append(("len", "r", a))
            continue
        mode = modes[ni]
        ni += 1
        name = NAMES[n.pitch % 12]
        first = True
        if mode == "slur":
            toks.append(("raw", "&"))
            for b in before.get(k, []):
                toks.append(("raw", "T%d" % b))
        else:
            for b in before.get(k, []):
                toks.append(("raw", "T%d" % b))
            want = n.pitch // 12 - 1
            if want != octave:
                if optimize and abs(want - octave) == 1:
                    toks.append(("raw", ">" if want > octave else "<"))
                else:
                    toks.append(("raw", "O%d" % want))
                octave = want
            if n.vol != vol:
                toks.append(("raw", "V%d" % n.vol))
                vol = n.vol
        for j in range(len(bounds) - 1):
            for a in plan_cells(bounds[j + 1] - bounds[j]):
                if not first:
                    toks.append(("raw", "&"))
                    if tb[j] is not None and a == plan_cells(bounds[j + 1] - bounds[j])[0]:
                        toks.append(("raw", "T%d" % tb[j]))
                        tb[j] = None
                toks.append(("len", name, a))
                first = False
    for b in trailing:
        toks.append(("raw", "T%d" % b))
    # 기본 길이(L) 고르기: 게임 기본값은 L4
    ltext = "4"
    if optimize:
        counts = {}
        for t in toks:
            if t[0] == "len":
                counts[t[2]] = counts.get(t[2], 0) + 1
        best_save = counts.get("4", 0)
        for a, cnt in counts.items():
            save = cnt * len(a) - (1 + len(a))
            if save > best_save:
                best_save, ltext = save, a
    out = [] if ltext == "4" else ["L" + ltext]
    for t in toks:
        if t[0] == "raw":
            out.append(t[1])
        else:
            out.append(t[1] + ("" if t[2] == ltext else t[2]))
    return "".join(out)


def write_score(score, optimize=True, group=MAX_CHANNELS):
    """Score → MML 텍스트. 6채널을 넘으면 6채널씩 MML@...; 여러 줄(병렬 악보, 각 줄 첫 채널에 템포)."""
    norm, rep = normalize(score)
    tmap = TempoMap(norm.tempos)
    chans = norm.channels or [[]]
    lines = []
    texts = []
    for g in range(0, len(chans), group):
        parts = []
        for k, ch in enumerate(chans[g:g + group]):
            s = write_channel(ch, norm.tempos if k == 0 else None, tmap, rep, optimize)
            parts.append(s)
            texts.append(s)
        lines.append("MML@" + ",".join(parts) + ";")
    rep["chars"] = [len(t) for t in texts]
    return "\n".join(lines), rep


# ───────────────────────── 분석 · 점검 ─────────────────────────
def bar_beat(cell, time_sig=(4, 4)):
    num, den = time_sig
    bar_cells = Fraction(CELLS_PER_WHOLE * num, den)
    beat_cells = Fraction(CELLS_PER_WHOLE, den)
    cell = Fraction(cell)
    bar = int(cell // bar_cells)
    rem = cell - bar * bar_cells
    beat = rem / beat_cells + 1
    beat_text = str(int(beat)) if beat.denominator == 1 else ("%.3f" % float(beat)).rstrip("0")
    return "%d마디 %s박" % (bar + 1, beat_text)


def channel_stats(score, idx, tmap):
    notes = score.channels[idx]
    if not notes:
        return {"channel": idx + 1, "notes": 0}
    pitches = [n.pitch for n in notes]
    vols = [n.vol for n in notes]
    end = max(n.end for n in notes)
    return {"channel": idx + 1, "notes": len(notes), "slurred": sum(1 for n in notes if n.slur),
            "lowest": pitch_name(min(pitches)), "highest": pitch_name(max(pitches)),
            "volume": "V%d~V%d" % (min(vols), max(vols)), "end_seconds": round(tmap.seconds(end), 2)}


def check_text(text, instruments=None, max_chars=PAGE_CHARS, time_sig=(4, 4)):
    """MML 텍스트 점검. 결과: {"ok": bool, "errors": [...], "warnings": [...], "scores": [...]}"""
    result = {"ok": True, "errors": [], "warnings": [], "notes": [], "scores": []}
    blocks = extract_blocks(text)
    if not blocks:
        result["ok"] = False
        result["errors"].append("MML이 없습니다(MML@...; 형태가 필요합니다)")
        return result
    if len(blocks) > 1:
        result["notes"].append("MML@...; 덩어리 %d개: 페이지(이어서 연주) 또는 병렬 악보(동시에 연주)입니다" % len(blocks))
    for bi, block in enumerate(blocks):
        tag = "악보 %d: " % (bi + 1) if len(blocks) > 1 else ""
        if not re.match(r"^\s*MML\s*@", block, re.I):
            result["warnings"].append(tag + "MML@ 머리가 없습니다. 게임에 넣을 때는 MML@...; 형태로 붙여야 합니다")
        try:
            score, issues = parse_block(block)
        except MmlError as e:
            result["ok"] = False
            result["errors"].append(tag + str(e))
            continue
        body = re.sub(r"^\s*MML\s*@", "", block.strip(), flags=re.I).rstrip(";")
        raw_parts = body.split(",")
        if len(raw_parts) > MAX_CHANNELS:
            result["ok"] = False
            result["errors"].append(tag + "채널이 %d개입니다. 악보 한 장은 6채널까지입니다(병렬 악보는 6채널씩 두 줄로)" % len(raw_parts))
        for ci, p in enumerate(raw_parts):
            n = len(p.strip())
            if n > max_chars:
                result["ok"] = False
                result["errors"].append(tag + "채널 %d: %d자. 게임은 %d자를 넘는 부분을 잘라 버립니다 → split으로 페이지를 나누세요" % (ci + 1, n, max_chars))
        kinds = {}
        for kind, ci, detail in issues:
            kinds.setdefault(kind, []).append((ci, detail))
        if "length" in kinds:
            samples = ", ".join(sorted({d for _, d in kinds["length"]})[:8])
            result["warnings"].append(tag + "표준이 아닌 길이 %d곳(%s). 쓸 수 있는 길이: 1 2 4 8 16 32 64(점 하나, 64.은 안 됨), 셋잇단 3 6 12 24 48(점 없음)" % (len(kinds["length"]), samples))
        if "tempo-channel" in kinds:
            chs = sorted({c + 1 for c, _ in kinds["tempo-channel"]})
            result["notes"].append(tag + "첫 채널이 아닌 채널(%s)에 T가 있습니다. 곡 전체 템포로 적용되지만, 첫 채널에만 쓰는 것을 권장합니다" % ", ".join(map(str, chs)))
        if "space" in kinds:
            result["warnings"].append(tag + "MML 안에 공백이나 줄바꿈이 있습니다. 게임에 붙여넣기 전에 지우세요")
        # 두 규칙의 해석 차이
        try:
            std, _ = parse_block(block, "standard")
            diff = 0
            first = None
            for ci, (a, b) in enumerate(zip(score.channels, std.channels)):
                for x, y in zip(a, b):
                    if x.pitch != y.pitch or x.start != y.start:
                        diff += 1
                        if first is None:
                            first = (ci, x)
                if len(a) != len(b):
                    diff += abs(len(a) - len(b))
            if diff:
                where = "채널 %d %s" % (first[0] + 1, bar_beat(first[1].start, time_sig)) if first else ""
                result["warnings"].append(tag + "마비노기 규칙과 스탠다드 규칙의 해석이 다른 음 %d개(처음: %s). 게임은 마비노기 규칙으로 연주합니다. & 뒤 음의 옥타브를 확인하세요" % (diff, where))
        except MmlError:
            pass
        tmap = TempoMap(score.tempos)
        for ci, ch in enumerate(score.channels):
            inst = instrument_id(instruments[ci]) if instruments and ci < len(instruments) else None
            lo = INSTRUMENTS[inst][3] if inst else SOUND_MIN
            if inst in ("drum", "cymbals"):
                continue
            out = [n for n in ch if n.pitch < (lo or SOUND_MIN) or n.pitch > SOUND_MAX]
            if out:
                result["warnings"].append(tag + "채널 %d: 소리 범위(%s~E7) 밖의 음 %d개 → 게임에서는 같은 음 이름의 범위 안 음으로 납니다 (처음: %s %s)" % (
                    ci + 1, pitch_name(lo or SOUND_MIN), len(out), pitch_name(out[0].pitch), bar_beat(out[0].start, time_sig)))
            # 3초 넘는 슬러 묶음
            chain_start = None
            long_chains = 0
            for k, n in enumerate(ch):
                if not n.slur:
                    chain_start = n.start
                    continue
                if chain_start is not None and tmap.seconds(n.end) - tmap.seconds(chain_start) > SUSTAIN_SECONDS + 1e-6:
                    long_chains += 1
            if long_chains:
                result["warnings"].append(tag + "채널 %d: 슬러로 이은 묶음이 3초를 넘는 곳 %d개. 3초 뒤 소리가 끊깁니다" % (ci + 1, long_chains))
        lens = [l for l in score.lengths]
        if lens and max(lens) - min(lens) > 0 and any(score.channels):
            pass
        result["scores"].append({"channels": len(score.channels), "chars": [len(p.strip()) for p in raw_parts],
                                 "tempos": [(round(float(c) / CELLS_PER_BEAT, 3), b) for c, b in score.tempos][:20],
                                 "stats": [channel_stats(score, i, tmap) for i in range(len(score.channels))],
                                 "end_seconds": round(tmap.seconds(score.end()), 2)})
    return result


# ───────────────────────── 편집 ─────────────────────────
def channel_indices(score, spec):
    """"1,3" 같은 1부터 센 채널 목록 → 0부터 센 번호. 없으면 전부."""
    if not spec:
        return list(range(len(score.channels)))
    out = []
    for part in str(spec).split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-")
            out += list(range(int(a) - 1, int(b)))
        elif part:
            out.append(int(part) - 1)
    return [i for i in out if 0 <= i < len(score.channels)]


def transpose(score, semitones, channels=None):
    s = score.copy()
    for i in channel_indices(s, channels):
        for n in s.channels[i]:
            n.pitch += int(semitones)
    return s


def change_volume(score, set_to=None, add=None, scale=None, channels=None):
    s = score.copy()
    for i in channel_indices(s, channels):
        for n in s.channels[i]:
            v = n.vol
            if set_to is not None:
                v = set_to
            if scale is not None:
                v = v * scale
            if add is not None:
                v = v + add
            n.vol = max(0, min(15, int(round(v))))
    return s


def change_tempo(score, set_to=None, scale=None, add=None):
    s = score.copy()
    if set_to is not None:
        s.tempos = [(0, int(set_to))]
    else:
        s.tempos = [(c, max(TEMPO_MIN, min(TEMPO_MAX, int(round(b * (scale or 1) + (add or 0)))))) for c, b in s.tempos]
    return s


def parse_position(text, score, time_sig=(4, 4)):
    """"12"(박), "5:1"(5마디 1박), "30s"(초) → 칸."""
    t = str(text).strip()
    if t.endswith("s"):
        secs = float(t[:-1])
        return TempoMap(score.tempos).cell_after(0, secs)
    if ":" in t:
        bar, beat = t.split(":")
        num, den = time_sig
        return Fraction(CELLS_PER_WHOLE * num, den) * (int(bar) - 1) + Fraction(CELLS_PER_WHOLE, den) * (Fraction(beat) - 1)
    return Fraction(t) * CELLS_PER_BEAT


def cut(score, start, end=None):
    """[start, end) 구간만 남긴다(칸). 걸친 음은 잘라 낸다. 템포는 시작 지점 값을 앞에 둔다."""
    end = score.end() if end is None else end
    s = score.copy()
    tmap = TempoMap(score.tempos)
    for i, ch in enumerate(s.channels):
        kept = []
        for n in ch:
            a, b = max(n.start, start), min(n.end, end)
            if b - a >= MIN_NOTE_CELLS:
                m = Note(a - start, b - a, n.pitch, n.vol, n.slur and n.start >= start)
                kept.append(m)
        s.channels[i] = kept
    s.tempos = [(0, tmap.bpm_at(start))] + [(c - start, b) for c, b in score.tempos if start < c < end]
    s.lengths = []
    return s


def pad_start(score, cells):
    s = score.copy()
    for ch in s.channels:
        _shift(ch, cells)
    s.tempos = [(0, s.tempos[0][1])] + [(c + cells, b) for c, b in s.tempos[1:]]
    s.lengths = [l + cells for l in s.lengths]
    return s


def trim_leading(score):
    starts = [ch[0].start for ch in score.channels if ch]
    if not starts:
        return score.copy(), 0
    lead = min(starts)
    return (cut(score, lead) if lead > 0 else score.copy()), lead


def select_channels(score, order):
    s = score.copy()
    idx = channel_indices(score, order)
    s.channels = [s.channels[i] for i in idx]
    s.names = [score.names[i] if i < len(score.names) else "" for i in idx]
    s.instruments = [score.instrument(i) for i in idx]
    s.lengths = [score.lengths[i] for i in idx if i < len(score.lengths)]
    return s


def concat(scores):
    """페이지(따로 연주하는 악보)들을 하나로 잇는다."""
    out = Score([], [(0, scores[0].tempos[0][1])])
    offset = Fraction(0)
    width = max(len(s.channels) for s in scores)
    out.channels = [[] for _ in range(width)]
    tempos = {}
    for s in scores:
        for c, b in s.tempos:
            tempos[offset + c] = b
        for i, ch in enumerate(s.channels):
            out.channels[i] += [Note(n.start + offset, n.dur, n.pitch, n.vol, n.slur) for n in ch]
        offset += s.end()
    merged = []
    for c, b in sorted(tempos.items()):
        if not merged or merged[-1][1] != b:     # 페이지 앞에 다시 적은 같은 템포는 뺀다
            merged.append((c, b))
    out.tempos = merged
    out.names, out.instruments = list(scores[0].names), list(scores[0].instruments)
    return out


def join_parallel(scores):
    """병렬 악보 A · B(각 6채널)를 채널이 12개인 한 Score로."""
    out = Score([], list(scores[0].tempos))
    for s in scores:
        out.channels += [list(ch) for ch in s.channels] + [[] for _ in range(MAX_CHANNELS - len(s.channels))] if s is not scores[-1] else [list(ch) for ch in s.channels]
    return out


def quantize(score, grid=3, channels=None):
    """시작과 끝을 grid칸 격자에 맞춘다. grid: 3=64분, 6=32분, 12=16분, 4=셋잇단 32분(L48), 8=셋잇단 16분(L24)."""
    s = score.copy()
    for i in channel_indices(s, channels):
        for n in s.channels[i]:
            a = rnd(Fraction(n.start) / grid) * grid
            b = rnd(Fraction(n.end) / grid) * grid
            n.start, n.dur = a, max(grid, b - a)
    s.tempos = [(rnd(Fraction(c) / grid) * grid, b) for c, b in s.tempos]
    return s


def simplify(score, tempo_threshold=None, volume_delta=None, fill_rests=None):
    """템포 간소화(직전과 차이가 임계값 이하인 변화 생략) · 볼륨 간소화(변화량 이하 생략, 채널 최저 · 최고 보존) · 짧은 쉼표 채우기(칸)."""
    s = score.copy()
    if tempo_threshold is not None:
        kept = [s.tempos[0]]
        for c, b in s.tempos[1:]:
            if abs(b - kept[-1][1]) > tempo_threshold:
                kept.append((c, b))
        s.tempos = kept
    for ch in s.channels:
        if volume_delta is not None and ch:
            lo, hi = min(n.vol for n in ch), max(n.vol for n in ch)
            cur = None
            for n in ch:
                if cur and n.vol and n.vol not in (lo, hi) and abs(n.vol - cur) <= volume_delta:
                    n.vol = cur
                cur = n.vol
        if fill_rests:
            for a, b in zip(ch, ch[1:]):
                gap = b.start - a.end
                if 0 < gap <= fill_rests:
                    a.dur += gap
    return s


def set_legato(score, channels=None, on=True):
    """이어 붙은 음을 슬러로(on) 또는 슬러를 모두 끊기(off). 쓸 때 규칙(같은 옥타브 구역, 3초)에 맞지 않는 곳은 자동으로 새로 친다."""
    s = score.copy()
    for i in channel_indices(s, channels):
        prev = None
        for n in s.channels[i]:
            if not on:
                n.slur = False
            elif prev is not None and prev.end == n.start and prev.pitch % 12 != n.pitch % 12:
                n.slur = True
            prev = n
    return s


def drum_simplify(score, channels):
    """북 · 심벌즈 채널: 음높이가 소리를 바꾸지 않으므로 모두 O2 C로 바꿔 옥타브 코드를 없앤다."""
    s = score.copy()
    for i in channel_indices(s, channels):
        for n in s.channels[i]:
            n.pitch = 36
            n.slur = False
    return s


def split_pages(score, max_chars=PAGE_CHARS, group=MAX_CHANNELS):
    """채널당 max_chars 이하가 되도록 모든 채널을 같은 지점에서 잘라 페이지 목록을 만든다."""
    norm, _ = normalize(score)
    end = norm.end()
    def fits(sub):
        _, rep = write_score(sub, group=group)
        return max(rep["chars"] or [0]) <= max_chars
    if fits(norm):
        return [norm]
    cands = set()
    for ch in norm.channels:
        for n in ch:
            cands.add(n.start)
            cands.add(n.end)
    def valid(c):
        for ch in norm.channels:
            for n in ch:
                if n.start < c < n.end or (n.start == c and n.slur):
                    return False
        return True
    def common_rest(c):
        # 모든 채널이 c에서 쉼표로 들어간다(c에서 시작하는 음이 없고, 어떤 채널은 c에서 음이 끝난다).
        # 쉼표가 다음 페이지 앞에 남으므로 페이지를 다시 이어도 길이가 같다.
        starts = any(n.start == c for ch in norm.channels for n in ch)
        ends = any(n.end == c for ch in norm.channels for n in ch)
        return ends and not starts
    cands = sorted(c for c in cands if 0 < c < end and valid(c))
    pages = []
    a = 0
    while True:
        rest = cut(norm, a, end)
        if fits(rest):
            pages.append(rest)
            break
        pool = [c for c in cands if c > a]
        lo, hi, best = 0, len(pool) - 1, None
        while lo <= hi:
            mid = (lo + hi) // 2
            if fits(cut(norm, a, pool[mid])):
                best, lo = mid, mid + 1
            else:
                hi = mid - 1
        if best is None:
            raise MmlError("한 페이지에 담을 수 없는 구간이 있습니다(%s). 최적화나 채널 줄이기가 필요합니다" % bar_beat(a))
        c = pool[best]
        span = c - a
        for k in range(best, -1, -1):
            if pool[k] - a < span * 3 / 4:
                break
            if common_rest(pool[k]):
                c = pool[k]
                break
        pages.append(cut(norm, a, c))
        a = c
    return pages


# ───────────────────────── MIDI ─────────────────────────
def _vlq(data, p):
    v = 0
    while True:
        b = data[p]
        p += 1
        v = (v << 7) | (b & 0x7F)
        if not b & 0x80:
            return v, p


def read_midi(data):
    """표준 MIDI(.mid/.midi/.kar) → {"ppq", "notes":[...], "tempos":[(tick, bpm)], "time_sig", "track_names"}"""
    start = data.find(b"MThd")
    if start < 0:
        raise MmlError("MIDI 파일이 아닙니다(MThd 없음)")
    data = data[start:]
    hlen = struct.unpack(">I", data[4:8])[0]
    fmt, ntrk, div = struct.unpack(">HHH", data[8:14])
    if div & 0x8000:
        raise MmlError("SMPTE 시간 단위 MIDI는 지원하지 않습니다")
    p = 8 + hlen
    events = []
    names = {}
    seq = 0
    max_tick = 0
    for t in range(ntrk):
        q = data.find(b"MTrk", p)
        if q < 0:
            break
        length = struct.unpack(">I", data[q + 4:q + 8])[0]
        p = q + 8
        end = min(len(data), p + length)
        tick = 0
        rs = None
        while p < end:
            delta, p = _vlq(data, p)
            tick += delta
            st = data[p]
            if st == 0xFF:
                typ = data[p + 1]
                ln, p2 = _vlq(data, p + 2)
                payload = data[p2:p2 + ln]
                p = p2 + ln
                if typ == 0x2F:
                    break
                if typ == 0x03 and t not in names:
                    names[t] = payload.decode("utf-8", "replace").strip()
                events.append((tick, seq, t, "meta", typ, payload))
            elif st in (0xF0, 0xF7):
                ln, p2 = _vlq(data, p + 1)
                p = p2 + ln
            else:
                if st & 0x80:
                    rs = st
                    p += 1
                elif rs is None:
                    raise MmlError("MIDI 데이터가 손상되었습니다")
                kind, ch = rs & 0xF0, rs & 0x0F
                nb = 1 if kind in (0xC0, 0xD0) else 2
                d = data[p:p + nb]
                p += nb
                events.append((tick, seq, t, "ch", kind, (ch, bytes(d))))
            seq += 1
            max_tick = max(max_tick, tick)
        p = end
    events.sort(key=lambda e: (e[0], e[1]))
    program = [0] * 16
    cc7 = [None] * 16
    cc11 = [None] * 16
    open_notes = {}
    notes, tempos = [], []
    time_sig = None
    for tick, _, t, kind, sub, payload in events:
        if kind == "meta":
            if sub == 0x51 and len(payload) >= 3:
                us = (payload[0] << 16) | (payload[1] << 8) | payload[2]
                if us > 0:
                    tempos.append((tick, 60000000.0 / us))
            elif sub == 0x58 and time_sig is None and len(payload) >= 2:
                time_sig = (payload[0], 2 ** payload[1])
            continue
        ch, d = payload
        if sub == 0xC0:
            program[ch] = d[0]
        elif sub == 0xB0:
            if d[0] == 7:
                cc7[ch] = d[1]
            elif d[0] == 11:
                cc11[ch] = d[1]
        elif sub == 0x90 and d[1] > 0:
            vel = d[1] * ((cc7[ch] if cc7[ch] is not None else 127) / 127) * ((cc11[ch] if cc11[ch] is not None else 127) / 127)
            open_notes.setdefault((t, ch, d[0]), []).append((tick, vel, program[ch]))
        elif sub == 0x80 or (sub == 0x90 and d[1] == 0):
            stack = open_notes.get((t, ch, d[0]))
            if stack:
                st_tick, vel, prog = stack.pop(0)
                notes.append({"start": st_tick, "end": max(tick, st_tick + 1), "key": d[0], "velocity": vel,
                              "channel": ch, "program": prog, "track": t, "track_name": names.get(t, "")})
    for (t, ch, key), stack in open_notes.items():
        for st_tick, vel, prog in stack:
            notes.append({"start": st_tick, "end": max(max_tick, st_tick + 1), "key": key, "velocity": vel,
                          "channel": ch, "program": prog, "track": t, "track_name": names.get(t, "")})
    notes.sort(key=lambda n: (n["start"], -n["key"]))
    return {"ppq": div, "format": fmt, "notes": notes, "tempos": tempos, "time_sig": time_sig or (4, 4), "track_names": names}


def _snap(x, grid):
    if grid == "mixed":
        a = rnd(Fraction(x) / 3) * 3
        b = rnd(Fraction(x) / 4) * 4
        return a if abs(a - x) <= abs(b - x) else b
    return rnd(Fraction(x) / grid) * grid


def midi_inventory(midi):
    """MIDI 안의 트랙 · 채널 · 악기 목록(사용자에게 고르게 할 때)."""
    groups = {}
    for n in midi["notes"]:
        key = (n["track"] + 1, n["channel"] + 1)
        g = groups.setdefault(key, {"track": key[0], "channel": key[1], "name": n["track_name"], "notes": 0, "programs": {}, "low": 127, "high": 0})
        g["notes"] += 1
        g["programs"][n["program"]] = g["programs"].get(n["program"], 0) + 1
        g["low"], g["high"] = min(g["low"], n["key"]), max(g["high"], n["key"])
    out = []
    for g in sorted(groups.values(), key=lambda x: (x["track"], x["channel"])):
        prog = max(g["programs"], key=g["programs"].get)
        drum = g["channel"] == 10 or prog in PERC_PROGRAMS
        out.append({"track": g["track"], "channel": g["channel"], "name": g["name"], "notes": g["notes"],
                    "gm_program": prog + 1, "drum": drum,
                    "suggest": "북 · 심벌즈" if drum else INSTRUMENTS[PROGRAM_TO_INSTRUMENT[prog]][0],
                    "range": "%s~%s" % (pitch_name(g["low"]), pitch_name(g["high"]))})
    return out


def from_midi(data, channels=6, grid=3, drums=True, tracks=None, keep_lead=False):
    """MIDI → Score. 단순하고 예측 가능한 배치(위 음부터 채널 1). 결과 보고서도 돌려준다."""
    midi = read_midi(data)
    ppq = midi["ppq"]
    cell = lambda tick: Fraction(tick * CELLS_PER_BEAT, ppq)
    rep = {"input_notes": len(midi["notes"]), "dropped_no_channel": 0, "dropped_drum_other": 0, "dropped_low": 0}
    tempos = {}
    for tick, bpm in midi["tempos"]:
        tempos[_snap(cell(tick), grid)] = max(TEMPO_MIN, min(TEMPO_MAX, int(round(bpm))))
    if 0 not in tempos:
        tempos[0] = DEFAULT_TEMPO if not tempos else tempos[min(tempos)]
    tempo_list = []
    for c, b in sorted(tempos.items()):
        if not tempo_list or tempo_list[-1][1] != b:
            tempo_list.append((c, b))
    tmap = TempoMap(tempo_list)
    want_tracks = None
    if tracks:
        want_tracks = set()
        for part in str(tracks).split(","):
            want_tracks.add(int(part.strip()))
    melodic, skin, metal = [], [], []
    for n in midi["notes"]:
        if want_tracks and (n["track"] + 1) not in want_tracks:
            continue
        a = _snap(cell(n["start"]), grid)
        b = _snap(cell(n["end"]), grid)
        if b - a < MIN_NOTE_CELLS:
            b = a + (MIN_NOTE_CELLS if grid != "mixed" else 4)
        is_drum = n["channel"] == 9 or n["program"] in PERC_PROGRAMS
        if is_drum:
            if not drums:
                continue
            if n["channel"] == 9:
                key = n["key"]
                kind = "drum" if key in SKIN_KEYS else "cymbals" if key in METAL_KEYS else None
            else:
                kind = PERC_PROGRAMS[n["program"]]
                key = 49 if kind == "cymbals" else 41
            if kind is None:
                rep["dropped_drum_other"] += 1
                continue
            (skin if kind == "drum" else metal).append((a, b, drum_hit_volume(key, n["velocity"]), key))
            continue
        if n["key"] < 12:
            rep["dropped_low"] += 1
            continue
        melodic.append({"start": a, "end": b, "pitch": n["key"], "vol": velocity_to_volume(n["velocity"]), "program": n["program"], "name": n["track_name"], "track": n["track"]})
    # 같은 시작 · 같은 음 합치기
    uniq = {}
    for m in melodic:
        k = (m["start"], m["pitch"])
        if k in uniq:
            u = uniq[k]
            u["end"] = max(u["end"], m["end"])
            u["vol"] = max(u["vol"], m["vol"])
        else:
            uniq[k] = m
    melodic = sorted(uniq.values(), key=lambda m: (m["start"], -m["pitch"]))
    drum_lists = [("drum", skin), ("cymbals", metal)] if drums else []
    drum_lists = [(k, v) for k, v in drum_lists if v]
    budget = max(1, int(channels))
    while drum_lists and budget - len(drum_lists) < 1:
        rep["dropped_drum_channel"] = rep.get("dropped_drum_channel", 0) + len(drum_lists[-1][1])
        drum_lists.pop()
    nv = budget - len(drum_lists)
    voices = [[] for _ in range(nv)]
    release = [None] * nv
    i = 0
    while i < len(melodic):
        j = i
        while j < len(melodic) and melodic[j]["start"] == melodic[i]["start"]:
            j += 1
        start = melodic[i]["start"]
        used = set()
        for k in range(i, j):
            m = melodic[k]
            free = [v for v in range(nv) if v not in used and (not voices[v] or (start >= release[v] - 3 and start - voices[v][-1]["start"] >= MIN_NOTE_CELLS))]
            if not free:
                rep["dropped_no_channel"] += 1
                continue
            if k == i and 0 in free:
                v = 0
            else:
                pool = [x for x in free if x != 0] or free
                # 같은 원본 트랙이 이어지는 채널 → 빈 채널 → 음높이가 가까운 채널 순
                v = min(pool, key=lambda x: (0 if voices[x] and voices[x][-1]["track"] == m["track"] else 1 if not voices[x] else 2,
                                             abs(voices[x][-1]["pitch"] - m["pitch"]) if voices[x] else 0, x))
            if voices[v] and voices[v][-1]["end"] > start:
                voices[v][-1]["end"] = start
            voices[v].append(dict(m))
            release[v] = min(m["end"], tmap.cell_after(start, SUSTAIN_SECONDS))
            used.add(v)
        i = j
    score_channels, instruments, names = [], [], []
    for v, notes in enumerate(voices):
        score_channels.append([Note(m["start"], m["end"] - m["start"], m["pitch"], m["vol"]) for m in notes])
        progs = {}
        label = ""
        for m in notes:
            progs[m["program"]] = progs.get(m["program"], 0) + 1
            label = label or m["name"]
        if progs:
            top = max(progs, key=progs.get)
            inst = "violin" if VOCAL_NAME_RE.search(label or "") else PROGRAM_TO_INSTRUMENT[top]
        else:
            inst = None
        instruments.append(inst)
        names.append(label)
    for kind, hits in drum_lists:
        hits.sort()
        merged = []
        for a, b, vol, key in hits:
            if merged and merged[-1][0] == a:
                if vol > merged[-1][2]:
                    merged[-1] = (a, b, vol, key)
                continue
            merged.append((a, b, vol, key))
        notes = []
        for k, (a, b, vol, key) in enumerate(merged):
            nxt = merged[k + 1][0] if k + 1 < len(merged) else b
            e = min(b, nxt) if nxt > a else b
            notes.append(Note(a, max(MIN_NOTE_CELLS, e - a), 36, vol))
        score_channels.append(notes)
        instruments.append(kind)
        names.append(INSTRUMENTS[kind][0])
    score = Score(score_channels, tempo_list, names, instruments)
    if not keep_lead:
        score2, lead = trim_leading(score)
        score2.names, score2.instruments = names, instruments
        if lead:
            rep["trimmed_lead_seconds"] = round(tmap.seconds(lead), 2)
        score = score2
    rep["kept_notes"] = sum(len(c) for c in score.channels)
    rep["time_sig"] = midi["time_sig"]
    return score, rep


def write_midi(score, instruments=None):
    """Score → 표준 MIDI(형식 1, 480 PPQ) 바이트. instruments: 채널별 악기 id."""
    norm, _ = normalize(score)
    insts = [instrument_id(x) for x in (instruments or [])] or [instrument_id(x) for x in score.instruments]
    def vlq(v):
        out = [v & 0x7F]
        v >>= 7
        while v:
            out.insert(0, (v & 0x7F) | 0x80)
            v >>= 7
        return bytes(out)
    def track(evs):
        evs.sort(key=lambda e: (e[0], e[1]))
        body = b""
        last = 0
        for tick, _, payload in evs:
            body += vlq(tick - last) + payload
            last = tick
        body += vlq(0) + b"\xFF\x2F\x00"
        return b"MTrk" + struct.pack(">I", len(body)) + body
    tick = lambda c: int(c) * 10        # 48칸 = 480틱
    tempo_evs = [(0, 0, b"\xFF\x58\x04\x04\x02\x18\x08")]
    for c, b in norm.tempos:
        us = int(round(60000000 / b))
        tempo_evs.append((tick(c), 1, b"\xFF\x51\x03" + us.to_bytes(3, "big")))
    tracks = [track(tempo_evs)]
    mchan = 0
    for i, ch in enumerate(norm.channels):
        inst = insts[i] if i < len(insts) and insts[i] else "piano"
        evs = []
        if inst in DRUM_MIDI_KEY:
            c, key = 9, DRUM_MIDI_KEY[inst]
        else:
            if mchan == 9:
                mchan += 1
            c, key = min(mchan, 15), None
            mchan += 1
            evs.append((0, 0, bytes([0xC0 | c, INSTRUMENTS[inst][2] or 0])))
        name = (INSTRUMENTS[inst][0]).encode("utf-8")
        evs.append((0, -1, b"\xFF\x03" + vlq(len(name)) + name))
        for n in ch:
            if n.vol <= 0:
                continue                    # V0: 소리 없는 음(MIDI에는 소리 없는 note-on이 없다)
            k = key if key is not None else n.pitch
            evs.append((tick(n.start), 2, bytes([0x90 | c, k, volume_to_velocity(n.vol)])))
            evs.append((tick(n.end), 1, bytes([0x80 | c, k, 0])))
        tracks.append(track(evs))
    return b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks), 480) + b"".join(tracks)


# ───────────────────────── JSON (노트 목록) ─────────────────────────
def _num(x):
    x = Fraction(x)
    return int(x) if x.denominator == 1 else round(float(x), 4)


def score_to_json(score, time_sig=(4, 4)):
    tmap = TempoMap(score.tempos)
    return {
        "format": "mabimml-notes/1",
        "about": "start · len 단위는 칸(4분음표 = 48칸, 온음표 = 192칸). pitch는 MIDI 번호(O4 C = 60). vol은 V0~15. slur는 앞 음에서 새로 치지 않고 음높이만 바꾸는 음. name · at · sec는 읽기용이며 다시 읽을 때 pitch가 우선이다.",
        "cellsPerBeat": CELLS_PER_BEAT,
        "timeSignature": "%d/%d" % tuple(time_sig),
        "tempos": [{"cell": _num(c), "bpm": b, "at": bar_beat(c, time_sig)} for c, b in score.tempos],
        "channels": [{
            "channel": i + 1,
            "name": score.names[i] if i < len(score.names) else "",
            "instrument": score.instrument(i),
            "notes": [{"start": _num(n.start), "len": _num(n.dur), "pitch": n.pitch, "name": pitch_name(n.pitch), "vol": n.vol,
                       **({"slur": True} if n.slur else {}), "at": bar_beat(n.start, time_sig), "sec": round(tmap.seconds(n.start), 3)}
                      for n in ch]} for i, ch in enumerate(score.channels)],
    }


def score_from_json(data):
    if isinstance(data, str):
        data = json.loads(data)
    chans, names, insts = [], [], []
    for ch in data.get("channels", []):
        notes = []
        for n in ch.get("notes", []):
            pitch = n.get("pitch")
            if pitch is None:
                pitch = parse_pitch_name(n["name"])
            notes.append(Note(Fraction(str(n["start"])), Fraction(str(n.get("len", n.get("dur")))), int(pitch),
                              int(n.get("vol", DEFAULT_VOLUME)), bool(n.get("slur"))))
        notes.sort(key=lambda x: x.start)
        chans.append(notes)
        names.append(ch.get("name") or "")
        insts.append(instrument_id(ch.get("instrument")))
    tempos = [(Fraction(str(t["cell"])), int(t["bpm"])) for t in data.get("tempos", [])]
    return Score(chans, tempos, names, insts)


# ───────────────────────── 파일 읽기 ─────────────────────────
def _decode_text(data):
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode(_3mle_encoding(data.decode("latin-1")), "replace")


def load(path, rule="mabinogi"):
    """파일 → Score 목록(악보 한 장마다). MML 텍스트 · 3MLE · MMI · 에디터 프로젝트 · 노트 JSON · MIDI."""
    with open(path, "rb") as f:
        data = f.read()
    low = path.lower()
    if data[:4] == b"MThd" or low.endswith((".mid", ".midi", ".kar")) or (data[:4] == b"RIFF" and b"MThd" in data[:64]):
        return [from_midi(data)[0]]
    text = _decode_text(data)
    if low.endswith(".json"):
        obj = json.loads(text)
        if obj.get("format") == "mabimml-notes/1":
            return [score_from_json(obj)]
        return [project_to_score(obj)]
    if is_3mle_text(text):
        return [parse_3mle(text, rule)[0]]
    if is_mmi_text(text) or low.endswith(".mmi"):
        return [parse_mmi(text, rule)[0]]
    return [s for s, _ in parse_mml(text, rule)]


# ───────────────────────── 명령줄 ─────────────────────────
def _out(text, path):
    if path:
        mode = "wb" if isinstance(text, bytes) else "w"
        with open(path, mode, **({} if mode == "wb" else {"encoding": "utf-8", "newline": "\n"})) as f:
            f.write(text)
        print("# 저장: %s" % path)
    else:
        print(text)


def _report_write(rep):
    lines = []
    if rep.get("adjusted"):
        lines.append("길이를 쓸 수 있는 값으로 맞춘 곳 %d개" % rep["adjusted"])
    if rep.get("dropped_overlap"):
        lines.append("같은 채널에서 겹쳐 버린 음 %d개" % rep["dropped_overlap"])
    if rep.get("dropped_pitch"):
        lines.append("쓸 수 없는 음높이(O0 C 아래 등)라 버린 음 %d개" % rep["dropped_pitch"])
    if rep.get("slur_broken"):
        lines.append("규칙(같은 옥타브의 C~D# · E~B 구역)에 맞지 않아 새로 친 슬러 %d곳" % rep["slur_broken"])
    if rep.get("slur_3s"):
        lines.append("3초 제한 때문에 새로 친 슬러 %d곳" % rep["slur_3s"])
    if rep.get("tempo_moved"):
        lines.append("쓸 수 없는 길이 조각이 생겨 위치를 옮긴 템포 %d개" % rep["tempo_moved"])
    chars = rep.get("chars") or []
    if chars:
        over = [i + 1 for i, c in enumerate(chars) if c > PAGE_CHARS]
        lines.append("채널별 글자 수: %s%s" % (", ".join(map(str, chars)), " → %s 채널이 2,400자 초과, split 필요" % over if over else ""))
    for ln in lines:
        print("# " + ln)


def _load_args(a):
    scores = load(a.input, a.rule)
    if getattr(a, "parallel", False) and len(scores) >= 2:
        scores = [join_parallel(scores[:2])] + scores[2:]
    if getattr(a, "page", None):
        scores = [scores[a.page - 1]]
    if getattr(a, "instruments", None):
        for s in scores:
            s.instruments = [instrument_id(x) for x in a.instruments.split(",")]
    return scores


def _write_all(scores, a, optimize=True):
    texts = []
    total = {}
    for s in scores:
        t, rep = write_score(s, optimize=optimize)
        texts.append(t)
        for k, v in rep.items():
            if k == "chars":
                total.setdefault("chars", []).extend(v)
            else:
                total[k] = total.get(k, 0) + v
    _report_write(total)
    _out("\n".join(texts) + "\n", a.output)


def _time_sig(a):
    num, den = (getattr(a, "time", None) or "4/4").split("/")
    return int(num), int(den)


def cmd_check(a):
    with open(a.input, "rb") as f:
        text = _decode_text(f.read())
    if is_mmi_text(text) or is_3mle_text(text):
        text, _ = write_score(load(a.input)[0])
        print("# MMI/3MLE 파일을 MML로 바꿔서 점검합니다")
    res = check_text(text, a.instruments.split(",") if a.instruments else None, a.max_chars, _time_sig(a))
    print("결과: %s" % ("문제 없음" if res["ok"] and not res["warnings"] else "오류 있음" if not res["ok"] else "경고 있음"))
    for e in res["errors"]:
        print("[오류] " + e)
    for w in res["warnings"]:
        print("[경고] " + w)
    for n in res["notes"]:
        print("[참고] " + n)
    for i, s in enumerate(res["scores"]):
        print("악보 %d: %d채널, 길이 %.2f초, 글자 수 %s" % (i + 1, s["channels"], s["end_seconds"], s["chars"]))
    if a.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
    return 0 if res["ok"] else 1


def cmd_info(a):
    for si, s in enumerate(_load_args(a)):
        tmap = TempoMap(s.tempos)
        print("악보 %d: %d채널, 끝 %.2f초 (%s), 템포 %d개(시작 T%d)" % (si + 1, len(s.channels), tmap.seconds(s.end()), bar_beat(s.end(), _time_sig(a)), len(s.tempos), s.tempos[0][1]))
        text, rep = write_score(s)
        for i in range(len(s.channels)):
            st = channel_stats(s, i, tmap)
            inst = s.instrument(i)
            extra = "" if not st["notes"] else " %s~%s, %s, 슬러 %d, 끝 %.2f초" % (st["lowest"], st["highest"], st["volume"], st["slurred"], st["end_seconds"])
            print("  채널 %d%s: 음 %d개%s" % (i + 1, " (%s)" % INSTRUMENTS[inst][0] if inst in INSTRUMENTS else "", st["notes"], extra))
    return 0


def cmd_to_json(a):
    scores = _load_args(a)
    obj = score_to_json(scores[0], _time_sig(a)) if len(scores) == 1 else [score_to_json(s, _time_sig(a)) for s in scores]
    _out(json.dumps(obj, ensure_ascii=False, indent=1), a.output)
    return 0


def cmd_from_json(a):
    with open(a.input, encoding="utf-8-sig") as f:
        obj = json.load(f)
    scores = [score_from_json(o) for o in (obj if isinstance(obj, list) else [obj])]
    _write_all(scores, a)
    return 0


def cmd_rewrite(a):
    _write_all(_load_args(a), a, optimize=not a.plain)
    return 0


def cmd_transpose(a):
    _write_all([transpose(s, a.semitones + 12 * a.octaves, a.channels) for s in _load_args(a)], a)
    return 0


def cmd_volume(a):
    _write_all([change_volume(s, a.set, a.add, a.scale, a.channels) for s in _load_args(a)], a)
    return 0


def cmd_tempo(a):
    _write_all([change_tempo(s, a.set, a.scale, a.add) for s in _load_args(a)], a)
    return 0


def cmd_cut(a):
    out = []
    for s in _load_args(a):
        start = parse_position(a.start, s, _time_sig(a)) if a.start else 0
        end = parse_position(a.end, s, _time_sig(a)) if a.end else None
        out.append(cut(s, start, end))
    _write_all(out, a)
    return 0


def cmd_pad(a):
    _write_all([pad_start(s, Fraction(str(a.beats)) * CELLS_PER_BEAT) for s in _load_args(a)], a)
    return 0


def cmd_trim(a):
    _write_all([trim_leading(s)[0] for s in _load_args(a)], a)
    return 0


def cmd_channels(a):
    _write_all([select_channels(s, a.keep) for s in _load_args(a)], a)
    return 0


def cmd_simplify(a):
    _write_all([simplify(s, a.tempo_threshold, a.volume_delta, (Fraction(CELLS_PER_WHOLE, a.fill_rests) if a.fill_rests else None)) for s in _load_args(a)], a)
    return 0


def cmd_quantize(a):
    grid = {"64": 3, "32": 6, "16": 12, "8": 24, "48": 4, "24": 8}[str(a.grid)]
    _write_all([quantize(s, grid, a.channels) for s in _load_args(a)], a)
    return 0


def cmd_legato(a):
    _write_all([set_legato(s, a.channels, not a.off) for s in _load_args(a)], a)
    return 0


def cmd_drum(a):
    _write_all([drum_simplify(s, a.channels) for s in _load_args(a)], a)
    return 0


def cmd_split(a):
    scores = _load_args(a)
    texts = []
    for s in scores:
        pages = split_pages(s, a.max_chars)
        for k, p in enumerate(pages):
            t, rep = write_score(p)
            print("# 페이지 %d/%d: 채널별 글자 수 %s" % (k + 1, len(pages), rep["chars"]))
            texts.append(t)
    _out("\n".join(texts) + "\n", a.output)
    return 0


def cmd_concat(a):
    scores = _load_args(a)
    _write_all([concat(scores)], a)
    return 0


def cmd_midi_info(a):
    with open(a.input, "rb") as f:
        midi = read_midi(f.read())
    print("MIDI: 형식 %d, PPQ %d, 음 %d개, 템포 %d개, 박자 %d/%d" % (midi["format"], midi["ppq"], len(midi["notes"]), len(midi["tempos"]), *midi["time_sig"]))
    for g in midi_inventory(midi):
        print("  트랙 %d · MIDI 채널 %d %s: 음 %d개, %s, GM %d → %s" % (g["track"], g["channel"], ("(%s)" % g["name"]) if g["name"] else "", g["notes"], g["range"], g["gm_program"], g["suggest"]))
    return 0


def cmd_from_midi(a):
    with open(a.input, "rb") as f:
        data = f.read()
    grid = "mixed" if a.grid == "mixed" else {"64": 3, "32": 6, "16": 12}[str(a.grid)]
    score, rep = from_midi(data, a.channels, grid, not a.no_drums, a.tracks, a.keep_lead)
    print("# 음 %d개 중 %d개를 %d채널에 넣었습니다" % (rep["input_notes"], rep["kept_notes"], len(score.channels)))
    if rep["dropped_no_channel"]:
        print("# 채널이 모자라 버린 음 %d개 (--channels를 늘리거나 --tracks로 고르세요. 모비바드 Player가 더 정교하게 배치합니다)" % rep["dropped_no_channel"])
    if rep["dropped_drum_other"]:
        print("# 북 · 심벌즈로 바꿀 수 없는 타악기 음 %d개를 뺐습니다" % rep["dropped_drum_other"])
    if rep.get("trimmed_lead_seconds"):
        print("# 앞의 공백 %.2f초를 지웠습니다(--keep-lead로 유지)" % rep["trimmed_lead_seconds"])
    print("# 추천 악기: %s" % ", ".join("%d:%s" % (i + 1, INSTRUMENTS[x][0] if x in INSTRUMENTS else "-") for i, x in enumerate(score.instruments)))
    if a.json_output:
        with open(a.json_output, "w", encoding="utf-8") as f:
            json.dump(score_to_json(score, rep["time_sig"]), f, ensure_ascii=False, indent=1)
        print("# 노트 JSON 저장: %s" % a.json_output)
    _write_all([score], a)
    return 0


def cmd_to_midi(a):
    s = _load_args(a)
    score = concat(s) if len(s) > 1 and not a.parallel else s[0]
    _out(write_midi(score), a.output or os.path.splitext(a.input)[0] + ".mid")
    return 0


def cmd_to_project(a):
    s = _load_args(a)
    score = s[0] if len(s) == 1 else (join_parallel(s[:2]) if a.parallel else concat(s))
    proj = score_to_project(score, os.path.splitext(os.path.basename(a.input))[0])
    _out(json.dumps(proj, ensure_ascii=False), a.output or os.path.splitext(a.input)[0] + ".mmlproj.json")
    return 0


def cmd_selftest(a):
    ok = True
    def t(name, cond):
        nonlocal ok
        ok = ok and cond
        print("%s %s" % ("통과" if cond else "실패", name))
    s, _ = parse_block("MML@T120L8O4cdefgab>c4,O3L4ceg>c;")
    t("기본 파싱", len(s.channels) == 2 and s.channels[0][-1].pitch == 72 and s.channels[0][-1].dur == 48)
    s, _ = parse_block("MML@o4d+&e;")
    t("마비노기 슬러 창(D#4&e → E3)", s.channels[0][1].pitch == 52)
    s, _ = parse_block("MML@o4c&>c;")
    t("마비노기 타이(음 이름만)", len(s.channels[0]) == 1 and s.channels[0][0].dur == 96)
    s, _ = parse_block("MML@V10c&V5d e;")
    t("이음 도중 V 무시", s.channels[0][1].vol == 10 and s.channels[0][2].vol == 5)
    s, _ = parse_block("MML@l12ccc4;")
    t("셋잇단 길이", s.channels[0][1].start == 16 and s.channels[0][2].start == 32)
    s, _ = parse_3mle("[Settings]\n[Channel1]\n/*M 0  */  t300v100c4*2d\n/*M 1  */  8 // 끝\n[Channel2]\nr1\n[Channel3]\nl12e&r+4\n[Channel4]\no9>c\n[Channel5]\nMML@g,a;\n")
    t("3MLE 주석 · 연주 기호 · 템포", len(s.channels) == 4 and s.tempos[0][1] == 255 and [n.dur for n in s.channels[0]] == [48, 24]
      and s.channels[0][0].vol == 12 and s.channels[1][0].dur == 16)
    t("길이 조합(5/8음표)", plan_cells(120) == ["2", "8"])
    t("쓸 수 없는 길이", plan_cells(5) is None and plan_cells(7) is not None)
    src = "MML@T90V12O5e4&g4&b2r4O4a4,O3L8cdefgab>c<c;"
    s = parse_mml(src)[0][0]
    out, _ = write_score(s)
    s2 = parse_mml(out)[0][0]
    same = all([(n.start, n.dur, n.pitch, n.vol, n.slur) for n in a_] == [(n.start, n.dur, n.pitch, n.vol, n.slur) for n in b_] for a_, b_ in zip(s.channels, s2.channels))
    t("쓰기 → 다시 읽기 왕복: " + out, same)
    s = Score([[Note(0, 48, 60), Note(48, 48, 62, slur=True), Note(96, 48, 76, slur=True)]], [(0, 120)])
    out, rep = write_score(s)
    t("구역 밖 슬러는 새로 친다: " + out, out.count("&") == 1 and rep.get("slur_broken") == 1)
    s = Score([[Note(0, 192 * 4, 60)], []], [(0, 120), (96, 60)])
    out, _ = write_score(s)
    s2 = parse_mml(out)[0][0]
    t("음 중간의 템포: " + out, s2.tempos == [(0, 120), (96, 60)] and s2.channels[0][0].dur == 768)
    long = "MML@" + "L16" + "cdefgab>c<" * 400 + ";"
    pages = split_pages(parse_mml(long)[0][0])
    t("2,400자 분할(%d페이지)" % len(pages), len(pages) >= 2 and all(max(write_score(p)[1]["chars"]) <= PAGE_CHARS for p in pages))
    midi = write_midi(parse_mml("MML@T100L8cdeg,O3c2;")[0][0], ["violin", "drum"])
    back, rep = from_midi(midi, 2)
    t("MIDI 왕복", rep["kept_notes"] == 5 and back.tempos[0][1] == 100)
    proj = score_to_project(parse_mml("MML@T100cdeg;")[0][0])
    t("에디터 프로젝트 왕복", len(project_to_score(json.loads(json.dumps(proj))).channels[0]) == 4)
    print("모두 통과" if ok else "실패한 항목이 있습니다")
    return 0 if ok else 1


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    p = argparse.ArgumentParser(prog="mabimml.py", description="마비노기 MML 도구 v" + VERSION,
                                formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    sub = p.add_subparsers(dest="cmd")
    def add(name, fn, help_, inp=True):
        sp = sub.add_parser(name, help=help_, description=help_)
        if inp:
            sp.add_argument("input", help="입력 파일(MML 텍스트 · .mmi · 3MLE .mml · .mmlproj.json · 노트 .json · MIDI)")
            sp.add_argument("-o", "--output", help="결과 파일(없으면 화면에 출력)")
            sp.add_argument("--rule", default="mabinogi", choices=["mabinogi", "standard"], help="& 해석 규칙(기본: 마비노기 = 게임)")
            sp.add_argument("--parallel", action="store_true", help="MML@ 두 줄을 병렬 악보 A · B(동시에 연주)로 본다")
            sp.add_argument("--page", type=int, help="MML@ 여러 줄 중 이 번호만")
            sp.add_argument("--time", default="4/4", help="마디 계산용 박자(기본 4/4)")
            sp.add_argument("--instruments", help="채널별 악기(예: piano,violin,flute,drum). 범위 점검 · MIDI 저장에 쓴다")
        sp.set_defaults(fn=fn)
        return sp
    sp = add("check", cmd_check, "문법 · 게임 규칙 점검(오류가 있으면 종료 코드 1)")
    sp.add_argument("--max-chars", type=int, default=PAGE_CHARS)
    sp.add_argument("--json", action="store_true", help="결과를 JSON으로도 출력")
    add("info", cmd_info, "채널별 요약(음 수, 음역, 볼륨, 길이)")
    add("to-json", cmd_to_json, "노트 목록 JSON으로 풀기(편집용)")
    add("from-json", cmd_from_json, "노트 JSON → MML")
    sp = add("rewrite", cmd_rewrite, "MML을 규칙대로 다시 쓰기(정리 · 글자 수 줄이기)")
    sp.add_argument("--plain", action="store_true", help="L · < > 줄이기 없이")
    sp = add("transpose", cmd_transpose, "조 옮기기")
    sp.add_argument("--semitones", type=int, default=0)
    sp.add_argument("--octaves", type=int, default=0)
    sp.add_argument("--channels", help="채널 번호(1부터, 예: 1,2 또는 2-4). 없으면 전부")
    sp = add("volume", cmd_volume, "볼륨 바꾸기")
    sp.add_argument("--set", type=int)
    sp.add_argument("--add", type=int)
    sp.add_argument("--scale", type=float)
    sp.add_argument("--channels")
    sp = add("tempo", cmd_tempo, "템포 바꾸기")
    sp.add_argument("--set", type=int, help="곡 전체를 이 BPM 하나로")
    sp.add_argument("--scale", type=float, help="모든 템포에 곱하기(예: 1.1 = 10%% 빠르게)")
    sp.add_argument("--add", type=int)
    sp = add("cut", cmd_cut, "구간 잘라 내기. 위치: 박(12) · 마디:박(5:1) · 초(30s)")
    sp.add_argument("--start")
    sp.add_argument("--end")
    sp = add("pad", cmd_pad, "모든 채널 앞에 쉼표 넣기")
    sp.add_argument("--beats", required=True, help="박 수(4분음표 기준)")
    add("trim", cmd_trim, "모든 채널에 공통인 앞 공백 지우기")
    sp = add("channels", cmd_channels, "채널 고르기 · 순서 바꾸기")
    sp.add_argument("--keep", required=True, help="남길 채널 순서(예: 2,1,3)")
    sp = add("simplify", cmd_simplify, "템포 · 볼륨 간소화, 짧은 쉼표 채우기(소리가 조금 바뀜)")
    sp.add_argument("--tempo-threshold", type=int, help="직전 템포와 차이가 이 값 이하면 생략(모비바드 기본 4)")
    sp.add_argument("--volume-delta", type=int, help="볼륨 변화가 이 값 이하면 생략(모비바드 기본 1)")
    sp.add_argument("--fill-rests", type=int, help="이 음표(예: 32 = 32분쉼표) 이하의 쉼표를 앞 음으로 채움")
    sp = add("quantize", cmd_quantize, "격자에 맞추기")
    sp.add_argument("--grid", default="64", choices=["64", "32", "16", "8", "48", "24"], help="64 · 32 · 16 · 8분, 48 · 24 = 셋잇단 32 · 16분")
    sp.add_argument("--channels")
    sp = add("legato", cmd_legato, "이어 붙은 음을 슬러로(규칙에 맞는 곳만)")
    sp.add_argument("--channels")
    sp.add_argument("--off", action="store_true", help="슬러를 모두 끊기")
    sp = add("drum", cmd_drum, "북 · 심벌즈 채널 간소화(음높이를 O2 C로)")
    sp.add_argument("--channels", required=True)
    sp = add("split", cmd_split, "채널당 2,400자 이하 페이지로 나누기")
    sp.add_argument("--max-chars", type=int, default=PAGE_CHARS)
    add("concat", cmd_concat, "MML@ 여러 줄(페이지)을 한 곡으로 잇기")
    add("midi-info", cmd_midi_info, "MIDI의 트랙 · 채널 · 악기 목록")
    sp = add("from-midi", cmd_from_midi, "MIDI → MML")
    sp.add_argument("--channels", type=int, default=6, help="채널 수(기본 6, 12면 병렬 악보 두 줄)")
    sp.add_argument("--grid", default="64", choices=["64", "32", "16", "mixed"], help="mixed = 64분과 셋잇단 32분 중 가까운 쪽")
    sp.add_argument("--no-drums", action="store_true")
    sp.add_argument("--tracks", help="쓸 트랙 번호(1부터, 예: 1,3)")
    sp.add_argument("--keep-lead", action="store_true", help="앞 공백 유지")
    sp.add_argument("--json-output", help="노트 JSON도 저장")
    add("to-midi", cmd_to_midi, "MML → MIDI(--instruments로 악기 지정)")
    add("to-project", cmd_to_project, "MML → 모비바드 에디터 프로젝트(.mmlproj.json)")
    add("selftest", cmd_selftest, "동작 점검", inp=False)
    sub.add_parser("help", help="도움말")
    a = p.parse_args(argv)
    if not a.cmd or a.cmd == "help":
        p.print_help()
        return 0
    try:
        return a.fn(a)
    except (MmlError, ValueError) as e:
        print("[오류] %s" % e)
        return 1


if __name__ == "__main__":
    sys.exit(main())
