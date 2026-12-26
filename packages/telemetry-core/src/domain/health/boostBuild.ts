/**
 * Turbo response: how long boost takes to build from 10 to 50 kPa (1.5 to 7.3 psi) when the gas goes down.
 *
 * Timed from manifold pressure, which is read about five times a second; turbo speed comes too slowly for this. On the
 * 12 adapter drives of Dec 13 to 25 (2026) such a pull took 0.32 to 0.52 s. Only pulls that can be compared are timed:
 *  - 2,000 to 3,000 rpm at the start: lower or higher rpm changes the time far more than a tired turbo would
 *  - no boost in the 3 s before it: after a shift the turbos are still spinning and the pipes only have to refill
 *  - engine warm, gas held down all the way, rpm not dropping (no shift), no gap in the readings
 */
import type { Sample } from '../../types';
import { REGIME_RULES } from './regime';

export const BOOST_BUILD = {
  fromKpa: 10, toKpa: 50, minPedalPct: 60, rpm: [2000, 3000] as const,
  /** the turbos count as still spinning when boost was above spunKpa this recently */
  quietMs: 3000, spunKpa: 20,
  /** longest pause between two pressure readings: the crossings are interpolated between them */
  maxGapMs: 400,
};
const WARM_C = (REGIME_RULES.coldBelowF - 32) / 1.8;

/** Seconds for each comparable pull, in order. */
export function boostBuilds(samples: Sample[]): number[] {
  const R = BOOST_BUILD, recorded = samples.some((x) => x.fresh != null);
  // one point per pressure reading: a sample between two polls repeats the last one
  const p: Sample[] = [];
  for (const s of samples) {
    if (s.v.map == null) continue;
    const last = p[p.length - 1];
    if (!last || (recorded && s.fresh ? s.fresh.includes('map') : s.v.map !== last.v.map || s.t - last.t >= R.maxGapMs)) p.push(s);
  }
  const crossing = (a: Sample, b: Sample, kpa: number) => a.t + ((b.t - a.t) * (kpa - a.boost)) / (b.boost - a.boost);
  const out: number[] = [];
  for (let i = 1; i < p.length; i++) {
    const s = p[i];
    if (!(p[i - 1].boost < R.fromKpa && s.boost >= R.fromKpa)) continue;
    if (s.rpm < R.rpm[0] || s.rpm > R.rpm[1] || !(s.v.coolant >= WARM_C)) continue;
    const start = crossing(p[i - 1], s, R.fromKpa);
    let h = i - 1, quiet = true;
    while (quiet && h >= 0 && start - p[h].t < R.quietMs) { quiet = p[h].boost < R.spunKpa; h--; }
    if (!quiet || h < 0) continue; // h < 0: the drive hasn't been recorded for long enough to know
    let j = i;
    const steady = (k: number) => p[k].throttle >= R.minPedalPct && p[k].t - p[k - 1].t <= R.maxGapMs && (k === i || p[k].rpm >= s.rpm);
    while (j < p.length && steady(j) && p[j].boost < R.toKpa) j++;
    if (j >= p.length || !steady(j)) continue;
    out.push((crossing(p[j - 1], p[j], R.toKpa) - start) / 1000);
  }
  return out;
}
