/**
 * My Z Baseline: your car's own normal, learned from real drives under the current setup.
 * Per trip (stored in the summary): warm-idle rpm, charging voltage, charge-air recovery rate,
 * boost response. Across trips: rolling median and range once 5 comparable real-car trips exist
 * since the last logged mod (a new mod starts a new baseline profile).
 */
import type { Sample } from './types';

export type TripBaseline = {
  idleRpm: number | null;      // warm idle (oil or coolant warm, stopped, foot off)
  chargeV: number | null;      // Charging: battery voltage while driving above 1,500 rpm
  restingV?: number | null;    // Key-on resting: engine off, at connect (parked adapter check)
  crankMinV?: number | null;   // Crank minimum: lowest voltage while starting; blank if the adapter connected after start
  catRecovery: number | null;  // °C per second charge air falls after a pull
  boostResponseMs: number | null; // full throttle in 3rd/4th: time from 1,800 rpm to 100 kPa boost
};

const median = (xs: number[]) => { if (!xs.length) return null; const v = [...xs].sort((a, b) => a - b); return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };

export function tripBaseline(s: Sample[], sum: { pullAB?: { catRise: number | null; catRecoverSec: number | null }[]; restingV?: number | null; crankMinV?: number | null }): TripBaseline {
  const idle: number[] = [], volts: number[] = [], resp: number[] = [];
  for (const x of s) {
    const warm = (x.v.oil ?? 0) >= 80 || (x.v.coolant ?? 0) >= 80;
    if (warm && x.speed < 1 && x.throttle < 3 && x.rpm > 400 && x.rpm < 1500) idle.push(x.rpm);
    if (x.rpm > 1500 && x.speed > 5 && x.v.voltage != null) volts.push(x.v.voltage);
  }
  // boost response: WOT in 3rd/4th from below 1,900 rpm until boost ≥ 100 kPa
  for (let i = 0; i < s.length; i++) {
    const g = s[i].gear;
    if ((g === 3 || g === 4) && s[i].throttle > 90 && s[i].rpm < 1900 && s[i].rpm > 1500) {
      for (let j = i + 1; j < s.length && s[j].throttle > 85 && s[j].gear === g && s[j].t - s[i].t < 6000; j++) {
        if (s[j].boost >= 100) { resp.push(s[j].t - s[i].t); i = j; break; }
      }
    }
  }
  const rec = (sum.pullAB ?? []).filter((p) => p.catRise != null && p.catRecoverSec != null && p.catRecoverSec > 0).map((p) => p.catRise! / p.catRecoverSec!);
  const r = (x: number | null, d = 0) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
  return { idleRpm: r(median(idle)), chargeV: r(median(volts), 2), restingV: r(sum.restingV ?? null, 2), crankMinV: r(sum.crankMinV ?? null, 2), catRecovery: r(median(rec), 2), boostResponseMs: r(median(resp)) };
}

export type BaselineMetric = { key: keyof TripBaseline; label: string; unit: string; median: number; lo: number; hi: number; n: number; latest: number | null; outside: boolean };
export type BaselineProfile = {
  since: number | null; sinceTitle: string | null; // the mod that started this profile
  trips: { id: number; at: number }[];
  ready: boolean; // ≥ 5 real-car trips
  metrics: BaselineMetric[];
};

const LABELS: Record<keyof TripBaseline, [string, string, number]> = {
  idleRpm: ['Warm idle', 'rpm', 0], restingV: ['Key-on resting voltage', 'V', 2], crankMinV: ['Crank minimum voltage', 'V', 2], chargeV: ['Charging voltage', 'V', 2], catRecovery: ['Charge-air recovery', '°C/s', 2], boostResponseMs: ['Boost response (1,800 rpm → 100 kPa)', 'ms', 0],
};

/** Range = 10th–90th percentile of the trips in the profile; the latest trip is flagged if it falls outside. */
export function buildProfile(trips: { id: number; startedAt: number; source?: string; short: boolean; baseline?: TripBaseline }[], mods: { at: number; kind: string; title: string }[]): BaselineProfile {
  const lastMod = mods.filter((m) => m.kind === 'mod').sort((a, b) => b.at - a.at)[0] ?? null;
  const since = lastMod?.at ?? null;
  const pool = trips.filter((t) => t.source === 'obd' && !t.short && t.baseline && (since == null || t.startedAt >= since)).sort((a, b) => a.startedAt - b.startedAt);
  const metrics: BaselineMetric[] = [];
  for (const key of Object.keys(LABELS) as (keyof TripBaseline)[]) {
    const vals = pool.map((t) => t.baseline![key] ?? null).filter((x): x is number => x != null);
    if (!vals.length) continue;
    const v = [...vals].sort((a, b) => a - b);
    const q = (p: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))];
    const latest = pool.length ? pool[pool.length - 1].baseline![key] ?? null : null;
    const [label, unit] = LABELS[key];
    metrics.push({ key, label, unit, median: median(v)!, lo: q(0.1), hi: q(0.9), n: v.length, latest, outside: latest != null && v.length >= 5 && (latest < q(0.1) || latest > q(0.9)) });
  }
  return { since, sinceTitle: lastMod?.title ?? null, trips: pool.map((t) => ({ id: t.id, at: t.startedAt })), ready: pool.length >= 5, metrics };
}
