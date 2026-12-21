#!/usr/bin/env python3
"""MobiBard sound-alike toolkit: measure -> spec -> synthesize from scratch.

The goal is to build instrument samples that *sound like* a reference
instrument while containing none of the reference audio.

  analyze  reference.wav -> spec.json   (run privately, on the reference owner's PC)
  synth    spec.json     -> new.wav     (never opens any reference audio)
  compare  reference.wav new.wav        (numbers only, run privately)
  batch    analyze/synth/compare a whole folder

What a spec holds (and what it does not)
  * A few hundred rounded numbers per note: the pitch, inharmonicity,
    vibrato/tremolo rate and depth, and for each partial and each 1/3-octave
    noise band only six numbers: frequency, peak level, time to peak,
    first decay slope, knee time, second decay slope.
  * No waveform, no phase, no frame-by-frame data, no residual, no impulse
    response.  synth() draws its own random phases and its own white noise,
    so the output is a new performance of a parametric model, not a
    processed copy of the reference.

Requires: Python 3.9+, numpy, scipy.  soundfile is optional (OGG/FLAC input).
"""
import argparse
import glob
import json
import math
import os
import re
import sys

import numpy as np
from scipy.io import wavfile
from scipy.signal import find_peaks

SPEC_FORMAT = "mobibard-soundalike-spec/1"
SR = 44100
NOTE_RE = re.compile(r"(?<![A-Za-z])([A-Ga-g])([#sb]?)(-?\d)(?!\d)")
NOTE_BASE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
MODAL_HINTS = ("drum", "cymbal", "perc", "snare", "kick", "tom", "hat")

# ----------------------------------------------------------------- audio io


def load_audio(path):
    try:
        import soundfile as sf  # optional
        x, sr = sf.read(path, always_2d=True, dtype="float64")
        x = x.mean(axis=1)
    except ImportError:
        sr, x = wavfile.read(path)
        if x.dtype.kind == "i":
            x = x / float(np.iinfo(x.dtype).max + 1)
        elif x.dtype.kind == "u":
            x = (x.astype(np.float64) - 128.0) / 128.0
        x = np.asarray(x, dtype=np.float64)
        if x.ndim > 1:
            x = x.mean(axis=1)
    if sr != SR:
        from scipy.signal import resample_poly
        g = math.gcd(int(sr), SR)
        x = resample_poly(x, SR // g, int(sr) // g)
    return x


def save_wav(path, x):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    y = np.clip(x, -1.0, 1.0)
    wavfile.write(path, SR, (y * 32767.0).round().astype(np.int16))


# ----------------------------------------------------------------- helpers


def db(x, floor=1e-12):
    return 20.0 * np.log10(np.maximum(np.abs(x), floor))


def note_from_name(name):
    m = None
    for m in NOTE_RE.finditer(os.path.basename(name)):
        pass
    if not m:
        return None
    acc = {"#": 1, "s": 1, "b": -1}.get(m.group(2), 0)
    midi = 12 * (int(m.group(3)) + 1) + NOTE_BASE[m.group(1).upper()] + acc
    return midi


def midi_hz(m):
    return 440.0 * 2.0 ** ((m - 69) / 12.0)


def stft_mag(x, n, hop):
    win = np.hanning(n)
    pad = np.concatenate([np.zeros(n // 2), x, np.zeros(n)])
    frames = 1 + (len(pad) - n) // hop
    idx = np.arange(n)[None, :] + hop * np.arange(frames)[:, None]
    spec = np.fft.rfft(pad[idx] * win, axis=1)
    # amplitude of a steady sinusoid reads as its peak amplitude
    mag = np.abs(spec) * 2.0 / win.sum()
    times = np.arange(frames) * hop / SR
    return mag, times


def peak_interp(mag_row, k):
    """Parabolic interpolation around bin k (in dB); returns (bin, amp)."""
    if k <= 0 or k >= len(mag_row) - 1:
        return float(k), float(mag_row[k])
    a, b, c = db(mag_row[k - 1 : k + 2])
    den = a - 2 * b + c
    p = 0.5 * (a - c) / den if den != 0 else 0.0
    p = max(-0.5, min(0.5, p))
    return k + p, 10 ** ((b - 0.25 * (a - c) * p) / 20.0)


def smooth(y, w):
    if w <= 1:
        return y
    k = np.ones(w) / w
    return np.convolve(np.pad(y, (w // 2, w - 1 - w // 2), mode="edge"), k, mode="valid")


def fit_envelope(t, y_db, floor_db):
    """Reduce one amplitude track to (peak_db, t_peak, d1, knee, d2).

    y(t) ~ ramp to peak, then a two-slope linear decay in dB.
    Slopes are in dB/s (positive = decaying)."""
    ys = smooth(y_db, 3)
    # first moment within 1 dB of the maximum: a sustained note that keeps
    # creeping up must not get a slow attack
    ip = int(np.argmax(ys >= ys.max() - 1.0))
    peak = float(ys[ip])
    tp = float(t[ip])
    thr = max(floor_db + 6.0, peak - 72.0)
    end = ip
    while end + 1 < len(ys) and ys[end + 1] > thr:
        end += 1
    tt = t[ip : end + 1] - tp
    yy = ys[ip : end + 1]
    if len(tt) < 4:
        return peak, tp, 200.0, max(tt[-1] if len(tt) else 0.0, 0.0), 200.0
    best = None
    cands = np.unique(np.linspace(2, len(tt) - 2, min(48, len(tt) - 3)).astype(int))
    for ck in cands:
        tk = tt[ck]
        A = np.stack([np.ones_like(tt), -tt, -np.maximum(0.0, tt - tk)], axis=1)
        coef, *_ = np.linalg.lstsq(A, yy, rcond=None)
        sse = float(np.sum((A @ coef - yy) ** 2))
        if best is None or sse < best[0]:
            best = (sse, coef, tk)
    _, (p, d1, dd), tk = best
    d2 = d1 + dd
    # extrapolation past the measured end must keep decaying
    d1 = float(max(d1, -3.0))
    d2 = float(max(d2, 0.3))
    # keep the energy: the straight-line model rounds off short bursts, so
    # shift its level until it holds as much energy as the measured track
    seg = slice(0, end + 1)
    model = env_db(t[seg], p, tp, d1, tk, d2)
    e_meas = np.sum(10 ** (y_db[seg] / 10.0))
    e_model = np.sum(10 ** (model / 10.0))
    if e_meas > 0 and e_model > 0:
        p += float(np.clip(10 * np.log10(e_meas / e_model), -12.0, 12.0))
    return float(p), tp, d1, float(tk), d2


def env_db(t, peak, tp, d1, tk, d2):
    t = np.asarray(t, dtype=np.float64)
    out = np.empty_like(t)
    pre = t < tp
    if tp > 0:
        out[pre] = peak + 20.0 * np.log10(np.maximum(t[pre] / tp, 1e-6))
    u = np.maximum(t - tp, 0.0)
    post = ~pre
    out[post] = peak - d1 * np.minimum(u[post], tk) - d2 * np.maximum(u[post] - tk, 0.0)
    return out


def third_octave_centers():
    return [1000.0 * 2.0 ** (i / 3.0) for i in range(-14, 14)]  # ~40 Hz .. 16 kHz


# ----------------------------------------------------------------- analyze


def onset_trim(x):
    e = smooth(np.abs(x), 64)
    thr = e.max() * 10 ** (-40 / 20.0)
    i = int(np.argmax(e > thr))
    i = max(0, i - 32)
    return x[i:]


def measure_noise_bands(mag, times, exclude_mask, n):
    """Per 1/3-octave band, mean power per bin of the non-partial bins."""
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    bands = []
    for fc in third_octave_centers():
        lo, hi = fc * 2 ** (-1 / 6), fc * 2 ** (1 / 6)
        if hi > SR / 2 * 0.95:
            break
        sel = (freqs >= lo) & (freqs < hi)
        if sel.sum() < 1:
            continue
        m = mag[:, sel]
        keep = ~exclude_mask[:, sel]
        cnt = keep.sum(axis=1)
        pw = np.where(cnt > 0, (m**2 * keep).sum(axis=1) / np.maximum(cnt, 1), np.nan)
        bands.append((fc, pw))
    return bands


def analyze(path, mode=None, midi=None, max_partials=48):
    x = onset_trim(load_audio(path))
    name = os.path.basename(path)
    if mode is None:
        mode = "modal" if any(h in name.lower() for h in MODAL_HINTS) else "harmonic"
    if midi is None:
        midi = note_from_name(name)
    dur = len(x) / SR
    spec = {
        "format": SPEC_FORMAT,
        "source_name": name,
        "mode": mode,
        "sample_rate": SR,
        "duration_s": round(dur, 3),
    }
    if mode == "harmonic":
        spec.update(_analyze_harmonic(x, midi, max_partials))
    else:
        spec.update(_analyze_modal(x, max_partials))
    spec["numbers"] = count_numbers(spec)
    return spec


def _estimate_f0(mag, n, hint_hz):
    """Refine the pitch from harmonics 1..8 in the loudest early frames."""
    frame = mag[: max(4, len(mag) // 6)].mean(axis=0)
    df = SR / n
    if hint_hz is None:
        # harmonic product spectrum, 30 Hz .. 4 kHz
        hps = np.log(frame + 1e-12)
        for h in range(2, 6):
            dec = np.log(frame[::h] + 1e-12)
            hps[: len(dec)] += dec
        lo, hi = int(30 / df), int(4000 / df)
        hint_hz = (lo + int(np.argmax(hps[lo:hi]))) * df
    ests, wts = [], []
    for k in range(1, 9):
        c = hint_hz * k
        if c > SR / 2 * 0.9:
            break
        lo = int(c * 2 ** (-0.6 / 12) / df)
        hi = int(c * 2 ** (0.6 / 12) / df) + 1
        if hi - lo < 2:
            lo, hi = int(c / df) - 1, int(c / df) + 2
        b = lo + int(np.argmax(frame[lo:hi]))
        bi, a = peak_interp(frame, b)
        ests.append(bi * df / k)
        wts.append(a)
    wts = np.array(wts)
    if wts.sum() <= 0:
        return hint_hz
    return float(np.average(ests, weights=wts))


def _analyze_harmonic(x, midi, max_partials):
    hint = midi_hz(midi) if midi is not None else None
    # window of about 8 periods: enough to split harmonics, short enough to
    # catch fast plucked/struck attacks on high notes
    n = int(min(8192, max(1024, 2 ** math.ceil(math.log2(8 * SR / (hint or 200))))))
    hop = 128 if n <= 2048 else 256
    mag, times = stft_mag(x, n, hop)
    df = SR / n
    f0 = _estimate_f0(mag, n, hint)

    # inharmonicity: (f_k/k)^2 = f0^2 (1 + B k^2), grown harmonic by harmonic
    early = mag[2 : max(6, int(0.15 * SR / hop))].mean(axis=0)
    B = 0.0
    ks, fk = [], []
    k = 1
    floor_early = np.median(early) + 1e-12
    while k <= max_partials:
        pred = f0 * k * math.sqrt(1 + B * k * k)
        if pred > 16000:
            break
        w = max(2, int(0.25 * f0 / df))
        c = int(round(pred / df))
        lo, hi = max(1, c - w), min(len(early) - 2, c + w)
        b = lo + int(np.argmax(early[lo:hi]))
        bi, a = peak_interp(early, b)
        if a > 30 * floor_early:
            ks.append(k)
            fk.append(bi * df)
            if len(ks) >= 4:
                kk = np.array(ks, float)
                yy = (np.array(fk) / kk) ** 2
                A = np.stack([np.ones_like(kk), kk**2], axis=1)
                (c0, c1), *_ = np.linalg.lstsq(A, yy, rcond=None)
                if c0 > 0:
                    B = float(min(max(c1 / c0, 0.0), 5e-3))
        k += 1

    nyq_k = int(min(max_partials, 16000 / f0))
    track_f = []
    rows = np.arange(len(mag))
    amps = np.zeros((len(mag), nyq_k))
    freq_track = np.zeros(len(mag))
    excl = np.zeros_like(mag, dtype=bool)
    for k in range(1, nyq_k + 1):
        fk_hz = f0 * k * math.sqrt(1 + B * k * k)
        if fk_hz > 18000:
            nyq_k = k - 1
            amps = amps[:, :nyq_k]
            break
        c = int(round(fk_hz / df))
        w = max(2, int(0.2 * f0 / df))
        lo, hi = max(1, c - w), min(mag.shape[1] - 2, c + w)
        amps[:, k - 1] = mag[:, lo:hi].max(axis=1)
        excl[:, lo:hi + 1] = True
        track_f.append(fk_hz)
    # pitch track from the strongest of harmonics 1..4 (for vibrato / onset glide)
    strong = int(np.argmax(amps[: min(len(amps), 60), : min(4, nyq_k)].mean(axis=0)))
    ks_ = strong + 1
    fk_hz = track_f[strong]
    c = int(round(fk_hz / df))
    w = max(2, int(0.2 * f0 / df))
    for r in rows:
        lo, hi = max(1, c - w), min(mag.shape[1] - 2, c + w)
        b = lo + int(np.argmax(mag[r, lo:hi]))
        bi, _ = peak_interp(mag[r], b)
        freq_track[r] = bi * df / ks_ / math.sqrt(1 + B * ks_ * ks_)

    noise_floor = db(np.percentile(mag[:, 5:], 20)) if mag.size else -120
    partials = []
    for k in range(1, nyq_k + 1):
        y = db(amps[:, k - 1])
        pk, tp, d1, tk, d2 = fit_envelope(times, y, noise_floor)
        if pk < noise_floor + 10 or pk < -96:
            continue
        entry = {
            "k": k,
            "peak_db": round(pk, 1),
            "t_peak_ms": round(tp * 1000),
            "d1_db_s": round(d1, 2),
            "knee_ms": round(tk * 1000),
            "d2_db_s": round(d2, 2),
        }
        beat = _beating(times, y, (pk, tp, d1, tk, d2), noise_floor)
        if beat:
            entry.update(beat)
        partials.append(entry)

    # global modulation, measured where the note is loud enough
    tot = db(np.sqrt((amps**2).sum(axis=1)))
    live = tot > tot.max() - 30
    i0 = int(np.argmax(live))
    mod = _modulation(times, freq_track, tot, live, f0, i0)

    bands = measure_noise_bands(mag, times, excl, n)
    noise = _fit_bands(times, bands, noise_floor)
    return {
        "midi": midi,
        "f0_hz": round(f0, 3),
        "inharmonicity_B": float(f"{B:.3g}"),
        "modulation": mod,
        "partials": partials,
        "noise_bands": noise,
        "noise_fft": n,
    }


def _beating(times, y_db, fit, floor_db):
    """Slow periodic swell of one partial (two detuned strings, chorus).

    Returns {"beat_hz", "beat_ratio"}: the partial is rendered as two equal-
    pitched components, the second beat_hz higher and beat_ratio as loud."""
    model = env_db(times, *fit)
    live = (y_db > max(floor_db + 15, fit[0] - 45)) & (times > fit[1])
    idx = np.where(live)[0]
    hop_t = times[1] - times[0]
    if len(idx) < int(0.5 / hop_t):
        return None
    idx = np.arange(idx[0], idx[-1] + 1)
    r = smooth(y_db[idx] - model[idx], max(1, int(0.03 / hop_t)))
    r = r - r.mean()
    nfft = 1 << 15
    w = np.hanning(len(r))
    sp = np.abs(np.fft.rfft(r * w, nfft)) * 2 / w.sum()
    fr = np.fft.rfftfreq(nfft, hop_t)
    lo_hz = max(0.4, 1.5 / (len(r) * hop_t))
    band = (fr >= lo_hz) & (fr <= 12.0)
    if not band.any():
        return None
    j = int(np.argmax(np.where(band, sp, 0)))
    depth = sp[j] * 2  # dB peak-to-peak of the swell
    if depth < 1.5 or sp[j] < 3 * np.median(sp[band]):
        return None
    m = 10 ** (min(depth, 30) / 20.0)
    ratio = (m - 1) / (m + 1)
    return {"beat_hz": round(float(fr[j]), 2), "beat_ratio": round(float(ratio), 2)}


def _modulation(times, ftrack, tot_db, live, f0, i0):
    hop_t = times[1] - times[0]
    cents = 1200 * np.log2(np.maximum(ftrack, 1e-6) / f0)
    out = {"vibrato_hz": 0.0, "vibrato_cents": 0.0, "tremolo_hz": 0.0,
           "tremolo_db": 0.0, "onset_cents": 0.0, "onset_ms": 0}
    # onset glide: first 40 ms against the settled pitch
    settle = slice(i0 + int(0.15 / hop_t), i0 + int(0.6 / hop_t))
    base = np.median(cents[settle]) if cents[settle].size else 0.0
    first = cents[i0 : i0 + max(2, int(0.04 / hop_t))]
    if first.size:
        dev = float(np.median(first) - base)
        if abs(dev) > 8:
            # time for the deviation to fall to a third
            seg = np.abs(cents[i0 : i0 + int(0.4 / hop_t)] - base)
            j = int(np.argmax(seg < abs(dev) / 3)) if np.any(seg < abs(dev) / 3) else len(seg)
            out["onset_cents"] = round(dev, 1)
            out["onset_ms"] = int(round(j * hop_t * 1000))
    idx = np.where(live)[0]
    idx = idx[idx > i0 + int(0.15 / hop_t)]
    if len(idx) < int(0.6 / hop_t):
        return out
    seg_c = cents[idx] - np.polyval(np.polyfit(idx, cents[idx], 1), idx)
    seg_a = tot_db[idx] - np.polyval(np.polyfit(idx, tot_db[idx], 2), idx)
    for arr, kh, kd, scale in ((seg_c, "vibrato_hz", "vibrato_cents", 1.0),
                               (seg_a, "tremolo_hz", "tremolo_db", 1.0)):
        spec = np.abs(np.fft.rfft(arr * np.hanning(len(arr)), 8192))
        fr = np.fft.rfftfreq(8192, hop_t)
        band = (fr > 3.0) & (fr < 9.0)
        if not band.any():
            continue
        j = np.argmax(np.where(band, spec, 0))
        amp = spec[j] * 2 / np.hanning(len(arr)).sum() * scale
        noise = np.median(spec[band]) * 2 / np.hanning(len(arr)).sum()
        if amp > 3 * noise and amp > (3.0 if kd == "vibrato_cents" else 0.3):
            out[kh] = round(float(fr[j]), 2)
            out[kd] = round(float(amp), 2)
    return out


def _fit_bands(times, bands, floor_db):
    out = []
    for fc, pw in bands:
        y = 10 * np.log10(np.nan_to_num(pw, nan=1e-20) + 1e-20)
        pk, tp, d1, tk, d2 = fit_envelope(times, y, floor_db - 10)
        if pk < -110:
            continue
        out.append({
            "fc_hz": round(fc, 1),
            "peak_db": round(pk, 1),
            "t_peak_ms": round(tp * 1000),
            "d1_db_s": round(d1, 2),
            "knee_ms": round(tk * 1000),
            "d2_db_s": round(d2, 2),
        })
    return out


def _analyze_modal(x, max_modes):
    n, hop = 8192, 256
    mag, times = stft_mag(x, n, hop)
    df = SR / n
    early = mag[1 : max(4, int(0.08 * SR / hop))].max(axis=0)
    floor = np.percentile(early[5:], 50) + 1e-12
    pk, props = find_peaks(db(early), prominence=6.0, distance=3)
    pk = pk[(pk * df > 20) & (pk * df < 16000) & (early[pk] > 4 * floor)]
    pk = pk[np.argsort(early[pk])[::-1][:max_modes]]
    noise_floor = db(np.percentile(mag[:, 5:], 20))
    excl = np.zeros_like(mag, dtype=bool)
    modes = []
    glide = {"onset_cents": 0.0, "onset_ms": 0}
    for rank, b in enumerate(sorted(pk, key=lambda q: early[q], reverse=True)):
        lo, hi = max(1, b - 2), min(mag.shape[1] - 2, b + 3)
        y = db(mag[:, lo:hi].max(axis=1))
        excl[:, lo:hi] = True
        bi, _ = peak_interp(early, b)
        f = bi * df
        pkdb, tp, d1, tk, d2 = fit_envelope(times, y, noise_floor)
        if rank == 0:
            # pitch sag of the strongest mode: early frames vs 0.25 s later
            def fat(r):
                lo2, hi2 = max(1, b - 4), min(mag.shape[1] - 2, b + 5)
                bb = lo2 + int(np.argmax(mag[r, lo2:hi2]))
                return peak_interp(mag[r], bb)[0] * df
            r0, r1 = 2, min(len(mag) - 1, int(0.25 * SR / hop))
            dev = 1200 * math.log2(fat(r0) / max(fat(r1), 1e-6))
            if abs(dev) > 5:
                glide = {"onset_cents": round(dev, 1), "onset_ms": 120}
            f = fat(r1)
        modes.append({
            "f_hz": round(f, 2),
            "peak_db": round(pkdb, 1),
            "t_peak_ms": round(tp * 1000),
            "d1_db_s": round(d1, 2),
            "knee_ms": round(tk * 1000),
            "d2_db_s": round(d2, 2),
        })
    bands = measure_noise_bands(mag, times, excl, n)
    return {
        "modulation": {"vibrato_hz": 0.0, "vibrato_cents": 0.0, "tremolo_hz": 0.0,
                       "tremolo_db": 0.0, **glide},
        "partials": modes,
        "noise_bands": _fit_bands(times, bands, noise_floor),
        "noise_fft": n,
    }


def count_numbers(spec):
    c = 0
    for v in spec.values():
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            c += 1
        elif isinstance(v, dict):
            c += sum(isinstance(q, (int, float)) for q in v.values())
        elif isinstance(v, list):
            c += sum(sum(isinstance(q, (int, float)) for q in e.values()) for e in v)
    return c


# ----------------------------------------------------------------- synth


def synth(spec, seed=1, duration=None, tries=8):
    """Render a brand-new sample from a spec. Never reads reference audio.

    Random partial phases sometimes stack into a high peak; up to `tries`
    phase draws are rendered and the one with the lowest peak is kept."""
    best = None
    for i in range(tries):
        y = _render(spec, seed + 7919 * i, duration)
        pk = np.abs(y).max()
        if best is None or pk < best[0]:
            best = (pk, y)
        if pk <= 0.98:
            break
    pk, out = best
    if pk > 0.98:
        out = out * (0.98 / pk)
    return out


def _render(spec, seed, duration):
    if spec.get("format") != SPEC_FORMAT:
        raise ValueError("not a sound-alike spec")
    rng = np.random.default_rng(seed)
    dur = float(duration or spec["duration_s"])
    N = int(dur * SR)
    t = np.arange(N) / SR
    mod = spec.get("modulation", {})
    # pitch curve shared by every partial (cents)
    cents = np.zeros(N)
    if mod.get("onset_cents"):
        tau = max(mod.get("onset_ms", 30), 5) / 1000.0 / math.log(3.0)
        cents += mod["onset_cents"] * np.exp(-t / tau)
    if mod.get("vibrato_cents"):
        ramp = np.clip((t - 0.15) / 0.35, 0, 1)
        cents += ramp * mod["vibrato_cents"] * np.sin(2 * math.pi * mod["vibrato_hz"] * t + rng.uniform(0, 6.28))
    trem = np.zeros(N)
    if mod.get("tremolo_db"):
        ramp = np.clip((t - 0.15) / 0.35, 0, 1)
        trem = ramp * mod["tremolo_db"] * np.sin(2 * math.pi * mod["tremolo_hz"] * t + rng.uniform(0, 6.28))
    pitch = 2.0 ** (cents / 1200.0)

    out = np.zeros(N)
    harmonic = spec["mode"] == "harmonic"
    B = spec.get("inharmonicity_B", 0.0)
    for p in spec["partials"]:
        if harmonic:
            k = p["k"]
            f = spec["f0_hz"] * k * math.sqrt(1 + B * k * k)
        else:
            f = p["f_hz"]
        if f >= SR / 2 * 0.98:
            continue
        a = 10 ** ((env_db(t, p["peak_db"], p["t_peak_ms"] / 1000, p["d1_db_s"],
                           p["knee_ms"] / 1000, p["d2_db_s"]) + trem) / 20.0)
        # tiny per-partial wander keeps sustained tones from sounding frozen
        drift = 1 + 0.0004 * np.cumsum(rng.standard_normal(N)) / math.sqrt(SR)
        phase = 2 * math.pi * np.cumsum(f * pitch * drift) / SR + rng.uniform(0, 2 * math.pi)
        r = p.get("beat_ratio", 0.0)
        if r:
            # both strings start together (in phase) at the pluck or strike
            beat = 2 * math.pi * p["beat_hz"] * t
            out += a * (np.sin(phase) + r * np.sin(phase + beat)) / math.sqrt(1 + r * r)
        else:
            out += a * np.sin(phase)

    out += _synth_noise(spec, N, rng, spec["noise_fft"])
    # fade the tail so the sample ends at silence
    fade = min(int(0.05 * SR), N // 4)
    out[N - fade:] *= np.linspace(1, 0, fade) ** 2
    return out


def _synth_noise(spec, N, rng, n):
    bands = spec.get("noise_bands") or []
    if not bands:
        return np.zeros(N)
    hop = n // 4
    win = np.hanning(n)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    frames = N // hop + 4
    ft = np.arange(frames) * hop / SR
    fc = np.array([b["fc_hz"] for b in bands])
    lev = np.stack([env_db(ft, b["peak_db"], b["t_peak_ms"] / 1000, b["d1_db_s"],
                           b["knee_ms"] / 1000, b["d2_db_s"]) for b in bands], axis=1)
    out = np.zeros(frames * hop + n)
    # measured value = mean |X|^2 per bin, with |X| scaled by 2/sum(win)
    scale = win.sum() / 2.0
    lf = np.log(np.maximum(freqs, 1.0))
    lc = np.log(fc)
    # Hann analysis and synthesis at 75 % overlap: measured once with white
    # noise, the round trip reads 4.2 dB low without this factor.
    norm = np.sqrt((win**2).sum() / hop) / 10 ** (4.2 / 20.0)
    for i in range(frames):
        pdb = np.interp(lf, lc, lev[i], left=-200, right=-200)
        amp = np.sqrt(10 ** (pdb / 10.0)) * scale
        X = amp * (rng.standard_normal(len(freqs)) + 1j * rng.standard_normal(len(freqs))) / math.sqrt(2)
        X[0] = 0
        frame = np.fft.irfft(X, n) * win
        out[i * hop : i * hop + n] += frame / norm
    y = out[n // 2 : n // 2 + N]
    return y


# ----------------------------------------------------------------- compare


def compare(ref, new):
    a = onset_trim(load_audio(ref)) if isinstance(ref, str) else ref
    b = onset_trim(load_audio(new)) if isinstance(new, str) else new
    L = min(len(a), len(b))
    a, b = a[:L], b[:L]
    n, hop = 4096, 441
    ma, _ = stft_mag(a, n, hop)
    mb, _ = stft_mag(b, n, hop)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    # long-term spectrum on 1/6-octave bands over the first second
    sl = slice(0, min(len(ma), int(1.0 * SR / hop)))
    pa, pb = (ma[sl] ** 2).mean(0), (mb[sl] ** 2).mean(0)
    edges = 40 * 2 ** (np.arange(0, 54) / 6.0)
    da, dbb = [], []
    for lo, hi in zip(edges[:-1], edges[1:]):
        s = (freqs >= lo) & (freqs < hi)
        if s.sum() == 0 or hi > 18000:
            continue
        da.append(10 * np.log10(pa[s].mean() + 1e-20))
        dbb.append(10 * np.log10(pb[s].mean() + 1e-20))
    da, dbb = np.array(da), np.array(dbb)
    ok = da > da.max() - 45  # bands that are actually audible next to the loudest
    spec_err = float(np.sqrt(np.mean((da[ok] - dbb[ok]) ** 2)))
    # loudness envelope (10 ms RMS)
    fr = 441
    m = L // fr
    ea = db(np.sqrt((a[: m * fr].reshape(m, fr) ** 2).mean(1)))
    eb = db(np.sqrt((b[: m * fr].reshape(m, fr) ** 2).mean(1)))
    live = ea > ea.max() - 50
    env_err = float(np.sqrt(np.mean((ea[live] - eb[live]) ** 2)))
    # spectral shape over time: per 50 ms, 1/3-octave band dB, normalised per frame
    return {
        "spectrum_rms_db": round(spec_err, 2),
        "envelope_rms_db": round(env_err, 2),
        # loudness of the first 300 ms (RMS), not the sample peak: random
        # partial phases change the peak without changing what you hear
        "level_diff_db": round(float(db(np.sqrt(np.mean(b[: int(0.3 * SR)] ** 2)))
                                     - db(np.sqrt(np.mean(a[: int(0.3 * SR)] ** 2)))), 2),
        "correlation": round(float(np.corrcoef(a, b)[0, 1]), 4),
    }


# ----------------------------------------------------------------- cli


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("analyze", help="reference audio -> spec.json")
    a.add_argument("audio")
    a.add_argument("-o", "--out")
    a.add_argument("--mode", choices=["harmonic", "modal"])
    a.add_argument("--midi", type=int, help="pitch of the sample if the file name has none")
    s = sub.add_parser("synth", help="spec.json -> new wav")
    s.add_argument("spec")
    s.add_argument("-o", "--out")
    s.add_argument("--seed", type=int, default=1)
    s.add_argument("--duration", type=float)
    c = sub.add_parser("compare", help="numbers that say how close two files are")
    c.add_argument("ref")
    c.add_argument("new")
    b = sub.add_parser("batch", help="analyze + synth + compare every audio file in a folder")
    b.add_argument("ref_dir")
    b.add_argument("out_dir")
    b.add_argument("--seed", type=int, default=1)
    args = ap.parse_args(argv)

    if args.cmd == "analyze":
        spec = analyze(args.audio, args.mode, args.midi)
        out = args.out or os.path.splitext(args.audio)[0] + ".spec.json"
        with open(out, "w", encoding="utf-8") as fh:
            json.dump(spec, fh, ensure_ascii=False, indent=1)
        print(f"{out}: {spec['numbers']} numbers")
    elif args.cmd == "synth":
        with open(args.spec, encoding="utf-8") as fh:
            spec = json.load(fh)
        y = synth(spec, args.seed, args.duration)
        out = args.out or os.path.splitext(args.spec)[0].replace(".spec", "") + ".new.wav"
        save_wav(out, y)
        print(out)
    elif args.cmd == "compare":
        print(json.dumps(compare(args.ref, args.new), indent=1))
    elif args.cmd == "batch":
        # sub-folders too (e.g. Instruments/Piano/C4.wav)
        files = sorted(f for f in glob.glob(os.path.join(args.ref_dir, "**", "*"), recursive=True)
                       if f.lower().endswith((".wav", ".ogg", ".flac")))
        if not files:
            sys.exit(f"no .wav/.ogg/.flac files under {args.ref_dir}")
        print(f"{len(files)} files", flush=True)
        os.makedirs(os.path.join(args.out_dir, "spec"), exist_ok=True)
        os.makedirs(os.path.join(args.out_dir, "wav"), exist_ok=True)
        report = {}
        for f in files:
            rel = os.path.relpath(f, args.ref_dir)
            base = os.path.splitext(rel)[0].replace(os.sep, "_").replace("/", "_")
            spec = analyze(f)
            with open(os.path.join(args.out_dir, "spec", base + ".spec.json"), "w", encoding="utf-8") as fh:
                json.dump(spec, fh, ensure_ascii=False, indent=1)
            y = synth(spec, args.seed)
            outw = os.path.join(args.out_dir, "wav", base + ".wav")
            save_wav(outw, y)
            report[base] = {"numbers": spec["numbers"], **compare(f, outw)}
            print(base, report[base], flush=True)
        with open(os.path.join(args.out_dir, "report.json"), "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=1)


if __name__ == "__main__":
    main()
