/**
 * Per-trip derived data, computed once per bundle with the SAME telemetry-core functions the phone uses,
 * so Studio's numbers match the phone's (pulls, A/B metrics, boost recovery, shift-light grades).
 */
import { bitsetDecode, bundleSamples, distanceKm, type TripBundle } from '@core/bundle';
import { boostRetention, findPulls, saeCorrection, type BoostRetention, type Pull } from '@core/dyno';
import { pullMetrics, type PullAB } from '@core/abtest';
import type { Sample } from '@core/types';
import { cleanRecorded } from '@core/recorded';
import { airPressure } from '@core/crossCheck';
import { roadSpeed } from '@core/types';
import { isRecordingIntervalGap } from '@core/domain/trips/replay';

export type Trip = {
  b: TripBundle;
  s: Sample[];
  t0: number;
  sec: number[]; // seconds from start
  km: number[];
  fresh: Record<string, boolean[]>;
  gaps: { i: number; fromT: number; toT: number; explained: boolean }[]; // recording gaps (no samples for > 2 s)
  atmos: { baroKpa: number | null; ambientC: number | null; dewC: number | null; from: string };
  pullsRaw: Pull[];
  pullsAdj: Pull[];
  pullAB: PullAB[];
  boost: BoostRetention[];
  sae: number | null;
};

const median = (xs: number[]) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : null; };
const cache = new WeakMap<TripBundle, Trip>();

/**
 * Outside temperature of a real drive = the weather at its start. Phone builds before 2026-12-26 recorded the car's own
 * PID 46 here, which read up to 27 °F low on this car; without weather there is no outside temperature.
 */
function withWeatherAmbient(b: TripBundle): TripBundle {
  const col = b.columns['v.ambient'];
  if (!col || b.trip.source === 'sim') return b;
  const tempC = (b.weather as { tempC?: number } | null)?.tempC;
  if (tempC != null) return { ...b, columns: { ...b.columns, 'v.ambient': col.map(() => tempC) } };
  const { 'v.ambient': _car, ...columns } = b.columns;
  return { ...b, columns, channels: b.channels.filter((c) => c.key !== 'v.ambient') };
}

/** The bundle with cleanRecorded's changes in its columns, which the charts and readouts draw from. The file stays as it is. */
function withCleaned(b: TripBundle, raw: Sample[], s: Sample[]): TripBundle {
  b = withWeatherAmbient(b);
  if (raw === s && !s.some((x) => x.v.spd != null)) return b;
  const columns = { ...b.columns };
  if (columns.speed) columns.speed = s.map((x) => roadSpeed(x));
  for (const k of ['gLat', 'gLon', 'gTot', 'intensity'] as const) if (columns[k]) columns[k] = columns[k].map((v, i) => (raw[i] === s[i] ? v : s[i][k]));
  for (const k of ['slip', 'knockRet', 'fuel']) if (columns[`v.${k}`]) columns[`v.${k}`] = s.map((x) => x.v[k] ?? null);
  return { ...b, columns };
}

export function analyze(b: TripBundle): Trip {
  const hit = cache.get(b);
  if (hit) return hit;
  const raw = bundleSamples(b), s = cleanRecorded(raw);
  const t = s.map((x) => x.t);
  const t0 = t[0] ?? b.trip.startedAt;
  const fresh: Record<string, boolean[]> = {};
  for (const [k, v] of Object.entries(b.readings)) fresh[k] = bitsetDecode(v, b.n);
  const drops = b.events.filter((e) => e.kind === 'obdDrop').map((e) => e.t);
  const gaps: Trip['gaps'] = [];
  for (let i = 1; i < t.length; i++) if (isRecordingIntervalGap(t[i - 1], t[i])) gaps.push({ i, fromT: t[i - 1], toT: t[i], explained: drops.some((d) => d >= t[i - 1] - 500 && d <= t[i]) });
  // weather for SAE: the car's own baro first; temperature from the phone's weather snapshot (the car's outside sensor reads far too low)
  const w = (b.weather ?? {}) as Record<string, number | undefined>;
  const baroPid = median(s.map((x) => airPressure(x.v) ?? NaN));
  const ambSim = b.trip.source === 'sim' ? median(s.map((x) => x.v.ambient ?? NaN)) : null;
  const baroKpa = baroPid ?? (w.pressureHpa != null ? w.pressureHpa / 10 : null);
  const ambientC = w.tempC ?? ambSim;
  const dewC = w.dewC ?? null;
  const from = baroPid != null ? w.tempC != null ? 'car baro + weather temperature' : ambSim != null ? 'simulated car' : 'none (raw only)' : w.pressureHpa != null ? 'weather at trip start' : 'none (raw only)';
  const car = b.car;
  const pullsRaw = findPulls(s, car, null, null, null);
  const pullsAdj = baroKpa != null && ambientC != null ? findPulls(s, car, baroKpa, ambientC, dewC) : [];
  const pullAB = pullsRaw.map((p) => pullMetrics(0, s, p, ambientC));
  const out: Trip = {
    b: withCleaned(b, raw, s), s, t0, sec: t.map((x) => (x - t0) / 1000), km: distanceKm(t, s.map((x) => roadSpeed(x))), fresh, gaps,
    atmos: { baroKpa, ambientC, dewC, from }, pullsRaw, pullsAdj, pullAB, boost: boostRetention(s),
    sae: baroKpa != null && ambientC != null ? saeCorrection(baroKpa, ambientC, dewC) : null,
  };
  cache.set(b, out);
  return out;
}

/** Index of the sample at or just before time t (binary search). */
export function idxAt(tr: Trip, t: number): number {
  const ts = tr.s;
  let lo = 0, hi = ts.length - 1;
  if (hi < 0) return 0;
  if (t <= ts[0].t) return 0;
  if (t >= ts[hi].t) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m].t <= t) lo = m; else hi = m; }
  return lo;
}
