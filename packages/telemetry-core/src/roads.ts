/**
 * Same road, driven again: finds the longest stretch two drives share, in the same direction, and compares the runs.
 * Tracks hold the route, so they stay on the device. What leaves this file for an AI (roadLines) has no position in it.
 */
import { roadSpeed, type Sample } from './types';

export const ROAD_VERSION = 1;
/** Shorter than a mile is a shared junction or car park exit, not "that road again". */
export const MIN_ROAD_M = 1609;
/** One track point per this many metres. */
const STEP_M = 25;
/** Phone GPS is a few metres off and lanes add a few more; the next parallel street is further away than this. */
const NEAR_M = 25, SAME_WAY_DEG = 40;
/** Points in a row that may miss (100 m: one poor fix, a lane split) before the stretch ends. */
const MAX_MISS = 4;
/** A run counts as the same stretch when it covers this much of it. */
const COVERS = 0.95;
const MOVING_KMH = 3;

/** One drive as points every STEP_M along the road. */
export type RoadTrack = {
  v: number; at: number;
  /** 1e-5 degrees (about 1 m) */
  lat: number[]; lon: number[];
  /** direction of travel, degrees */
  h: number[];
  /** time spent moving since the start, 0.1 s: a red light must not decide which run was quicker */
  m: number[];
  /** highest km/h and boost (kPa, null = engine not read) since the previous point */
  s: number[]; b: (number | null)[];
};

const RAD = Math.PI / 180, DEG_M = 6371000 * RAD;
const metres = (la1: number, lo1: number, la2: number, lo2: number) => Math.hypot(la1 - la2, (lo1 - lo2) * Math.cos(la1 * RAD)) * DEG_M;
const turn = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export function roadTrack(samples: Sample[]): RoadTrack {
  const out: RoadTrack = { v: ROAD_VERSION, at: samples[0]?.t ?? 0, lat: [], lon: [], h: [], m: [], s: [], b: [] };
  let moving = 0, top = 0, boost: number | null = null, next = 0;
  let fix: { la: number; lo: number; t: number; moving: number } | null = null;
  samples.forEach((p, i) => {
    const kmh = roadSpeed(p);
    if (i && kmh > MOVING_KMH) moving += Math.max(0, p.t - samples[i - 1].t);
    top = Math.max(top, kmh);
    if (p.rpm > 0) boost = Math.max(boost ?? -Infinity, p.boost);
    if (p.lat == null || p.lon == null || (p.lat === 0 && p.lon === 0)) return;
    if (!fix) { fix = { la: p.lat, lo: p.lon, t: p.t, moving }; return; }
    const d = metres(fix.la, fix.lo, p.lat, p.lon);
    if (d < 3) return; // the same fix repeated, or standing still
    if (d <= 150) { // further than that the GPS was gone: no made-up road in between
      const h = (Math.atan2((p.lon - fix.lo) * Math.cos(p.lat * RAD), p.lat - fix.la) / RAD + 360) % 360;
      for (; next < d; next += STEP_M) {
        const f = next / d;
        out.lat.push(Math.round((fix.la + (p.lat - fix.la) * f) * 1e5)); out.lon.push(Math.round((fix.lo + (p.lon - fix.lo) * f) * 1e5));
        out.h.push(Math.round(h)); out.m.push(Math.round((fix.moving + (moving - fix.moving) * f) / 100));
        out.s.push(Math.round(top)); out.b.push(boost == null ? null : Math.round(boost));
        top = kmh; boost = p.rpm > 0 ? p.boost : null;
      }
      next -= d;
    } else next = 0;
    fix = { la: p.lat, lo: p.lon, t: p.t, moving };
  });
  return out;
}

/** A shared stretch: point indexes in the first and the second track. */
export type Stretch = { a0: number; a1: number; b0: number; b1: number };
const lengthM = (s: Stretch) => (s.a1 - s.a0) * STEP_M;

/** The longest unbroken stretch of `a` that `b` also drove, in the same direction. Null below `minM`. */
export function sharedStretch(a: RoadTrack, b: RoadTrack, minM = MIN_ROAD_M): Stretch | null {
  const C = 40, grid = new Map<number, number[]>(), key = (la: number, lo: number) => la * 1e6 + lo;
  const cell = (x: number) => Math.floor(x / C);
  b.lat.forEach((la, j) => { const k = key(cell(la), cell(b.lon[j])), l = grid.get(k); if (l) l.push(j); else grid.set(k, [j]); });
  const off = (i: number, j: number) => {
    if (j >= b.lat.length || turn(a.h[i], b.h[j]) > SAME_WAY_DEG) return Infinity;
    const d = metres(a.lat[i] / 1e5, a.lon[i] / 1e5, b.lat[j] / 1e5, b.lon[j] / 1e5);
    return d <= NEAR_M ? d : Infinity;
  };
  let best: Stretch | null = null;
  const walked = new Set<number>(), pair = (i: number, j: number) => i * 1e6 + j;
  for (let i = 0; i < a.lat.length; i++) {
    if (best && a.lat.length - 1 - i <= best.a1 - best.a0) break;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (const j0 of grid.get(key(cell(a.lat[i]) + x, cell(a.lon[i]) + y)) ?? []) {
      // part of a stretch already followed from an earlier point: only the shorter rest of it is left
      if ([-2, -1, 0, 1, 2].some((o) => walked.has(pair(i, j0 + o))) || off(i, j0) === Infinity) continue;
      let a1 = i, b1 = j0;
      for (let k = i + 1, miss = 0; k < a.lat.length && miss <= MAX_MISS; k++) {
        let near = Infinity, at = -1;
        for (let j = b1; j <= b1 + MAX_MISS + miss; j++) { const d = off(k, j); if (d < near) { near = d; at = j; } }
        if (at < 0) { miss++; continue; }
        miss = 0; a1 = k; b1 = at; walked.add(pair(k, at));
      }
      if (!best || a1 - i > best.a1 - best.a0) best = { a0: i, a1, b0: j0, b1 };
    }
  }
  // a loop or detour taken by only one of them is not the same run
  return best && lengthM(best) >= minM && Math.abs(best.b1 - best.b0 - (best.a1 - best.a0)) <= (best.a1 - best.a0) * (1 - COVERS) ? best : null;
}

export type RoadRun = { id: number; at: number; movingSec: number; topKmh: number; boostKpa: number | null };
/** `last` is the most recent earlier run of the stretch, `quickest` the quickest of all runs including this one. */
export type SameRoad = { km: number; now: RoadRun; last: RoadRun; quickest: RoadRun; runs: number };
export type RoadDrive = { id: number; track: RoadTrack };

function run(d: RoadDrive, i0: number, i1: number): RoadRun {
  const { m, s, b, at } = d.track;
  let top = 0, boost: number | null = null; // 0 = the engine was read and never made boost
  for (let i = i0 + 1; i <= i1; i++) { top = Math.max(top, s[i]); if (b[i] != null) boost = Math.max(boost ?? 0, b[i]!); }
  return { id: d.id, at, movingSec: Math.round((m[i1] - m[i0]) / 10), topKmh: top, boostKpa: boost };
}

/** This drive against the earlier ones that took the same road; null when none did. `breathe` runs between drives. */
export async function sameRoad(now: RoadDrive, drives: RoadDrive[], breathe?: () => Promise<unknown>): Promise<SameRoad | null> {
  const hits: { d: RoadDrive; s: Stretch }[] = [];
  for (const d of drives.filter((x) => x.id !== now.id && x.track.at < now.track.at).sort((x, y) => y.track.at - x.track.at)) {
    const s = sharedStretch(now.track, d.track);
    if (s) hits.push({ d, s });
    await breathe?.();
  }
  if (!hits.length) return null;
  // the newest drive that shares about as much as any does
  const far = Math.max(...hits.map((h) => lengthM(h.s)));
  const ref = hits.find((h) => lengthM(h.s) >= far * 0.8)!;
  const { a0, a1 } = ref.s, last = run(ref.d, ref.s.b0, ref.s.b1), mine = run(now, a0, a1);
  const t = now.track, part = { ...t, lat: t.lat.slice(a0, a1 + 1), lon: t.lon.slice(a0, a1 + 1), h: t.h.slice(a0, a1 + 1) };
  const others = hits.filter((h) => h !== ref && lengthM(h.s) >= lengthM(ref.s) * COVERS).flatMap((h) => {
    const s = sharedStretch(part, h.d.track);
    return s && lengthM(s) >= lengthM(ref.s) * COVERS ? [run(h.d, s.b0, s.b1)] : [];
  });
  const all = [mine, last, ...others];
  return { km: lengthM(ref.s) / 1000, now: mine, last, quickest: all.reduce((x, y) => (y.movingSec < x.movingSec ? y : x)), runs: all.length };
}

/** Same-road results as text for the AI Coach: numbers only, no position. `name` is how the chat names a drive. */
export const roadLines = (rs: SameRoad[], name: (r: RoadRun) => string): string => rs.map((r) => {
  const one = (x: RoadRun) => `${name(x)} ${x.movingSec} s moving, top ${x.topKmh} km/h${x.boostKpa == null ? '' : `, peak boost ${x.boostKpa} kPa`}`;
  return `${one(r.now)} | the time before: ${one(r.last)} | same ${r.km.toFixed(1)} km, ${r.runs} runs, quickest ${name(r.quickest)} ${r.quickest.movingSec} s`;
}).join('\n');
