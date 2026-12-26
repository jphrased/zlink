/**
 * Multi-trip trends for the race engineer: this drive against the median of recent comparable drives.
 * Works on the phone's TripSummary and on a .zlink-trip bundle's `summary` (same fields), so the phone
 * debrief, Ask Your Z and ZLink Studio's chat all see the same numbers. No location data is read.
 */

import { canCoachRevMatch } from './domain/driver/revMatch';
import type { RevMatchBy } from './domain/driver/shifts';

/** The subset of a trip summary the trends need (all optional except the basics; older trips lack some). */
export type TrendTrip = {
  id?: number | string;
  startedAt: number;
  mode?: string;
  source?: string | null;
  short?: boolean;
  hardScore?: number;
  maxCat?: number | null;
  ambientC?: number | null;
  boostRetention?: { ms: number }[];
  pullAB?: { catRise?: number | null; taperPct?: number | null; w3065?: number | null; w4065?: number | null; peakWhp?: number }[];
  health?: { knockMeasured?: boolean; knockEvents?: number; heatSoakSec?: number };
  shifts?: { quality?: string; slip?: boolean }[];
  /** who matched the revs (Driver DNA): shift grades only count when it was the driver */
  revMatchBy?: RevMatchBy;
};

export type TrendRow = {
  date: string; mode: string | null;
  pushScore: number | null;
  boostRecoveryMs: number | null; // median post-shift boost recovery
  iatRiseC: number | null; // median charge-air rise per full-throttle pull
  boostTaperPct: number | null; // median boost lost from peak to the end of a pull (consistency)
  knockEvents: number | null;
  heatSoakSec: number | null;
  roughShiftPct: number | null;
};

export type TrendKey = 'boostRecoveryMs' | 'iatRiseC' | 'boostTaperPct' | 'knockEvents' | 'heatSoakSec' | 'roughShiftPct' | 'pushScore';
export type TrendMetric = {
  key: TrendKey; label: string; unit: string;
  better: 'lower' | 'higher' | 'neither';
  current: number | null;
  baseline: number | null; // median of the recent comparable drives
  n: number; // recent drives with this metric
  delta: number | null; // current − baseline
  verdict: 'improved' | 'regressed' | 'steady' | 'new' | 'n/a';
  /** oldest → newest, this drive last */
  series: (number | null)[];
};
export type Trends = { trips: number; metrics: TrendMetric[]; lines: string[]; rows: TrendRow[] };

/**
 * When the G fix (PR 72) reached the phone, as build 300. Until then G collapsed to about a third mid-drive (9 of 11
 * drives checked) and cornering G read about half, so what is built on it is not comparable: G, corners, Push Score.
 */
export const G_FIXED_AT = Date.UTC(2026, 11, 25, 13, 20);
/** Watch-alone drives measure the wrist, not the car. */
export const trustedG = (t: { startedAt: number; source?: string | null }) => t.source === 'sim' || (t.source !== 'watch' && t.startedAt >= G_FIXED_AT);

const G_KEY = /[a-z]G$|^(hardScore|pushScore|avgPushScore|corners)$/;
/** A drive's data for an AI text, without the numbers its recording got wrong (G) or never measured (heat soak without a charge-air sensor). */
export function measuredOnly<T>(x: T, t: { startedAt: number; source?: string | null; airSource?: string | null }): T {
  const g = trustedG(t), soak = t.airSource === 'charge' || t.source === 'sim';
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).filter(([k]) => (g || !G_KEY.test(k)) && (soak || k !== 'heatSoakSec')).map(([k, y]) => [k, walk(y)]));
  };
  return g && soak ? x : walk(x) as T;
}
/** The same for time-stamped moments: cornering and braking moments go, a bookmark only loses its G reading. */
export const trustedMoments = <M extends { category: string; label: string }>(ms: M[], t: { startedAt: number; source?: string | null }): M[] =>
  trustedG(t) ? ms : ms.filter((m) => m.category !== 'corner').map((m) => ({ ...m, label: m.label.replace(/,? *\d+(\.\d+)? g\b/, '') }));

const med = (xs: (number | null | undefined)[]): number | null => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};
const r1 = (x: number | null) => (x == null ? null : Math.round(x * 10) / 10);

export function trendRow(t: TrendTrip): TrendRow {
  const sh = t.shifts ?? [];
  return {
    date: new Date(t.startedAt).toISOString().slice(0, 10),
    mode: t.mode ?? null,
    pushScore: trustedG(t) ? t.hardScore ?? null : null,
    boostRecoveryMs: med((t.boostRetention ?? []).map((b) => b.ms)),
    iatRiseC: r1(med((t.pullAB ?? []).map((p) => p.catRise))),
    boostTaperPct: r1(med((t.pullAB ?? []).map((p) => p.taperPct))),
    knockEvents: t.health && t.health.knockMeasured !== false ? t.health.knockEvents ?? 0 : null,
    heatSoakSec: t.health ? t.health.heatSoakSec ?? 0 : null,
    roughShiftPct: canCoachRevMatch(t.revMatchBy) && sh.length >= 3 ? Math.round((sh.filter((s) => s.quality === 'rough').length / sh.length) * 100) : null,
  };
}

const DEF: { key: TrendKey; label: string; unit: string; better: TrendMetric['better']; floor: number }[] = [
  { key: 'knockEvents', label: 'Knock events', unit: '', better: 'lower', floor: 1 },
  { key: 'iatRiseC', label: 'Charge-air rise per pull', unit: '°C', better: 'lower', floor: 1 },
  { key: 'heatSoakSec', label: 'Heat-soak time', unit: 's', better: 'lower', floor: 20 },
  { key: 'boostRecoveryMs', label: 'Post-shift boost recovery', unit: 'ms', better: 'lower', floor: 50 },
  { key: 'boostTaperPct', label: 'Boost taper in pulls', unit: '%', better: 'lower', floor: 2 },
  { key: 'roughShiftPct', label: 'Rough shifts', unit: '%', better: 'lower', floor: 10 },
  { key: 'pushScore', label: 'Push Score', unit: '', better: 'neither', floor: 5 },
];

/**
 * Compare `current` with up to `max` earlier comparable drives (not errands; simulated drives only compare
 * with simulated ones and real with real). A change counts when it beats both 10 % and a per-metric floor.
 */
export function computeTrends(current: TrendTrip, history: TrendTrip[], max = 10): Trends {
  const sim = current.source === 'sim';
  const peers = history
    .filter((t) => t.id !== current.id && t.startedAt < current.startedAt && !t.short && (t.source === 'sim') === sim)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, max);
  const rows = peers.map(trendRow).reverse();
  const cur = trendRow(current);
  const metrics: TrendMetric[] = DEF.map((d) => {
    const past = rows.map((r) => r[d.key]);
    const have = past.filter((x) => x != null) as number[];
    const base = have.length >= 2 ? med(have) : null;
    const c = cur[d.key];
    const delta = c != null && base != null ? Math.round((c - base) * 10) / 10 : null;
    let verdict: TrendMetric['verdict'] = 'n/a';
    if (c != null && base == null) verdict = 'new';
    else if (delta != null) {
      const big = Math.abs(delta) >= Math.max(d.floor, Math.abs(base!) * 0.1);
      verdict = !big || d.better === 'neither' ? 'steady' : (delta < 0) === (d.better === 'lower') ? 'improved' : 'regressed';
    }
    return { key: d.key, label: d.label, unit: d.unit, better: d.better, current: c, baseline: base == null ? null : Math.round(base * 10) / 10, n: have.length, delta, verdict, series: [...past, c] };
  });
  return { trips: peers.length, metrics, lines: trendLines(metrics, peers.length), rows };
}

const fmt = (v: number, unit: string) => `${Math.round(v * 10) / 10}${unit ? (unit === '%' ? '%' : ` ${unit}`) : ''}`;

/** Short, factual sentences (metric units) for prompts and the on-device debrief. Regressions first. */
export function trendLines(metrics: TrendMetric[], trips: number): string[] {
  if (!trips) return [];
  const out: string[] = [];
  for (const m of metrics.filter((x) => x.verdict === 'regressed')) out.push(`${m.label} got worse: ${fmt(m.current!, m.unit)} vs ${fmt(m.baseline!, m.unit)} typical over the last ${m.n} drives.`);
  for (const m of metrics.filter((x) => x.verdict === 'improved')) out.push(`${m.label} improved: ${fmt(m.current!, m.unit)} vs ${fmt(m.baseline!, m.unit)} typical over the last ${m.n} drives.`);
  const ps = metrics.find((x) => x.key === 'pushScore');
  if (ps && ps.current != null && ps.baseline != null) {
    const s = ps.series.filter((x): x is number => x != null);
    const dir = s.length >= 3 ? slope(s) : 0;
    out.push(`Push Score ${ps.current} vs ${ps.baseline} typical${Math.abs(dir) >= 1 ? `; trending ${dir > 0 ? 'up' : 'down'} about ${Math.abs(Math.round(dir))} points per drive` : ''}.`);
  }
  return out;
}

function slope(ys: number[]) {
  const n = ys.length, mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  ys.forEach((y, i) => { sxy += (i - mx) * (y - my); sxx += (i - mx) ** 2; });
  return sxx ? sxy / sxx : 0;
}
