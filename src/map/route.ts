/**
 * Trip Replay route: GPS validation and the coloured breadcrumb, independent of the map renderer
 * (unit-tested in test/replay.test.ts). MapLibre / GeoJSON order is [lon, lat]; the old Leaflet map
 * used [lat, lon], so every coordinate goes through here.
 */
import { HeatMode, heatValue, Sample } from '../telemetry/types';

export type RoutePoint = { i: number; lon: number; lat: number; heading: number | null };
export type RouteCheck =
  | { state: 'none'; reason: string }
  | { state: 'invalid'; reason: string; total: number }
  | { state: 'ok'; points: RoutePoint[]; bounds: [[number, number], [number, number]]; dropped: number; swapped: boolean };

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const inRange = (lat: number, lon: number) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6);

/** Distance in metres (equirectangular, fine for neighbouring fixes). */
export function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

/**
 * Valid fixes only: finite, in range, not Null Island, no teleports (a fix > 120 m/s from the last good
 * one is a glitch). If nearly every fix only makes sense with lat/lon swapped, they're swapped back.
 */
export function checkRoute(samples: Pick<Sample, 't' | 'lat' | 'lon' | 'heading'>[]): RouteCheck {
  const raw = samples.map((s, i) => ({ i, t: s.t, lat: s.lat, lon: s.lon, heading: s.heading })).filter((p) => finite(p.lat) && finite(p.lon)) as { i: number; t: number; lat: number; lon: number; heading: number | null }[];
  if (!raw.length) return { state: 'none', reason: 'No GPS was recorded on this trip (location off, or phone-less watch trip).' };
  const ok = raw.filter((p) => inRange(p.lat, p.lon)).length;
  const okSwapped = raw.filter((p) => inRange(p.lon, p.lat)).length;
  const swapped = ok < raw.length * 0.5 && okSwapped > ok;
  const pts = raw.map((p) => (swapped ? { ...p, lat: p.lon, lon: p.lat } : p)).filter((p) => inRange(p.lat, p.lon));
  const clean: typeof pts = [];
  for (const p of pts) {
    const prev = clean[clean.length - 1];
    if (prev) {
      const dt = Math.max(0.2, (p.t - prev.t) / 1000);
      if (metres(prev, p) / dt > 120) continue; // > 430 km/h between fixes: a glitch
    }
    clean.push(p);
  }
  if (clean.length < 2) return { state: 'invalid', reason: `GPS fixes were recorded but ${clean.length ? 'only one is' : 'none are'} usable (out of range or jumping).`, total: raw.length };
  let w = 180, s = 90, e = -180, n = -90;
  for (const p of clean) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
  return {
    state: 'ok', swapped, dropped: raw.length - clean.length,
    points: clean.map((p) => ({ i: p.i, lon: p.lon, lat: p.lat, heading: finite(p.heading) ? p.heading : null })),
    bounds: [[w, s], [e, n]],
  };
}

/** Heading in degrees from a to b (0 = north), for samples without a GPS course. */
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const k = Math.PI / 180, y = Math.sin((b.lon - a.lon) * k) * Math.cos(b.lat * k);
  const x = Math.cos(a.lat * k) * Math.sin(b.lat * k) - Math.sin(a.lat * k) * Math.cos(b.lat * k) * Math.cos((b.lon - a.lon) * k);
  return ((Math.atan2(y, x) / k) + 360) % 360;
}

export const MODES: HeatMode[] = ['aggression', 'grip', 'speed', 'boost', 'gear'];

/**
 * Route segments for the map: [lon, lat] pairs plus one value per heat mode (0..1, the max over the
 * samples the segment covers, so a short boost spike isn't lost to downsampling). At most `maxPts` points.
 */
export function routeSegments(samples: Sample[], points: RoutePoint[], maxPts = 2500) {
  const step = Math.max(1, Math.ceil(points.length / maxPts));
  const out: { c: [number, number]; i: number; v: number[] }[] = [];
  for (let k = 0; k < points.length; k += step) {
    const p = points[k], q = points[Math.min(points.length - 1, k + step)];
    const v = MODES.map((m) => {
      if (m === 'gear') return heatValue(samples[p.i], m);
      let mx = 0;
      for (let j = p.i; j <= q.i && j < samples.length; j++) mx = Math.max(mx, heatValue(samples[j], m));
      return mx;
    });
    out.push({ c: [p.lon, p.lat], i: p.i, v });
  }
  const last = points[points.length - 1];
  if (out[out.length - 1]?.i !== last.i) out.push({ c: [last.lon, last.lat], i: last.i, v: MODES.map((m) => heatValue(samples[last.i], m)) });
  return out;
}

/** Marker position and heading at sample idx: the nearest valid fix at or before it, heading from GPS course or the path. */
export function markerAt(points: RoutePoint[], idx: number): { lon: number; lat: number; heading: number } | null {
  if (!points.length) return null;
  let lo = 0, hi = points.length - 1;
  if (idx < points[0].i) return null;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (points[m].i <= idx) lo = m; else hi = m - 1; }
  const p = points[lo];
  let heading = p.heading;
  if (heading == null) {
    const a = points[Math.max(0, lo - 1)], b = points[Math.min(points.length - 1, lo + 1)];
    heading = a !== b ? bearing(a, b) : 0;
  }
  return { lon: p.lon, lat: p.lat, heading };
}
