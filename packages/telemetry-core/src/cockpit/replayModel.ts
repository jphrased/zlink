/**
 * Pure helpers shared by the landscape cockpit (live) and the landscape replay. No React, unit-tested
 * in test/cockpit.test.ts. Everything here reads recorded samples as they are: it never fills a gap
 * or invents a value, and it says when a reading is derived, stale or missing.
 */
import type { Sample } from '../types';
import { RECORDING_GAP_MS } from '../domain/trips/replay';
import { FS6R31A, rpmAt } from '../gearRatio';
import { asShiftMode, markerRpm, SHIFT_POINTS } from '../shiftPoints';

/** The segmented strip is linear from 0 to this. Jay's mockup scale; the published max engine speed is 6,800. */
export const RPM_SCALE_MAX = 7000;

/** Drives before this ran builds that recorded one generic target, 6,600, in every mode (PR 64 went out then). */
export const TABLE_SINCE = Date.UTC(2026, 11, 25, 0, 35);
/** The shift point to mark in a replay: the one Coach showed at that moment, else the locked one for the trip's mode and gear. */
export const replayShiftRpm = (s: Pick<Sample, 't' | 'gear' | 'v'>, mode: string): number =>
  (s.t >= TABLE_SINCE ? s.v.shiftTgt : undefined) ?? markerRpm(asShiftMode(mode), s.gear, SHIFT_POINTS);

export type StripSeg = { lit: boolean; zone: 'normal' | 'near' | 'over' };
/** Linear RPM strip: segment i covers ((i)…(i+1)) × max/n. `near` = the last 600 rpm before the target, `over` = past it. */
export function rpmStrip(rpm: number | null, n: number, target: number, max = RPM_SCALE_MAX): { segs: StripSeg[]; targetFrac: number; fillFrac: number } {
  const r = rpm == null || !isFinite(rpm) ? 0 : Math.max(0, rpm);
  const segs: StripSeg[] = [];
  for (let i = 0; i < n; i++) {
    const hi = ((i + 1) * max) / n;
    segs.push({ lit: r > 0 && hi - max / n / 2 <= r, zone: hi > target ? 'over' : hi > target - 600 ? 'near' : 'normal' });
  }
  return { segs, targetFrac: Math.min(1, target / max), fillFrac: Math.min(1, r / max) };
}

export type TachSeg = { lit: boolean; zone: 'normal' | 'near' | 'over'; ramp: number };
/**
 * Tapered tach (phone + Studio): n segments linear over 0…max. `near` = the last 1,500 rpm before the shift
 * target, with `ramp` 0→1 across it so the colour eases into the target; `over` = past the target.
 */
export function tachSegments(rpm: number | null, n: number, target: number, max = RPM_SCALE_MAX, nearSpan = 1500): TachSeg[] {
  const r = rpm == null || !isFinite(rpm) ? 0 : Math.max(0, rpm);
  const out: TachSeg[] = [];
  for (let i = 0; i < n; i++) {
    const mid = ((i + 0.5) * max) / n;
    const zone = mid > target ? 'over' : mid > target - nearSpan ? 'near' : 'normal';
    out.push({ lit: r > 0 && mid <= r, zone, ramp: zone === 'near' ? Math.max(0, Math.min(1, (mid - (target - nearSpan)) / nearSpan)) : zone === 'over' ? 1 : 0 });
  }
  return out;
}

/** Shift windows on the trip timeline: [start, lock] in ms epoch. ShiftLog.idx is the sample where the new gear locked. */
export type ShiftLike = { idx: number; from: number; to: number; ms?: number; mismatchPct?: number; slip?: boolean; quality?: string };
export type ShiftWindow = ShiftLike & { k: number; tStart: number; tLock: number };
export const DEFAULT_SHIFT_MS = 400;
export function shiftWindows(samples: Sample[], shifts: ShiftLike[] | undefined): ShiftWindow[] {
  if (!samples.length || !shifts?.length) return [];
  return shifts.filter((s) => samples[s.idx]).map((s, k) => {
    const tLock = samples[s.idx].t;
    return { ...s, k, tLock, tStart: tLock - Math.max(100, Math.min(3000, s.ms ?? DEFAULT_SHIFT_MS)) };
  });
}

export type GearView = { text: string; sub: string; kind: 'shifting' | 'gear' | 'unknown' };
/**
 * One gear answer for a trip time, used by the gear tile, the chart lane and the shift card so they never
 * disagree: inside a detected shift window → "4 → 3 · SHIFTING"; otherwise the recorded gear; "—" when the
 * gear isn't known (phone/watch-only trips, clutch in, no ratio match). N or R are never inferred here.
 */
export function gearView(t: number, sample: Sample | undefined, windows: ShiftWindow[], gearKnown = true): GearView {
  const w = windows.find((x) => t >= x.tStart && t < x.tLock);
  if (w) return { text: `${w.from} → ${w.to}`, sub: 'SHIFTING', kind: 'shifting' };
  if (!gearKnown || !sample || sample.gear == null) return { text: '—', sub: gearKnown ? 'NO RATIO MATCH' : 'NO GEAR SIGNAL', kind: 'unknown' };
  return { text: String(sample.gear), sub: '≈ RATIO', kind: 'gear' };
}

/** The shift whose window (plus a short tail) contains t: drives the drivetrain highlight. */
export function activeShift(t: number, windows: ShiftWindow[], tailMs = 600): ShiftWindow | null {
  return windows.find((x) => t >= x.tStart - 100 && t <= x.tLock + tailMs) ?? null;
}

/** Index of the last sample at or before ms epoch t. */
export function idxAtTime(samples: Sample[], t: number): number {
  let lo = 0, hi = samples.length - 1;
  if (hi < 0) return 0;
  if (t <= samples[0].t) return 0;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (samples[m].t <= t) lo = m; else hi = m - 1; }
  return lo;
}

export type RevMatch = { target: number; actual: number; diff: number; pct: number } | null;
/** Target = rpm the new gear needs at road speed at the lock sample (FS6R31A ratios); actual = recorded rpm there. */
export function revMatch(samples: Sample[], w: ShiftWindow, tireCircM: number): RevMatch {
  const s = samples[w.idx];
  if (!s || s.speed < 5 || !(w.to >= 1 && w.to <= FS6R31A.ratios.length)) return null;
  const target = rpmAt(w.to, s.speed, tireCircM);
  if (!isFinite(target) || target <= 0) return null;
  const actual = s.rpm;
  return { target: Math.round(target), actual: Math.round(actual), diff: Math.round(actual - target), pct: Math.round(((actual - target) / target) * 1000) / 10 };
}

export type BoostRecovery = { state: 'ok'; ms: number; threshold: number; tEnd: number } | { state: 'notReached'; threshold: number } | { state: 'noBoost' } | { state: 'gap' };
/**
 * Time from gear lock until boost is back to 90 % of what it was just before the shift (kPa). `noBoost` when
 * the car wasn't in boost before the shift (< 20 kPa), `notReached` when it never got there within 5 s,
 * `gap` when the recording has a hole (> 2 s) inside the window. Uses recorded samples only.
 */
export function boostRecovery(samples: Sample[], w: ShiftWindow, windowMs = 5000): BoostRecovery {
  const i0 = idxAtTime(samples, w.tStart);
  let pre = -Infinity;
  for (let i = i0; i >= 0 && samples[i0].t - samples[i].t <= 1000; i--) pre = Math.max(pre, samples[i].boost);
  if (!(pre >= 20)) return { state: 'noBoost' };
  const threshold = pre * 0.9;
  for (let i = w.idx; i < samples.length && samples[i].t - w.tLock <= windowMs; i++) {
    if (i > w.idx && samples[i].t - samples[i - 1].t > RECORDING_GAP_MS) return { state: 'gap' };
    if (samples[i].boost >= threshold) return { state: 'ok', ms: samples[i].t - w.tLock, threshold, tEnd: samples[i].t };
  }
  return { state: 'notReached', threshold };
}

/**
 * Event score for one shift (0–100). DERIVED, not measured: starts at 100 and takes off for rev-match error
 * (3 points per %), clutch slip (15) and a slow shift (1 point per 20 ms over 800 ms). Shown labelled as derived.
 */
export function shiftScore(w: Pick<ShiftLike, 'mismatchPct' | 'slip' | 'ms'>): number {
  let s = 100 - Math.min(60, Math.abs(w.mismatchPct ?? 0) * 3) - (w.slip ? 15 : 0) - Math.max(0, ((w.ms ?? 0) - 800) / 20);
  return Math.max(0, Math.min(100, Math.round(s)));
}

/** 'gap' = the cursor is inside a recording gap: the value shown is the last one before it, held, not live. */
export type ValueState = 'measured' | 'derived' | 'stale' | 'unavailable' | 'demo' | 'gap';
/** Freshness of one PID key at sample index i: ms since the last sample that carried a NEW reading for it. */
export function keyAge(samples: Sample[], i: number, key: string, lookback = 60): number | null {
  const s = samples[i];
  if (!s || s.v[key] == null) return null;
  if (!s.fresh) return 0; // recorded before v0.9: freshness unknown, treat as current
  for (let j = i; j >= 0 && i - j <= lookback; j--) if (samples[j].fresh?.includes(key)) return s.t - samples[j].t;
  return s.t - samples[Math.max(0, i - lookback)].t;
}
export function valueState(opts: { present: boolean; ageMs?: number | null; staleMs?: number; derived?: boolean; demo?: boolean; inGap?: boolean }): ValueState {
  if (!opts.present) return 'unavailable';
  if (opts.inGap) return 'gap'; // a held value is never shown as live, even on a demo trip
  if (opts.demo) return 'demo';
  if (opts.ageMs != null && opts.ageMs > (opts.staleMs ?? 1500)) return 'stale';
  return opts.derived ? 'derived' : 'measured';
}

/**
 * State of one replay readout tile at the cursor (time `t`, sample index `i`). Inside a recording gap every
 * tile says GAP, whatever its own age; otherwise age = the key's freshness plus how far the cursor is past
 * the sample. Boost is computed from every sample (MAP − baro), so it ages with the sample itself.
 */
export function replayTileState(samples: Sample[], i: number, key: string, o: { t: number; inGap: boolean; derived?: boolean; demo?: boolean; staleMs?: number }): ValueState {
  const smp = samples[i];
  if (!smp) return 'unavailable';
  const age = Math.max(0, o.t - smp.t);
  const sampleWide = key === 'boost';
  const present = sampleWide || smp.v[key] != null;
  const ageMs = sampleWide ? age : (keyAge(samples, i, key) ?? 0) + age;
  return valueState({ present, ageMs, staleMs: o.staleMs ?? 3000, derived: o.derived, demo: o.demo, inGap: o.inGap });
}

/** Recording gaps (> gapMs between samples) as [tFrom, tTo] in ms epoch. */
export function recordingGaps(samples: Sample[], gapMs = RECORDING_GAP_MS): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < samples.length; i++) if (samples[i].t - samples[i - 1].t > gapMs) out.push([samples[i - 1].t, samples[i].t]);
  return out;
}

/** Focus Shift: a timeline window around one shift (3 s before the clutch goes in, 5 s after lock), clamped to the trip. */
export function focusRange(samples: Sample[], w: ShiftWindow, beforeMs = 3000, afterMs = 5000): [number, number] {
  const t0 = samples[0]?.t ?? 0, t1 = samples[samples.length - 1]?.t ?? 0;
  return [Math.max(t0, w.tStart - beforeMs), Math.min(t1, w.tLock + afterMs)];
}

/** Can the centre stage show Wireframe + Map side by side and still keep the map and chart readable? */
export function canShowBoth(stageW: number, stageH: number): boolean {
  return stageW >= 520 && stageH >= 150;
}
