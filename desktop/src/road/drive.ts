/**
 * Puts a recorded drive on the road network: the roads it took (match.ts), the line the car drives along them, and how
 * far along that line it was at every reading.
 *
 * The wheels' own speed moves the car; GPS only corrects slow drift, and only while it rolls. So the car speeds up and
 * brakes exactly as recorded instead of jumping with every GPS point. Which lane it was in is not known (phone GPS is
 * good to a few metres), so it is drawn in the normal right-hand lane.
 */
import { curve, gauss, interp, lastAt, lineCum, resample, shift, type XY } from './geo';
import { BLIND_M, matchRoads, type Fix, type Leg, type Run } from './match';
import type { Network, RoadEdge } from './network';

/** t = ms from the start of the trip. gps = [index into t, lon, lat], only where a new position came in. */
export type DriveInput = { t: number[]; kmh: number[]; gps: [number, number, number][] };
/** One stretch driven without a hole. s[k] = metres along `lane` at reading i0 + k. */
export type RoadRun = { i0: number; i1: number; center: XY[]; /** the leg each metre of `center` belongs to */ legAt: number[]; legs: Leg[]; lane: XY[]; /** metres along `lane` at each metre of `center` */ onLane: Float64Array; s: Float64Array; check: RoadCheck };
/** how well the drive fits the map: metres from the road, and metres between wheels and GPS along it */
export type RoadCheck = { points: number; offM: number; alongM: number };

const GAP_MS = 2000; // RECORDING_GAP_MS in telemetry-core; a longer hole starts a new run
/** GPS corrects over about this much rolling time */
const DRIFT_MS = 12_000;
const EVEN_MS = 480;

/** drawn half width of a road in metres: the map has no widths, so these are normal US ones */
const HALF: Record<string, number> = { motorway: 5.4, trunk: 3.7, primary: 3.7, secondary: 3.7, tertiary: 3.7, unclassified: 3.4, residential: 3.6, living_street: 3, busway: 3.4, service: 2.8, track: 1.6, footway: 0.9, path: 0.8, cycleway: 1.35, pedestrian: 1.5, steps: 0.9 };
const SUB_HALF: Record<string, number> = { driveway: 1.6, parking_aisle: 3.2, alley: 2.1, link: 2.7 };
export const halfOf = (e: { cls: string; sub: string }) => SUB_HALF[e.sub] ?? HALF[e.cls] ?? 2.8;

/** Only new positions count: while GPS is frozen the phone repeats the last one. */
export function driveInput(samples: { t: number; lat: number | null; lon: number | null }[], speed: number[], t0: number): DriveInput {
  const gps: DriveInput['gps'] = [];
  let lat: number | null = null, lon: number | null = null;
  samples.forEach((s, i) => {
    if (s.lat == null || s.lon == null || (s.lat === lat && s.lon === lon)) return;
    lat = s.lat; lon = s.lon; gps.push([i, lon, lat]);
  });
  return { t: samples.map((s) => s.t - t0), kmh: speed, gps };
}

export function placeDrive(net: Network, d: DriveInput, to: (lon: number, lat: number) => XY): RoadRun[] {
  const out: RoadRun[] = [], n = d.t.length;
  for (let i0 = 0; i0 < n;) {
    let i1 = i0;
    while (i1 + 1 < n && d.t[i1 + 1] - d.t[i1] <= GAP_MS) i1++;
    out.push(...placeSpan(net, d, to, i0, i1));
    i0 = i1 + 1;
  }
  return out;
}

function placeSpan(net: Network, d: DriveInput, to: (lon: number, lat: number) => XY, i0: number, i1: number): RoadRun[] {
  const gps = d.gps.filter(([i]) => i >= i0 && i <= i1);
  if (gps.length < 3) return [];
  const go = new Float64Array(i1 - i0 + 1), roll = new Float64Array(go.length); // metres driven; ms spent rolling
  for (let k = 1; k < go.length; k++) {
    const dt = d.t[i0 + k] - d.t[i0 + k - 1];
    go[k] = go[k - 1] + ((d.kmh[i0 + k] + d.kmh[i0 + k - 1]) / 7.2) * (dt / 1000);
    roll[k] = roll[k - 1] + (d.kmh[i0 + k] >= 1 ? dt : 0);
  }
  const fixes = gps.map(([i, lon, lat]): Fix & { i: number } => { const p = to(lon, lat); return { t: d.t[i], x: p[0], y: p[1], go: go[i - i0], i }; });
  const runs = matchRoads(net, fixes).filter((r) => r.len > 60 && r.fixes[r.fixes.length - 1].go - r.fixes[0].go > 40);
  // the first and last run also cover the readings before the first and after the last GPS point
  // (but not far past them: with GPS gone, where the car went is unknown)
  const known = (r: Run, end: 0 | 1) => {
    const f = r.fixes[end ? r.fixes.length - 1 : 0];
    if (r !== runs[end ? runs.length - 1 : 0]) return indexOf(f);
    let i = indexOf(f);
    while (end ? i < i1 && go[i + 1 - i0] - f.go < BLIND_M : i > i0 && f.go - go[i - 1 - i0] < BLIND_M) i += end ? 1 : -1;
    return i;
  };
  return runs.map((r) => placeRun(r, d, go, roll, i0, known(r, 0), known(r, 1)));
}
const indexOf = (f: Fix) => (f as Fix & { i: number }).i;

function placeRun(r: Run, d: DriveInput, go: Float64Array, roll: Float64Array, spanFrom: number, i0: number, i1: number): RoadRun {
  const path: XY[] = [];
  for (const l of r.legs) for (const p of l.w > 0 ? l.e.p : [...l.e.p].reverse()) if (!path.length || Math.hypot(p[0] - path[path.length - 1][0], p[1] - path[path.length - 1][1]) > 0.05) path.push(p);
  const center = curve(path, 12), cum = lineCum(center), L = cum[cum.length - 1];
  const legAt = cum.map((c) => { let k = 0; const s = (c / L) * r.len; while (k < r.legs.length - 1 && r.legs[k + 1].from <= s) k++; return k; });

  const side = gauss(legAt.map((k): XY => [laneOffset(r.legs[k].e), 0]), 8);
  const lane = resample(gauss(resample(shift(center, (i) => side[i][0]), 1), 5.5), 1), laneCum = lineCum(lane);
  // the same place on the map's line and on the car's line
  const onLane = new Float64Array(center.length);
  for (let i = 0, j = 0; i < center.length; i++) {
    let best = Infinity, bj = j;
    for (let k = j; k < Math.min(lane.length, j + 18); k++) { const e = (lane[k][0] - center[i][0]) ** 2 + (lane[k][1] - center[i][1]) ** 2; if (e < best) { best = e; bj = k; } }
    j = bj; onLane[i] = laneCum[j];
  }
  const at = r.at.map((a) => interp(cum, onLane, (a / r.len) * L));

  // GPS minus wheels, evened out over rolling time
  const P = r.fixes.map((f, k) => ({ u: roll[indexOf(f) - spanFrom], e: at[k] - f.go })), raw = new Float64Array(i1 - i0 + 1);
  for (let k = 0, j0 = 0; k < raw.length; k++) {
    const u = roll[i0 + k - spanFrom];
    while (j0 < P.length - 1 && P[j0].u < u - 3 * DRIFT_MS) j0++;
    let w = 0, e = 0;
    for (let j = j0; j < P.length && P[j].u <= u + 3 * DRIFT_MS; j++) { const z = (P[j].u - u) / DRIFT_MS, q = Math.exp((-z * z) / 2); w += q; e += q * P[j].e; }
    raw[k] = go[i0 + k - spanFrom] + (w > 1e-9 ? e / w : P[Math.min(j0, P.length - 1)].e);
  }
  const s = even(raw, d.t, i0), end = laneCum[laneCum.length - 1];
  for (let k = 0; k < s.length; k++) s[k] = Math.max(k ? s[k - 1] : 0, Math.min(end, s[k]));

  const miss = r.fixes.map((f, k) => Math.abs(at[k] - s[indexOf(f) - i0]));
  return { i0, i1, center, legAt, legs: r.legs, lane, onLane, s, check: { points: r.fixes.length, offM: median(r.off), alongM: median(miss) } };
}

/** three lanes one way are drawn with their lines 1.8 m either side of the middle */
const laneOffset = (e: RoadEdge) => { const h = halfOf(e); return h > 5 ? 3.6 : e.dir || h > 2.7 ? h / 2 : h * 0.35; };
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;

/** a straight-line fit around every reading, so a speed that comes in steps moves the car smoothly */
function even(s: Float64Array, t: number[], i0: number): Float64Array {
  return s.map((v, i) => {
    let w = 0, a = 0, b = 0, c = 0, e = 0;
    for (let q = Math.max(0, i - 16); q <= Math.min(s.length - 1, i + 16); q++) {
      const u = (t[i0 + q] - t[i0 + i]) / EVEN_MS, k = Math.exp((-u * u) / 2);
      w += k; a += k * s[q]; b += k * u; c += k * u * u; e += k * u * s[q];
    }
    const z = w * c - b * b;
    return z > 1e-6 ? (a * c - b * e) / z : v;
  });
}

/** Where the car is at `ms`: which run, and metres along its lane, with no steps in speed between readings. Null in a hole. */
export function carAt(runs: Pick<RoadRun, 'i0' | 'i1' | 's'>[], t: number[], ms: number): { run: number; s: number } | null {
  const i = lastAt(t, ms), run = runs.findIndex((r) => i >= r.i0 && i <= r.i1);
  if (run < 0) return null;
  const { i0, i1, s } = runs[run], k = i - i0, n = i1 - i0;
  if (k >= n) return ms - t[i] > GAP_MS && i < t.length - 1 ? null : { run, s: s[n] };
  const h = t[i + 1] - t[i] || 1, f = Math.max(0, Math.min(1, (ms - t[i]) / h)), f2 = f * f, f3 = f2 * f;
  const rate = (j: number) => (j <= 0 || j >= n ? 0 : (s[j + 1] - s[j - 1]) / (t[i0 + j + 1] - t[i0 + j - 1] || 1));
  return { run, s: s[k] * (2 * f3 - 3 * f2 + 1) + rate(k) * h * (f3 - 2 * f2 + f) + s[k + 1] * (3 * f2 - 2 * f3) + rate(k + 1) * h * (f3 - f2) };
}
