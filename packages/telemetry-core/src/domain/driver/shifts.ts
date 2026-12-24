/**
 * Driver DNA: what a finished drive says about the driver's upshifts, and who matched the revs on downshifts.
 * Read-only over the recorded samples. The gear is worked out again from raw rpm and road speed: the recorded gear
 * and drive mode of older trips are not reliable. Checked on 8 real drives (Dec 13-20, 2026).
 */
import { FS6R31A } from '../../gearRatio';
import type { Sample } from '../../types';

/** Bump when a rule below changes: every stored drive is then read again. */
export const DNA_VERSION = 1;

/**
 * The car reports speed in 2 km/h steps, rounded down: the true speed is about 0.955 km/h higher, with an effective
 * tire circumference of 2.0907 m (30,198 steady samples). Tires within about 3 % of that size still match a gear.
 */
const SPEED_OFFSET = 0.955, TIRE_CIRC_M = 2.0907;
const GEAR_TOL = 0.055, HOLD_MS = 600, BRIDGE_MS = 400, MAX_SHIFT_MS = 3000, MAX_HOLE_MS = 1000;
/** The baseline drives recorded a frame every ~140 ms around a shift. Anything quicker than FAST_MS is thinned to that. */
const BASE_MS = 140, FAST_MS = 85;
/** Below this the plate moves for idle control, so a rev-match can't be told apart. */
const REV_MATCH_KMH = 25;

export type DnaSample = Pick<Sample, 't' | 'speed' | 'rpm' | 'v'>;
/** Who raised the revs on a downshift: the car (throttle plate opened, foot off the gas), the driver's foot, nobody, or no plate reading. */
export type RevMatcher = 'car' | 'foot' | 'none' | 'unknown';
/** Per drive. 'driver' only when the driver's own blips are all there is: then, and only then, rev-matching can be coached. */
export type RevMatchBy = 'car' | 'driver' | 'unknown';
export type DnaShift = { at: number; from: number; to: number; ms: number; by?: RevMatcher };
export type DriveDna = { v: number; at: number; revMatchBy: RevMatchBy; shifts: DnaShift[] };

export function matchGear(kmh: number, rpm: number): number | null {
  if (kmh < 10 || rpm < 1000) return null;
  let best: number | null = null, err = GEAR_TOL;
  FS6R31A.ratios.forEach((ratio, i) => {
    const e = Math.abs(rpm / (((kmh + SPEED_OFFSET) / (TIRE_CIRC_M * 0.06)) * ratio * FS6R31A.final) - 1);
    if (e < err) { err = e; best = i + 1; }
  });
  return best;
}

/**
 * Coach records up to 25 frames a second, other drives about 7, and a shift seen more often measures shorter. Fast
 * stretches are thinned to the baseline rate, so both are timed the same way.
 */
export function toBaselineRate<T extends { t: number }>(s: T[]): T[] {
  const out: T[] = [];
  let due = -Infinity;
  s.forEach((x, i) => {
    const native = i ? x.t - s[i - 1].t : Infinity;
    if (native < FAST_MS && x.t < due) return;
    out.push(x);
    due = native < FAST_MS && x.t - due < BASE_MS ? due + BASE_MS : x.t + BASE_MS;
  });
  return out;
}

const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

/** The pedal (PID 49) rests while the plate (PID 11) opens: that is the car's own rev-match. */
function whoBlipped(s: DnaSample[], left: number, locked: number): RevMatcher {
  const w = s.slice(Math.max(0, left - 3), locked + 2);
  const read = (xs: DnaSample[], key: string) => xs.map((x) => x.v[key]).filter((n) => n != null);
  const pedal = read(w, 'pedal'), plate = read(w, 'throttle'), before = read(s.slice(Math.max(0, left - 12), left), 'throttle');
  if (!pedal.length) return 'unknown';
  if (Math.max(...pedal) - Math.min(...pedal) > 3) return 'foot';
  if (!plate.length || !before.length) return 'unknown';
  return Math.max(...plate) - median(before) >= 3 ? 'car' : 'none';
}

export function analyzeDriveDna(samples: DnaSample[]): DriveDna {
  const s = toBaselineRate(samples), gears = s.map((x) => matchGear(x.speed, x.rpm));
  // stretches locked in one gear, bridging a few unmatched frames
  const held: { gear: number; a: number; b: number }[] = [];
  for (let i = 0; i < s.length;) {
    const gear = gears[i];
    if (gear == null) { i++; continue; }
    let b = i;
    for (let j = i + 1; j < s.length && s[j].t - s[b].t < BRIDGE_MS; j++) if (gears[j] === gear) b = j;
    if (s[b].t - s[i].t >= HOLD_MS) held.push({ gear, a: i, b });
    i = b + 1;
  }
  const shifts: DnaShift[] = [];
  for (let k = 1; k < held.length; k++) {
    const p = held[k - 1], n = held[k], ms = s[n.a].t - s[p.b].t;
    if (p.gear === n.gear || ms > MAX_SHIFT_MS) continue;
    let hole = false;
    for (let j = p.b + 1; j <= n.a; j++) if (s[j].t - s[j - 1].t > MAX_HOLE_MS) hole = true;
    if (hole) continue;
    const x: DnaShift = { at: s[p.b].t, from: p.gear, to: n.gear, ms };
    if (n.gear < p.gear && s[n.a].speed >= REV_MATCH_KMH) x.by = whoBlipped(s, p.b, n.a);
    shifts.push(x);
  }
  const by = (b: RevMatcher) => shifts.some((x) => x.by === b);
  return { v: DNA_VERSION, at: samples[0]?.t ?? 0, revMatchBy: by('car') ? 'car' : by('foot') ? 'driver' : 'unknown', shifts };
}

// ---- across drives ----
export type DnaLevel = 'learning' | 'early' | 'solid';
export const DNA_EARLY = 20, DNA_SOLID = 40;
export const dnaLevel = (n: number): DnaLevel => (n < DNA_EARLY ? 'learning' : n < DNA_SOLID ? 'early' : 'solid');
export type UpshiftStat = {
  from: number; n: number; drives: number; level: DnaLevel;
  /** ms, null while learning. low..high is the middle half of the shifts; sure is the ± on typical (90 %). */
  typical: number | null; low: number | null; high: number | null; sure: number | null;
};
export type DriverDna = {
  drives: number; drivesWithUpshifts: number; firstAt: number | null; lastAt: number | null;
  upshifts: number; gears: UpshiftStat[];
  /** clean downshifts at 25 km/h or more, by who raised the revs */
  revMatch: Record<RevMatcher, number>;
};

const at = (sorted: number[], q: number) => {
  const p = Math.max(0, Math.min(sorted.length - 1, q * (sorted.length - 1))), i = Math.floor(p);
  return sorted[i] + (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]) * (p - i);
};

export function summarizeDna(drives: DriveDna[]): DriverDna {
  const ups = drives.map((d) => d.shifts.filter((x) => x.to === x.from + 1));
  const gears = [1, 2, 3, 4, 5].map((from): UpshiftStat => {
    const ms = ups.flat().filter((x) => x.from === from).map((x) => x.ms).sort((a, b) => a - b), n = ms.length, level = dnaLevel(n);
    const base = { from, n, drives: ups.filter((d) => d.some((x) => x.from === from)).length, level };
    if (level === 'learning') return { ...base, typical: null, low: null, high: null, sure: null };
    const w = 0.8225 / Math.sqrt(n); // 90 % range of a median, read off the sorted shifts themselves
    return { ...base, typical: at(ms, 0.5), low: at(ms, 0.25), high: at(ms, 0.75), sure: (at(ms, 0.5 + w) - at(ms, 0.5 - w)) / 2 };
  });
  const revMatch: DriverDna['revMatch'] = { car: 0, foot: 0, none: 0, unknown: 0 };
  for (const d of drives) for (const x of d.shifts) if (x.by) revMatch[x.by]++;
  const ats = drives.map((d) => d.at);
  return {
    drives: drives.length, drivesWithUpshifts: ups.filter((d) => d.length).length,
    firstAt: ats.length ? Math.min(...ats) : null, lastAt: ats.length ? Math.max(...ats) : null,
    upshifts: ups.flat().length, gears, revMatch,
  };
}
