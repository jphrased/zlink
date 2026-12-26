/**
 * Driver DNA: how the driver slows down and takes corners. Read-only over the recorded samples.
 *
 * The car doesn't report its brake pedal, so braking is read from road speed falling faster than lifting off alone makes
 * it fall. Checked on 13 real drives (Dec 13-25, 2026) by reading each drive twice, from every other frame:
 *  - the hardest second or so of a slowdown and how it is shared between its first and second half repeat well;
 *  - how often the pedal is eased and pressed again does not (the car sends 2 km/h steps about 4 times a second), so
 *    nothing here claims it.
 */
import { SPEED_STEP_FIX_KMH } from '../../crossCheck';
import type { Sample } from '../../types';

const G = 9.80665;
const HOLE_MS = 1000;
/**
 * The slope is taken over 1.6 s: with less, the car's 2 km/h steps show up as braking that isn't there. A slowdown starts
 * at 0.1 g because lifting off alone gives this car up to about 0.09: starting lower made every slowdown look late.
 */
const BRAKE = { windowMs: 1600, on: 0.1, peak: 0.18, dropKmh: 15, minMs: 1500 };
/** Lane changes turn the car by a few degrees and turn it back, so they never reach `deg`. */
const CORNER = { windowMs: 500, on: 0.08, peak: 0.15, minMs: 1500, kmh: 20, deg: 20, dip: 0.05 };
/** A reading that stood still this long and then jumped was late: when the speed fell isn't known. */
const LATE = { ms: 600, kmh: 6 };

export type HandlingSample = Pick<Sample, 't' | 'speed' | 'gLat' | 'v'>;
/** peak = hardest g; tail = share of the slowing done in the second half of its time (0.5 = even). */
export type DnaBrake = { at: number; from: number; to: number; peak: number; tail: number };
/** arcs = times the side force built up: 1 is one steady arc, 2 or more means it was let go and taken up again. */
export type DnaCorner = { at: number; dir: 'left' | 'right'; kmh: number; peak: number; arcs: number };

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** For every sample, the first and last index within half a window of it. */
function windows(s: { t: number }[], ms: number): [number, number][] {
  let a = 0, b = 0;
  return s.map((x) => {
    while (s[a].t < x.t - ms / 2) a++;
    while (b + 1 < s.length && s[b + 1].t <= x.t + ms / 2) b++;
    return [a, b];
  });
}

/** Stretches where `g` stays at `on` or more. One with a hole in the recording is left out. */
function stretches(s: { t: number }[], g: number[], on: number, minMs: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < s.length; i++) {
    if (g[i] < on) continue;
    const a = i;
    let hole = a > 0 && s[a].t - s[a - 1].t > HOLE_MS;
    while (i + 1 < s.length && g[i + 1] >= on) { if (s[i + 1].t - s[i].t > HOLE_MS) hole = true; i++; }
    if (i + 1 < s.length && s[i + 1].t - s[i].t > HOLE_MS) hole = true;
    if (!hole && s[i].t - s[a].t >= minMs) out.push([a, i]);
  }
  return out;
}

export function findBraking(s: HandlingSample[]): DnaBrake[] {
  const kmh = s.map((x) => x.speed + SPEED_STEP_FIX_KMH);
  const slowing = windows(s, BRAKE.windowMs).map(([a, b], i) => {
    if (b - a < 3) return 0;
    let mt = 0, mv = 0, tv = 0, tt = 0;
    for (let k = a; k <= b; k++) { mt += s[k].t - s[i].t; mv += kmh[k]; }
    mt /= b - a + 1; mv /= b - a + 1;
    for (let k = a; k <= b; k++) { const dt = s[k].t - s[i].t - mt; tv += dt * (kmh[k] - mv); tt += dt * dt; }
    return tt ? (-tv / tt) * 1000 / 3.6 / G : 0;
  });
  const out: DnaBrake[] = [];
  for (const [a, b] of stretches(s, slowing, BRAKE.on, BRAKE.minMs)) {
    const drop = kmh[a] - kmh[b], peak = Math.max(...slowing.slice(a, b + 1));
    if (drop < BRAKE.dropKmh || peak < BRAKE.peak) continue;
    let ok = s[a].v.spdGps == null, since = s[a].t; // GPS speed trails the car's by about a second
    for (let i = a + 1; i <= b && ok; i++) {
      if (s[i].v.spdGps != null) ok = false;
      if (kmh[i] === kmh[i - 1]) continue;
      if (Math.abs(kmh[i] - kmh[i - 1]) >= LATE.kmh && s[i].t - since > LATE.ms) ok = false;
      since = s[i].t;
    }
    if (!ok) continue;
    const mid = (s[a].t + s[b].t) / 2;
    let k = a; while (s[k + 1].t < mid) k++;
    const half = kmh[k] + ((kmh[k + 1] - kmh[k]) * (mid - s[k].t)) / (s[k + 1].t - s[k].t);
    out.push({ at: s[a].t, from: Math.round(kmh[a]), to: s[b].speed ? Math.round(kmh[b]) : 0, peak: r3(peak), tail: r3((half - kmh[b]) / drop) });
  }
  return out;
}

/** How often g builds up by more than `dip` after having eased by more than `dip`. */
function countArcs(g: number[], dip: number): number {
  let n = 1, rising = true, edge = g[0];
  for (const x of g) {
    if (rising) { if (x > edge) edge = x; else if (edge - x >= dip) { rising = false; edge = x; } }
    else if (x < edge) edge = x;
    else if (x - edge >= dip) { rising = true; edge = x; n++; }
  }
  return n;
}

/** Only for drives with trusted G (trends.ts trustedG): before that the recorded cornering G is wrong. */
export function findDnaCorners(s: HandlingSample[]): DnaCorner[] {
  const lat = windows(s, CORNER.windowMs).map(([a, b]) => { let sum = 0; for (let k = a; k <= b; k++) sum += s[k].gLat; return sum / (b - a + 1); });
  const out: DnaCorner[] = [];
  for (const side of [1, -1]) {
    const g = lat.map((x) => x * side);
    for (const [a, b] of stretches(s, g, CORNER.on, CORNER.minMs)) {
      const part = g.slice(a, b + 1), peak = Math.max(...part);
      if (peak < CORNER.peak) continue;
      let deg = 0, ok = true;
      for (let i = a; i <= b; i++) {
        // exactly 0 = no G reading (the phone was being handled)
        if (s[i].speed < CORNER.kmh || s[i].gLat === 0) { ok = false; break; }
        if (i > a) deg += (((g[i] * G) / ((s[i].speed + SPEED_STEP_FIX_KMH) / 3.6)) * (s[i].t - s[i - 1].t)) / 1000 * (180 / Math.PI);
      }
      if (!ok || deg < CORNER.deg) continue;
      const k = a + part.indexOf(peak);
      out.push({ at: s[a].t, dir: side > 0 ? 'right' : 'left', kmh: Math.round(s[k].speed + SPEED_STEP_FIX_KMH), peak: r3(peak), arcs: countArcs(part, CORNER.dip) });
    }
  }
  return out.sort((x, y) => x.at - y.at);
}
