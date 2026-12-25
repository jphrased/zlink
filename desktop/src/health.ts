/**
 * Engine Health in Studio: one compact record per trip, then the same baseline engine as the phone over all of them.
 * Trips recorded with the feature carry their record; older ones are analysed here from their samples.
 */
import { bundleSamples, type TripBundle } from '@core/bundle';
import type { IatLocation } from '@core/chargeAir';
import { analyzeTripHealth, HEALTH_VERSION, type TripHealth } from '@core/domain/health/analyze';
import type { PrecipFlag, WeatherIn } from '@core/domain/health/environment';
import { STOCK_TAG, type PairEval, type Verdict } from '@core/domain/health/evaluate';
import { METRICS, type MetricDef } from '@core/domain/health/metrics';
import { COOLANT_HOT_C, cToF } from '@core/domain/health/limits';
import type { Regime } from '@core/domain/health/regime';

/** Null for demo, phone-only and watch trips: they say nothing about the engine. */
export function healthOf(b: TripBundle): TripHealth | null {
  const src = b.trip.source ?? 'obd';
  if (src !== 'obd') return null;
  const sent = b.summary.engineHealth as TripHealth | undefined;
  if (sent?.v === HEALTH_VERSION) return { ...sent, trip_id: b.tripUuid };
  const samples = bundleSamples(b);
  // before v0.9 the phone didn't log which readings were new; "value changed" would drop every steady channel
  if (b.channels.some((c) => c.readings === 'inferred' && c.key.startsWith('v.') && c.key !== 'v.hr')) for (const s of samples) delete s.fresh;
  if (!samples.length) return null;
  return analyzeTripHealth(samples, {
    trip_id: b.tripUuid, source: 'obd', short: b.summary.short === true, weather: b.weather as WeatherIn | null,
    // the newest mod logged before the drive, named the way the phone names it
    mod_tag: b.trip.setupTags[0] ? `Post-${b.trip.setupTags[0]}` : STOCK_TAG,
    iatLocation: b.summary.iatLocation as IatLocation | undefined, coolantLimitF: cToF(COOLANT_HOT_C), oilPressureVerified: false,
  });
}

export type TrendPoint = { i: number; trip: TripHealth; verdict: Verdict; e: PairEval; y: number };
export type Weather = PrecipFlag | 'ALL';
/**
 * One metric over the trips. `adjusted` moves every reading to average conditions using what the baseline had learned
 * by then, so a hot day or thin air doesn't look like drift. Trips before the fourth have no estimate and stay raw.
 */
export function trend(trips: { trip: TripHealth; verdict: Verdict }[], metric: string, regime: Regime, o: { adjusted: boolean; tags: string[] | null; weather: Weather }): TrendPoint[] {
  const out: TrendPoint[] = [];
  for (const { trip, verdict } of trips) {
    if (o.tags && !o.tags.includes(trip.mod_tag)) continue;
    if (o.weather !== 'ALL' && trip.conditions.precip !== o.weather) continue;
    const e = verdict.evals.find((x) => x.metric === metric && x.regime === regime);
    if (e) out.push({ i: out.length, trip, verdict, e, y: o.adjusted ? e.adjusted ?? e.value : e.value });
  }
  return out;
}

/** Bank pairs the car really reported, for the B1 / B2 overlay. */
export function bankPairs(trips: TripHealth[]): MetricDef[] {
  return METRICS.filter((m) => m.kind === 'imbalance' && trips.some((t) => t.stats[m.id]));
}
export const metricsSeen = (trips: TripHealth[]): MetricDef[] => METRICS.filter((m) => trips.some((t) => t.stats[m.id]));

/** Round axis ticks that cover lo..hi. */
export function ticks(lo: number, hi: number, n = 4): number[] {
  const span = hi - lo || Math.abs(hi) || 1, raw = span / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw)!;
  const out: number[] = [];
  for (let k = Math.floor(lo / step); k * step < hi + step * 0.999; k++) out.push(Math.round(k * step * 1e6) / 1e6);
  return out;
}
