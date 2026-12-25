/**
 * Time-in-range histograms (AiM Race Studio style) with gap-safe integration.
 *
 * Time is never counted from sample counts (polling switches between ~10 and ~25 Hz and
 * Bluetooth drops out). Each interval dt = t[i] − t[i−1] is credited to the bucket of the value at
 * the start of the interval, and intervals longer than 500 ms are excluded entirely.
 */
import { airTemp, type AirSource, type IatLocation } from '../../packages/telemetry-core/src/chargeAir';
import { COOLANT_HOT_C, COOLANT_WARM_C, OIL_HOT_C } from '../../packages/telemetry-core/src/domain/health/limits';
import { Sample } from './types';

export const MAX_GAP_MS = 500;

export type MetricKey = 'oil' | 'cat' | 'coolant' | 'boost' | 'rpm' | 'throttle';
export type Bucket = { label: string; min: number; max: number; color: 'cold' | 'ok' | 'warm' | 'hot' | 'crit' | 'dim'; upper?: boolean };
export type MetricDef = { key: MetricKey; name: string; unitKind: 'temp' | 'boost' | 'rpm' | 'pct'; get: (s: Sample) => number | null | undefined; buckets: Bucket[] };

const INF = Number.POSITIVE_INFINITY;
/** Buckets in stored (metric) units. °F equivalents in comments. */
export const METRICS: Record<MetricKey, MetricDef> = {
  oil: { key: 'oil', name: 'Oil temp', unitKind: 'temp', get: (s) => s.v.oil, buckets: [
    { label: 'Cold', min: -INF, max: 80, color: 'cold' }, // < 176 °F
    { label: 'Optimal', min: 80, max: 104, color: 'ok' }, // 176–220 °F
    { label: 'Hot', min: 104, max: OIL_HOT_C, color: 'hot', upper: true }, // 220–245 °F
    { label: 'Critical', min: OIL_HOT_C, max: INF, color: 'crit', upper: true }, // > 245 °F
  ] },
  cat: { key: 'cat', name: 'Charge air', unitKind: 'temp', get: (s) => airTemp(s.v, 'charge', 'postIc'), buckets: [
    { label: 'Cool', min: -INF, max: 40, color: 'ok' }, // < 104 °F
    { label: 'Warm', min: 40, max: 57, color: 'warm' }, // 104–135 °F
    { label: 'Heat soak', min: 57, max: 70, color: 'hot', upper: true }, // 135–158 °F
    { label: 'Critical', min: 70, max: INF, color: 'crit', upper: true }, // > 158 °F
  ] },
  coolant: { key: 'coolant', name: 'Coolant', unitKind: 'temp', get: (s) => s.v.coolant, buckets: [
    { label: 'Cold', min: -INF, max: 75, color: 'cold' },
    { label: 'Normal', min: 75, max: COOLANT_WARM_C, color: 'ok' },
    { label: 'Hot', min: COOLANT_WARM_C, max: COOLANT_HOT_C, color: 'hot', upper: true },
    { label: 'Critical', min: COOLANT_HOT_C, max: INF, color: 'crit', upper: true },
  ] },
  boost: { key: 'boost', name: 'Boost', unitKind: 'boost', get: (s) => s.boost, buckets: [
    { label: 'Vacuum', min: -INF, max: 0, color: 'dim' },
    { label: 'Low', min: 0, max: 55, color: 'ok' }, // 0–8 psi
    { label: 'Mid', min: 55, max: 90, color: 'warm', upper: true }, // 8–13 psi
    { label: 'Full', min: 90, max: INF, color: 'hot', upper: true }, // 13+ psi
  ] },
  rpm: { key: 'rpm', name: 'RPM', unitKind: 'rpm', get: (s) => s.rpm, buckets: [
    { label: 'Idle–2k', min: -INF, max: 2000, color: 'dim' },
    { label: '2–4k', min: 2000, max: 4000, color: 'ok' },
    { label: '4–5.6k', min: 4000, max: 5600, color: 'warm' },
    { label: '5.6–6.8k', min: 5600, max: 6800, color: 'hot', upper: true },
    { label: '6.8k+', min: 6800, max: INF, color: 'crit', upper: true },
  ] },
  throttle: { key: 'throttle', name: 'Throttle', unitKind: 'pct', get: (s) => s.throttle, buckets: [
    { label: 'Off', min: -INF, max: 10, color: 'dim' },
    { label: 'Light', min: 10, max: 40, color: 'ok' },
    { label: 'Medium', min: 40, max: 75, color: 'warm' },
    { label: 'WOT', min: 75, max: INF, color: 'hot', upper: true },
  ] },
};

/** The "cat" metric for one trip: charge air by its recorded sensor location, or intake air (no heat-soak wording). */
export function airMetric(source: AirSource, loc?: IatLocation): MetricDef {
  const get = (s: Sample) => airTemp(s.v, source, loc);
  if (source === 'charge') return { ...METRICS.cat, get };
  const names = ['Cool', 'Warm', 'Hot', 'Very hot'];
  return { ...METRICS.cat, name: 'Intake air', get, buckets: METRICS.cat.buckets.map((b, i) => ({ ...b, label: names[i] })) };
}

export type Excursion = { durationMs: number; startTimeMs: number; endTimeMs: number; startIdx: number; endIdx: number; peakValue: number };
export type BucketResult = Bucket & { ms: number; pct: number; samples: number; excursion: Excursion | null };
export type Histogram = { metric: MetricKey; totalMs: number; totalSamples: number; excludedMs: number; buckets: BucketResult[] };

const bucketOf = (b: Bucket[], v: number) => b.findIndex((x) => v >= x.min && v < x.max);

export function timeInRange(s: Sample[], metric: MetricKey, def: MetricDef = METRICS[metric]): Histogram {
  const ms = def.buckets.map(() => 0), n = def.buckets.map(() => 0);
  let total = 0, excluded = 0, count = 0;
  for (let i = 0; i < s.length; i++) {
    const v = def.get(s[i]);
    if (v == null) continue;
    const bi = bucketOf(def.buckets, v);
    if (bi < 0) continue;
    n[bi]++; count++;
    if (i + 1 < s.length) {
      const dt = s[i + 1].t - s[i].t;
      if (dt <= 0) continue;
      if (dt > MAX_GAP_MS) { excluded += dt; continue; }
      ms[bi] += dt; total += dt;
    }
  }
  const buckets = def.buckets.map((b, i) => ({
    ...b, ms: ms[i], pct: total ? (ms[i] / total) * 100 : 0, samples: n[i],
    excursion: b.upper ? longestExcursion(s, def, b.min) : null,
  }));
  return { metric, totalMs: total, totalSamples: count, excludedMs: excluded, buckets };
}

/**
 * Longest continuous stretch at or above `threshold` (this bucket or higher). A gap over 500 ms or
 * a missing value ends the stretch. Duration is the sum of the in-stretch intervals.
 */
export function longestExcursion(s: Sample[], def: MetricDef, threshold: number): Excursion | null {
  let best: Excursion | null = null;
  let a = -1, dur = 0, peak = -INF;
  for (let i = 0; i < s.length; i++) {
    const v = def.get(s[i]);
    const inside = v != null && v >= threshold;
    const dt = i ? s[i].t - s[i - 1].t : 0;
    if (inside && a >= 0 && dt <= MAX_GAP_MS) { dur += dt; peak = Math.max(peak, v!); }
    else if (inside) { a = i; dur = 0; peak = v!; }
    else { a = -1; continue; }
    if (!best || dur > best.durationMs) best = { durationMs: dur, startTimeMs: s[a].t, endTimeMs: s[i].t, startIdx: a, endIdx: i, peakValue: peak };
  }
  return best && best.durationMs > 0 ? best : null;
}

export const mmss = (ms: number) => { const t = Math.round(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
