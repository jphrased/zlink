/**
 * Mode-aware shift coach (phone + Galaxy Watch haptics).
 *
 *  Daily / regular: learns YOUR upshift rpm per (gear, throttle band, road grade band) over the
 *    first 5+ trips, then gives a single crisp tap when you reach your own sweet spot.
 *  Backroad / sport: shift point from throttle rate and boost build-up; never buzzes mid-corner
 *    (|gLat| > 0.35 g); firm double pulse.
 *  Circuit / drag: the rpm where upshifting puts more torque at the wheels than holding the gear,
 *    from the 6MT ratios and the VR30DDTT torque curve (or your own virtual-dyno curve), fired early
 *    by a reaction lead (default 250 ms × current rpm rise rate); urgent triple burst.
 */
import { Sample } from './types';
import { Settings } from './settings';
import { MT_RATIOS, REDLINE } from './simModel';
import type { ShiftEvent } from './derived';

export type CoachCue = 'shiftDaily' | 'shiftSport' | 'shiftRace';
export type CoachOut = { cue: CoachCue | null; target: number | null; active: boolean; learned: boolean };

// ---- torque model ----
/** Published-shape VR30DDTT (400-hp) crank torque, lb-ft by rpm. Replaced by a dyno curve when one exists. */
const STOCK_TQ: [number, number][] = [[1000, 220], [1600, 350], [5600, 350], [6000, 340], [6400, 328], [6800, 300], [7000, 285]];
function tqAt(curve: [number, number][], rpm: number) {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (rpm <= curve[i][0]) { const [r0, t0] = curve[i - 1], [r1, t1] = curve[i]; return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0); }
  }
  return curve[curve.length - 1][1];
}

/**
 * Optimal upshift rpm per gear (index 0 = 1→2). Upshift once wheel torque in the next gear at the
 * landing rpm beats wheel torque in this gear. With the VR30's flat torque that is usually at the limiter.
 */
export function optimalShiftRpms(curve: [number, number][] = STOCK_TQ, limit = REDLINE - 100): number[] {
  const out: number[] = [];
  for (let g = 0; g < MT_RATIOS.length - 1; g++) {
    const a = MT_RATIOS[g], b = MT_RATIOS[g + 1];
    let best = limit;
    for (let r = 4500; r <= limit; r += 25) {
      if (tqAt(curve, r) * a < tqAt(curve, (r * b) / a) * b) { best = r; break; }
    }
    out.push(best);
  }
  return out;
}

/** Turn a virtual-dyno curve (whp by rpm) into a torque shape for the coach. */
export const curveFromDyno = (c: { rpm: number; tq: number }[]): [number, number][] =>
  c.length >= 4 ? c.map((p) => [p.rpm, p.tq] as [number, number]) : STOCK_TQ;

// ---- learned habits ----
export type HabitCell = { key: string; gear: number; thr: number; grade: number; n: number; mean: number; m2: number; updatedAt: number };
export const thrBand = (t: number) => (t < 15 ? 0 : t < 30 ? 1 : t < 50 ? 2 : 3);
export const gradeBand = (g: number | null) => (g == null ? 1 : g < -3 ? 0 : g > 3 ? 2 : 1);
const cellKey = (gear: number, thr: number, grade: number) => `${gear}:${thr}:${grade}`;

export class ShiftHabits {
  cells = new Map<string, HabitCell>();
  trips = 0; // trips that contributed at least one shift
  private touchedThisTrip = false;

  learn(gear: number, rpm: number, throttle: number, grade: number | null, t = Date.now()) {
    if (rpm < 1500 || rpm > REDLINE) return;
    const k = cellKey(gear, thrBand(throttle), gradeBand(grade));
    const c = this.cells.get(k) ?? { key: k, gear, thr: thrBand(throttle), grade: gradeBand(grade), n: 0, mean: 0, m2: 0, updatedAt: t };
    // Welford, with a cap so habits can drift slowly over months
    const n = Math.min(c.n + 1, 40);
    const d = rpm - c.mean;
    c.mean += d / n;
    c.m2 = Math.max(0, c.m2 + d * (rpm - c.mean));
    c.n = n; c.updatedAt = t;
    this.cells.set(k, c);
    this.touchedThisTrip = true;
  }
  endTrip() { if (this.touchedThisTrip) this.trips++; this.touchedThisTrip = false; }
  get learned() { return this.trips >= 5; }

  /** Learned rpm for this situation: exact cell, else same gear+throttle, else same gear. */
  lookup(gear: number, throttle: number, grade: number | null): number | null {
    if (!this.learned) return null;
    const tb = thrBand(throttle), gb = gradeBand(grade);
    const exact = this.cells.get(cellKey(gear, tb, gb));
    if (exact && exact.n >= 3) return exact.mean;
    const near = [...this.cells.values()].filter((c) => c.gear === gear && c.n >= 3);
    const sameThr = near.filter((c) => c.thr === tb);
    const pool = sameThr.length ? sameThr : near;
    if (!pool.length) return null;
    const w = pool.reduce((a, c) => a + c.n, 0);
    // uphill: hold the gear a little longer, downhill: shift a little earlier
    return pool.reduce((a, c) => a + c.mean * c.n, 0) / w + (gb - 1) * 150;
  }
}

/**
 * Circuit / Drag shift point. Default is Match My Dash: the rpm you set in the Z's cluster shift
 * indicator, so the phone bar, the wrist buzz and the dash light agree. Custom by gear: one rpm per gear.
 * 'limiter' keeps the old torque-crossover rule (usually near the limiter on the VR30).
 */
export function raceShiftTarget(gear: number, set: Pick<Settings, 'shiftTarget' | 'dashShiftRpm' | 'perGearShiftRpm'>, optimal: number[] = optimalShiftRpms()): number {
  const clamp = (r: number) => Math.max(3000, Math.min(REDLINE - 50, r));
  if (set.shiftTarget === 'dash') return clamp(set.dashShiftRpm);
  if (set.shiftTarget === 'perGear') return clamp(set.perGearShiftRpm[gear - 1] ?? set.dashShiftRpm);
  return optimal[gear - 1];
}

// ---- live coach ----
export class ShiftCoach {
  habits = new ShiftHabits();
  private optimal = optimalShiftRpms();
  private firedGearStint: number | null = null; // fire once per gear stint
  private prev: Sample | null = null;
  private rpmRate = 0; // rpm/s, smoothed
  private thrRate = 0; // %/s
  private boostRate = 0; // kPa/s
  private elev: { d: number; alt: number }[] = []; // distance (m) vs altitude for grade
  private dist = 0;
  grade: number | null = null; // %
  private lastLockedThrottle = 0;

  setTorqueCurve(c: [number, number][]) { this.optimal = optimalShiftRpms(c); }

  /** Learn from a completed upshift (daily mode only: that's where habits mean "comfortable"). */
  onShift(e: ShiftEvent, mode: string) {
    if (mode !== 'daily' || e.kind !== 'up') return;
    this.habits.learn(e.from, e.rpmBefore, this.lastLockedThrottle, this.grade, e.t);
  }

  feed(s: Sample, set: Settings, mode: string): CoachOut {
    const p = this.prev;
    this.prev = s;
    if (p) {
      const dt = (s.t - p.t) / 1000;
      if (dt > 0 && dt < 0.5) {
        const k = Math.min(1, dt * 6);
        this.rpmRate += ((s.rpm - p.rpm) / dt - this.rpmRate) * k;
        this.thrRate += ((s.throttle - p.throttle) / dt - this.thrRate) * k;
        this.boostRate += ((s.boost - p.boost) / dt - this.boostRate) * k;
        this.dist += ((s.speed + p.speed) / 2 / 3.6) * dt;
      }
    }
    if (s.alt != null) {
      this.elev.push({ d: this.dist, alt: s.alt });
      while (this.elev.length > 2 && this.dist - this.elev[0].d > 150) this.elev.shift();
      const span = this.dist - this.elev[0].d;
      if (span > 60) this.grade = Math.max(-15, Math.min(15, ((s.alt - this.elev[0].alt) / span) * 100));
    }
    const g = s.gear;
    if (g != null) this.lastLockedThrottle = s.throttle;
    const off: CoachOut = { cue: null, target: null, active: false, learned: this.habits.learned };
    if (set.transmission !== 'MT' || g == null || g >= 6) { if (g == null) this.firedGearStint = null; return off; }
    if (this.firedGearStint !== null && this.firedGearStint !== g) this.firedGearStint = null;

    let target: number | null = null, cue: CoachCue;
    if (mode === 'daily') {
      cue = 'shiftDaily';
      target = this.habits.lookup(g, s.throttle, this.grade) ?? Math.min(3200, 2400 + s.throttle * 15 + Math.max(0, this.grade ?? 0) * 60);
      if (s.throttle < 5) return { ...off, target };
    } else if (mode === 'backroad') {
      cue = 'shiftSport';
      if (Math.abs(s.gLat) > 0.35) return { ...off, target: null }; // never mid-corner
      // flooring it quickly or still spooling → hold longer; part throttle → earlier
      const base = 5200 + 1200 * (s.throttle / 100);
      const hold = (this.thrRate > 150 ? 200 : 0) + (this.boostRate > 25 ? 250 : 0);
      target = Math.min(this.optimal[g - 1], base + hold);
      if (s.throttle < 50) return { ...off, target };
    } else {
      cue = 'shiftRace';
      target = raceShiftTarget(g, set, this.optimal);
      if (s.throttle < 80) return { ...off, target };
      // reaction lead: fire this much early so the hand moves at the right time
      target -= Math.max(0, this.rpmRate) * (set.shiftLeadMs / 1000);
    }
    const active = s.rpm >= target;
    const fire = active && this.firedGearStint !== g;
    if (fire) this.firedGearStint = g;
    return { cue: fire ? cue : null, target, active, learned: this.habits.learned };
  }
}
