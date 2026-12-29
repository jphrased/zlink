/**
 * Downshift advisor for the Coach (6MT). The upshift side is the shift light; this tells you when a LOWER gear is the
 * right one and which rpm to blip to. Same idea as factory gear-shift indicators (GSI): compare the rpm you are at
 * with the rpm each lower gear would give at this road speed, and only ever suggest a gear that is safe to land in.
 *
 *   1. Lugging: rpm below the mode's floor while you ask for power (pedal > 35 %), e.g. 1,300 rpm in 6th flooring it.
 *      Off boost, slow to respond. → the highest lower gear that lands at or above the "pull" rpm.
 *   2. Slowing down: braking or coasting hard (≥ 0.2 g for ~0.4 s, foot off) with rpm falling under the floor.
 *      → the next lower gear (one at a time, heel-toe / rev-match), shown with its blip rpm. Not in Daily or Spirited mode.
 *   3. Never a money shift: a gear whose landing rpm would pass the mode's ceiling (and redline − 500) is never
 *      suggested, even if you are lugging. Under 15 km/h nothing is suggested (clutch in, rolling to a stop).
 *   4. Never 1st while rolling, and nothing new with the clutch already down: 12 of the 16 cues on the Dec 26 drives pointed
 *      at 1st while pulling away, 7 of 16 came with the pedal down.
 * A cue is held at least 600 ms so it can be read, and clears once the gear changes or the reason goes away for 1 s.
 * Pure: tested in test/downshift.test.ts.
 */
import { FS6R31A, REDLINE, rpmAt } from './gearRatio';

export type DownMode = 'daily' | 'spirited' | 'backroad' | 'circuit' | 'drag';
export type DownReason = 'lugging' | 'braking';
export type DownCue = { gear: number; blipRpm: number; reason: DownReason };
export type DownIn = { t: number; rpm: number; gear: number | null; kph: number; pedal: number; gLon: number; mode: DownMode; tireCircM: number; /** the car's clutch switch: pressed */ clutchIn?: boolean };

/** floor = below this is "too low", pull = where a lugging downshift should land, ceiling = highest safe landing rpm */
export const DOWN_BANDS: Record<DownMode, { floor: number; pull: number; ceiling: number }> = {
  daily: { floor: 1_300, pull: 2_200, ceiling: 4_500 },
  spirited: { floor: 2_000, pull: 3_000, ceiling: 5_200 },
  backroad: { floor: 2_800, pull: 3_800, ceiling: 6_000 },
  circuit: { floor: 3_800, pull: 4_800, ceiling: 6_300 },
  drag: { floor: 3_800, pull: 4_800, ceiling: 6_300 },
};
export const DOWN = { minKph: 15, lugPedal: 35, decelG: 0.2, decelMs: 400, coastPedal: 5, holdMs: 600, clearMs: 1_000, redlineMargin: 500 } as const;

/** Landing rpm for each lower gear (down to 2nd) at this speed; the safe ones only. */
export function safeLowerGears(gear: number, kph: number, tireCircM: number, ceiling: number): { gear: number; rpm: number }[] {
  const out: { gear: number; rpm: number }[] = [];
  for (let g = gear - 1; g >= 2; g--) {
    const rpm = Math.round(rpmAt(g, kph, tireCircM));
    if (rpm > Math.min(ceiling, REDLINE - DOWN.redlineMargin)) break; // lower gears only rev higher
    out.push({ gear: g, rpm });
  }
  return out;
}

/** One decision for this sample, no memory (the class below adds hold/clear timing). */
export function downshiftNow(i: Omit<DownIn, 't'>, decelHeld: boolean): DownCue | null {
  const g = i.gear;
  if (g == null || g <= 2 || i.clutchIn || g > FS6R31A.ratios.length || i.kph < DOWN.minKph) return null;
  const b = DOWN_BANDS[i.mode];
  if (i.rpm >= b.floor) return null;
  const safe = safeLowerGears(g, i.kph, i.tireCircM, b.ceiling);
  if (!safe.length) return null;
  if (i.pedal >= DOWN.lugPedal) {
    // highest lower gear that lands in the pull band; else the lowest safe one
    const pick = safe.find((s) => s.rpm >= b.pull) ?? safe[safe.length - 1];
    return { gear: pick.gear, blipRpm: pick.rpm, reason: 'lugging' };
  }
  // braking cues only when you're driving for it: in Daily and Spirited they'd nag at every red light you coast up to
  if (i.mode !== 'daily' && i.mode !== 'spirited' && decelHeld && i.pedal <= DOWN.coastPedal) return { gear: safe[0].gear, blipRpm: safe[0].rpm, reason: 'braking' };
  return null;
}

export class DownshiftAdvisor {
  private decelSince: number | null = null;
  private cue: DownCue | null = null;
  private cueAt = 0;
  private quietSince: number | null = null;
  private cueGearFrom: number | null = null;

  feed(i: DownIn): DownCue | null {
    if (-i.gLon >= DOWN.decelG) this.decelSince ??= i.t; else this.decelSince = null;
    const decelHeld = this.decelSince != null && i.t - this.decelSince >= DOWN.decelMs;
    const now = downshiftNow(i, decelHeld);
    // gear changed since the cue (you shifted): clear right away
    if (this.cue && i.gear != null && i.gear !== this.cueGearFrom) { this.cue = null; this.quietSince = null; }
    if (now) {
      this.quietSince = null;
      if (!this.cue || now.gear !== this.cue.gear) { this.cueAt = i.t; this.cueGearFrom = i.gear; }
      this.cue = now;
      return this.cue;
    }
    if (!this.cue) return null;
    this.quietSince ??= i.t;
    if (i.t - this.cueAt < DOWN.holdMs || i.t - this.quietSince < DOWN.clearMs) {
      // keep showing, but refresh the blip rpm for the current speed
      const rpm = Math.round(rpmAt(this.cue.gear, i.kph, i.tireCircM));
      return (this.cue = { ...this.cue, blipRpm: rpm });
    }
    this.cue = null; this.quietSince = null;
    return null;
  }
}
