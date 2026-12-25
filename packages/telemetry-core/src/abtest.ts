/**
 * Setup A/B test: compare comparable full-throttle pulls before and after a logged mod.
 *  - Power (intake, tune, exhaust): elapsed time through the same rpm window in the same gear,
 *    spool rpm, boost taper, peak WHP.
 *  - Cooling (heat exchanger, intercooler): charge-air temperature rise per pull and recovery
 *    time (seconds for CAT to fall back near its pre-pull value).
 * Pulls are only compared if they're in the same gear, at similar ambient temperature
 * (within ±8 °C of the shared median) and on near-flat road (|slope| < 2 %).
 */
import type { Sample } from './types';
import type { Pull } from './dyno';

export type PullAB = {
  tripId: number; t: number; gear: number;
  ambientC: number | null; slopePct: number | null;
  w3065: number | null; // seconds 3,000 → 6,500 rpm
  w4065: number | null; // seconds 4,500 → 6,500 rpm (through-the-gears pulls start higher)
  spoolRpm: number | null; // rpm where boost first reaches 90 % of the pull's peak
  taperPct: number | null; // boost lost from peak to the end of the pull
  peakWhp: number;
  catStart: number | null; catRise: number | null; // °C
  catRecoverSec: number | null; // to within 2 °C of the start, max 180 s
  /** v0.8: saved from Drag mode with "Save as labeled pull" */
  label?: string | null;
};

/** A labeled pull (start/end time saved from Drag mode) as a Pull over this trip's samples. null if it doesn't fit. */
export function labeledToPull(s: Sample[], t0: number, t1: number): Pull | null {
  let a = s.findIndex((x) => x.t >= t0); if (a < 0) return null;
  let b = a; while (b < s.length - 1 && s[b + 1].t <= t1) b++;
  if (b - a < 5) return null;
  const gears = s.slice(a, b + 1).map((x) => x.gear).filter((g): g is number => g != null);
  const counts = new Map<number, number>(); gears.forEach((g) => counts.set(g, (counts.get(g) ?? 0) + 1));
  const gear = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
  return { t: s[a].t, gear, startIdx: a, endIdx: b, rpmFrom: s[a].rpm, rpmTo: s[b].rpm, seconds: (s[b].t - s[a].t) / 1000, peakWhp: 0, peakWhpRpm: 0, peakTq: 0, peakTqRpm: 0, corrected: false, quality: 0.5, curve: [] };
}

const cat = (s: Sample) => s.v.cact ?? s.v.iat ?? null;

function crossTime(s: Sample[], a: number, b: number, rpm: number): number | null {
  for (let k = a + 1; k <= b; k++) {
    if (s[k - 1].rpm < rpm && s[k].rpm >= rpm) {
      const f = (rpm - s[k - 1].rpm) / Math.max(1, s[k].rpm - s[k - 1].rpm);
      return s[k - 1].t + f * (s[k].t - s[k - 1].t);
    }
  }
  return s[a].rpm >= rpm && s[a].rpm < rpm + 150 ? s[a].t : null;
}

export function pullMetrics(tripId: number, s: Sample[], p: Pull, ambientC: number | null): PullAB {
  const a = p.startIdx, b = Math.min(p.endIdx, s.length - 1);
  const win = (lo: number, hi: number) => { const t0 = crossTime(s, a, b, lo), t1 = crossTime(s, a, b, hi); return t0 != null && t1 != null && t1 > t0 ? Math.round((t1 - t0) / 10) / 100 : null; };
  let peak = -Infinity; for (let k = a; k <= b; k++) peak = Math.max(peak, s[k].boost);
  let spoolRpm: number | null = null;
  if (peak > 20) for (let k = a; k <= b; k++) if (s[k].boost >= 0.9 * peak) { spoolRpm = Math.round(s[k].rpm / 50) * 50; break; }
  const end = s[b].boost;
  const taperPct = peak > 20 ? Math.round(((peak - end) / peak) * 1000) / 10 : null;
  const c0 = cat(s[a]);
  let cMax = c0 ?? -Infinity; for (let k = a; k <= b; k++) { const c = cat(s[k]); if (c != null) cMax = Math.max(cMax, c); }
  let recover: number | null = null;
  if (c0 != null) for (let k = b; k < s.length && s[k].t - s[b].t < 180000; k++) { const c = cat(s[k]); if (c != null && c <= c0 + 2) { recover = Math.round((s[k].t - s[b].t) / 100) / 10; break; } }
  const alt0 = s[a].alt, alt1 = s[b].alt;
  let dist = 0; for (let k = a + 1; k <= b; k++) dist += ((s[k].speed + s[k - 1].speed) / 2 / 3.6) * ((s[k].t - s[k - 1].t) / 1000);
  const slopePct = alt0 != null && alt1 != null && dist > 30 ? Math.round(((alt1 - alt0) / dist) * 1000) / 10 : null;
  return {
    tripId, t: p.t, gear: p.gear, ambientC: ambientC ?? s[a].v.ambient ?? null, slopePct,
    w3065: win(3000, 6500), w4065: win(4500, 6500), spoolRpm, taperPct, peakWhp: p.peakWhp,
    catStart: c0, catRise: c0 != null && Number.isFinite(cMax) ? Math.round((cMax - c0) * 10) / 10 : null, catRecoverSec: recover,
  };
}

export type Stat = { median: number; min: number; max: number; n: number } | null;
const stat = (xs: (number | null)[]): Stat => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x)).sort((p, q) => p - q);
  if (!v.length) return null;
  return { median: v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2, min: v[0], max: v[v.length - 1], n: v.length };
};

export type ABKind = 'power' | 'cooling';
export type ABRow = { key: string; label: string; unit: string; better: 'lower' | 'higher'; a: Stat; b: Stat };
export type ABResult = {
  kind: ABKind; gear: number | null;
  a: { n: number; ambient: Stat; slope: Stat; trips: number[] };
  b: { n: number; ambient: Stat; slope: Stat; trips: number[] };
  rows: ABRow[];
  note: string | null;
};

export const guessKind = (title: string): ABKind => (/heat ?ex|hx|intercool|\bic\b|radiator|cool|oil cooler/i.test(title) ? 'cooling' : 'power');

export function compareSetups(before: PullAB[], after: PullAB[], kind: ABKind): ABResult {
  const flat = (xs: PullAB[]) => xs.filter((p) => p.slopePct == null || Math.abs(p.slopePct) < 2);
  let A = flat(before), B = flat(after);
  // same gear: the one with the most pulls on both sides
  const gears = [3, 4].map((g) => ({ g, n: Math.min(A.filter((p) => p.gear === g).length, B.filter((p) => p.gear === g).length) })).sort((x, y) => y.n - x.n);
  const gear = gears[0].n > 0 ? gears[0].g : null;
  if (gear != null) { A = A.filter((p) => p.gear === gear); B = B.filter((p) => p.gear === gear); }
  // similar ambient
  const amb = stat([...A, ...B].map((p) => p.ambientC));
  if (amb) { const ok = (p: PullAB) => p.ambientC == null || Math.abs(p.ambientC - amb.median) <= 8; A = A.filter(ok); B = B.filter(ok); }
  const useW = stat(A.map((p) => p.w3065)) && stat(B.map((p) => p.w3065)) ? 'w3065' : 'w4065';
  const rows: ABRow[] = kind === 'power'
    ? [
      { key: useW, label: useW === 'w3065' ? 'Time 3,000–6,500 rpm' : 'Time 4,500–6,500 rpm', unit: 's', better: 'lower', a: stat(A.map((p) => p[useW])), b: stat(B.map((p) => p[useW])) },
      { key: 'spoolRpm', label: 'Spool (90 % boost)', unit: 'rpm', better: 'lower', a: stat(A.map((p) => p.spoolRpm)), b: stat(B.map((p) => p.spoolRpm)) },
      { key: 'taperPct', label: 'Boost taper', unit: '%', better: 'lower', a: stat(A.map((p) => p.taperPct)), b: stat(B.map((p) => p.taperPct)) },
      { key: 'peakWhp', label: 'Peak WHP (virtual dyno)', unit: 'whp', better: 'higher', a: stat(A.map((p) => p.peakWhp)), b: stat(B.map((p) => p.peakWhp)) },
    ]
    : [
      { key: 'catRise', label: 'Charge-air rise per pull', unit: '°C', better: 'lower', a: stat(A.map((p) => p.catRise)), b: stat(B.map((p) => p.catRise)) },
      { key: 'catRecoverSec', label: 'CAT recovery time', unit: 's', better: 'lower', a: stat(A.map((p) => p.catRecoverSec)), b: stat(B.map((p) => p.catRecoverSec)) },
      { key: 'catStart', label: 'CAT at pull start', unit: '°C', better: 'lower', a: stat(A.map((p) => p.catStart)), b: stat(B.map((p) => p.catStart)) },
    ];
  const side = (xs: PullAB[]) => ({ n: xs.length, ambient: stat(xs.map((p) => p.ambientC)), slope: stat(xs.map((p) => p.slopePct)), trips: [...new Set(xs.map((p) => p.tripId))] });
  const note = A.length < 2 || B.length < 2
    ? `Need at least 2 comparable pulls on each side (have ${A.length} before, ${B.length} after). Do a few full-throttle 3rd- or 4th-gear pulls on a flat road.`
    : null;
  return { kind, gear, a: side(A), b: side(B), rows, note };
}
