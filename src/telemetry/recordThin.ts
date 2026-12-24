import { Sample } from './types';

/** quiet driving is stored at about this spacing when readings come faster (Coach / streaming reads 15-25 a second) */
export const QUIET_MS = 120;
const BUSY_MS = 1500;

/**
 * Every reading around pedal work is recorded; steady cruising is thinned to ~8 a second, so faster polling doesn't make
 * trips several times bigger. Slower adapters are untouched. The screens always see every reading.
 */
export class RecordThin {
  private last: Sample | null = null;
  private busyUntil = 0;
  private fresh = new Set<string>();
  private seen: Sample | null = null;
  keep(s: Sample): boolean {
    const p = this.seen;
    this.seen = s;
    if (p && (s.t < p.t || (s.v.clutchSw ?? 0) !== (p.v.clutchSw ?? 0) || s.gear !== p.gear || Math.abs(s.throttle - p.throttle) >= 4)) this.busyUntil = s.t + BUSY_MS;
    const keep = !this.last || s.t < this.last.t || s.t - this.last.t >= QUIET_MS || s.t <= this.busyUntil || (s.v.clutchSw ?? 0) >= 0.5;
    if (!keep) { s.fresh?.forEach((k) => this.fresh.add(k)); return false; }
    // channels read since the last stored sample stay marked as new readings
    if (this.fresh.size) { s.fresh = [...new Set([...this.fresh, ...(s.fresh ?? [])])]; this.fresh.clear(); }
    this.last = s;
    return true;
  }
}
