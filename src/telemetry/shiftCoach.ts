/**
 * Mode-aware shift coach (phone cues). The rpm comes from the locked table in telemetry-core/shiftPoints.ts, the same
 * one the shift light and the watch use; this file only decides when to speak up:
 *
 *  Daily / regular: a single tap at the point, not with the foot off the gas.
 *  Backroad / sport: firm double pulse, never mid-corner (|gLat| > 0.35 g), only on half gas or more.
 *  Circuit / drag: urgent triple burst on 80 % gas or more.
 *  The engine passes the shift light's steady target and lead (shiftCues.ts), so this and the light fire together.
 * Your own upshift habits are still recorded (gear, throttle, grade), but they never move the shift points.
 */
import { Sample } from './types';
import { Settings } from './settings';
import { REDLINE } from './simModel';
import { shiftPointFor, type ShiftMode } from '../../packages/telemetry-core/src/shiftPoints';
import type { ShiftEvent } from './derived';

export type CoachCue = 'shiftDaily' | 'shiftSport' | 'shiftRace';
export type CoachOut = { cue: CoachCue | null; target: number | null; active: boolean };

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
}

// ---- live coach ----
export class ShiftCoach {
  habits = new ShiftHabits();
  private firedGearStint: number | null = null; // fire once per gear stint
  private prev: Sample | null = null;
  private elev: { d: number; alt: number }[] = []; // distance (m) vs altitude for grade
  private dist = 0;
  grade: number | null = null; // %
  private lastLockedThrottle = 0;

  /** Learn from a completed upshift (daily mode only: that's where habits mean "comfortable"). */
  onShift(e: ShiftEvent, mode: string) {
    if (mode !== 'daily' || e.kind !== 'up') return;
    this.habits.learn(e.from, e.rpmBefore, e.throttleBefore ?? this.lastLockedThrottle, this.grade, e.t);
  }

  feed(s: Sample, set: Settings, mode: ShiftMode, lightGas = false, aim?: { target: number | null; leadRpm: number }): CoachOut {
    const p = this.prev;
    this.prev = s;
    if (p) {
      const dt = (s.t - p.t) / 1000;
      if (dt > 0 && dt < 0.5) {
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
    const off: CoachOut = { cue: null, target: null, active: false };
    if (set.transmission !== 'MT' || g == null || g >= 6) { if (g == null) this.firedGearStint = null; return off; }
    if (this.firedGearStint !== null && this.firedGearStint !== g) this.firedGearStint = null;
    if (aim && aim.target == null) return off;

    const target = aim?.target ?? shiftPointFor(mode, g, lightGas ? 0 : s.throttle)!;
    let cue: CoachCue;
    if (mode === 'daily') {
      cue = 'shiftDaily';
      if (s.throttle < 5) return { ...off, target };
    } else if (mode === 'spirited') {
      cue = 'shiftSport';
      if (Math.abs(s.gLat) > 0.35) return { ...off, target: null }; // never mid-corner
      if (s.throttle < 5) return { ...off, target }; // the point follows the pedal, as in Daily
    } else if (mode === 'backroad') {
      cue = 'shiftSport';
      if (Math.abs(s.gLat) > 0.35) return { ...off, target: null }; // never mid-corner
      if (s.throttle < 50) return { ...off, target };
    } else {
      cue = 'shiftRace';
      if (s.throttle < 80) return { ...off, target };
    }
    const active = s.rpm + (aim?.leadRpm ?? 0) >= target;
    const fire = active && this.firedGearStint !== g;
    if (fire) this.firedGearStint = g;
    return { cue: fire ? cue : null, target, active };
  }
}
