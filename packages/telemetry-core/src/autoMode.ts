/**
 * AUTO driving mode, Jay's rules of 2026-12-24. It picks between two sets of shift points (shiftPoints.ts):
 *   AUTO · DAILY     Daily, blended by the gas pedal
 *   AUTO · BACKROAD  Backroad
 * Circuit and Drag are only ever picked by hand. Every other feature (downshift advice, drag timers, trip filing) behaves
 * as Daily.
 *
 *   Warm-up lock      coolant under 170 °F: Daily, light gas, whatever the pedal does. No coolant reading counts as cold.
 *   Daily → Backroad  coolant warm, oil at 175 °F (when the car reports it), and either the gas over 70 % for 1.0 s or two upshifts in a row above 4,800 rpm.
 *   Backroad → Daily  45 s in a row with the gas under 40 % and no boost spike.
 * Oil only holds back Backroad, not the rest of Daily: on 3 of Jay's 10 replayed drives it never reached 175 °F. It only has
 * to get there once, because it can dip again on an easy drive, and it must hold for 10 s, because a trip's first reading
 * can still be the previous drive's. A car that has sent no oil reading after a minute is taken as not reporting it.
 * boostSpikeKpa (3 psi) comes from Jay's 12 drives, Dec 13-24: with the gas under 40 %, boost stayed below 0.4 psi 99.5 % of the time.
 *
 * While a shift cue is armed (ready / shift / over-rev) nothing switches: the change waits for the pull to end, so the target
 * never moves mid-pull. ShiftTargetHold freezes the target value itself for the same window.
 */
export type AutoEff = 'daily' | 'backroad';
export type AutoModeIn = {
  t: number; kph: number;
  /** gas pedal, % */
  throttle: number;
  boostKpa: number; coolC: number | null; oilC: number | null;
  /** rpm a shift up left the old gear at, on the sample it's reported; 'down' for a downshift */
  shift?: number | 'down' | null;
  /** a shift cue is armed: the shift light has given Get Ready (ready / shift / over-rev) */
  armed: boolean;
};
/** cold: the warm-up lock is on, so the target is Daily's light-gas row */
export type AutoModeOut = { eff: AutoEff; cold: boolean; since: number; changed: boolean; reason: string };

export const AUTO_MODE = {
  coolantWarmC: (170 - 32) / 1.8, oilWarmC: (175 - 32) / 1.8, oilWarmMs: 10_000, oilWaitMs: 60_000,
  gas: 70, gasMs: 1000, upshiftRpm: 4800, upshifts: 2, minKph: 10,
  calmGas: 40, boostSpikeKpa: 20.7, calmMs: 45_000,
} as const;

export class AutoMode {
  private eff: AutoEff = 'daily';
  private since: number | null = null;
  private startedAt: number | null = null;
  private lastAt: number | null = null;
  private oilSince: number | null = null;
  private oilWarm = false;
  private gasSince: number | null = null;
  private calmSince: number | null = null;
  private highUpshifts = 0;
  private wanted: string | null = null; // why Backroad is due, kept while a cue is armed
  private reason = 'starting in Daily';

  get current(): AutoEff { return this.eff; }

  feed(i: AutoModeIn): AutoModeOut {
    const A = AUTO_MODE;
    this.since ??= i.t;
    this.startedAt ??= i.t;
    // time without telemetry proves neither a hard push nor calm driving
    if (this.lastAt != null && (i.t <= this.lastAt || i.t - this.lastAt > 1000)) this.gasSince = this.calmSince = this.oilSince = null;
    this.lastAt = i.t;

    if (i.oilC == null || i.oilC < A.oilWarmC) this.oilSince = null;
    else if (i.t - (this.oilSince ??= i.t) >= A.oilWarmMs) this.oilWarm = true;
    const cold = i.coolC == null || i.coolC < A.coolantWarmC;
    const ready = !cold && (this.oilWarm || (i.oilC == null && i.t - this.startedAt >= A.oilWaitMs));

    if (i.throttle > A.gas && i.kph >= A.minKph) this.gasSince ??= i.t; else this.gasSince = null;
    if (i.throttle < A.calmGas && i.boostKpa < A.boostSpikeKpa) this.calmSince ??= i.t; else this.calmSince = null;
    if (i.shift != null) this.highUpshifts = typeof i.shift === 'number' && i.shift > A.upshiftRpm ? this.highUpshifts + 1 : 0;

    if (!ready) { this.gasSince = null; this.highUpshifts = 0; this.wanted = null; }
    else if (this.gasSince != null && i.t - this.gasSince >= A.gasMs) this.wanted = `gas over ${A.gas} % for ${(A.gasMs / 1000).toFixed(1)} s`;
    else if (this.highUpshifts >= A.upshifts) this.wanted = `${A.upshifts} upshifts in a row above ${A.upshiftRpm.toLocaleString('en-US')} rpm`;

    let changed = false;
    if (!i.armed) {
      if (this.eff === 'daily' && this.wanted) { this.to('backroad', i.t, this.wanted); changed = true; }
      else if (this.eff === 'backroad' && cold) { this.to('daily', i.t, 'engine not warm'); changed = true; }
      else if (this.eff === 'backroad' && this.calmSince != null && i.t - this.calmSince >= A.calmMs) { this.to('daily', i.t, `${A.calmMs / 1000} s of calm driving`); changed = true; }
      this.wanted = null;
    }
    return { eff: this.eff, cold, since: this.since, changed, reason: this.reason };
  }

  private to(eff: AutoEff, t: number, why: string) { this.eff = eff; this.since = t; this.reason = why; this.highUpshifts = 0; }
}

/**
 * Keeps the shift target fixed from the moment a cue arms until the pull ends (Get Ready / Shift / Over-rev are over) or the gear
 * changes, so a load-based target (Street rises with pedal) or a mode switch can't move the cue mid-pull.
 */
export class ShiftTargetHold {
  private held: { target: number; gear: number | null } | null = null;
  feed(target: number | null, gear: number | null, armed: boolean): number | null {
    if (target == null) { this.held = null; return null; }
    if (!armed) { this.held = null; return target; }
    if (!this.held || this.held.gear !== gear) this.held = { target, gear };
    return this.held.target;
  }
  reset() { this.held = null; }
}

/** Label for the mode chip: "AUTO · DAILY" / "AUTO · BACKROAD". */
export const autoLabel = (eff: AutoEff) => `AUTO · ${eff === 'backroad' ? 'BACKROAD' : 'DAILY'}`;
