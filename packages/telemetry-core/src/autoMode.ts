/**
 * AUTO driving mode, Jay's rules of 2026-12-24, with Spirited added 2026-12-29. It picks between three sets of shift points (shiftPoints.ts):
 *   AUTO · DAILY     Daily, blended by the gas pedal
 *   AUTO · SPIRITED  Spirited, blended by the gas pedal
 *   AUTO · BACKROAD  Backroad
 * Circuit and Drag are only ever picked by hand. Every other feature (downshift advice, drag timers, trip filing) behaves
 * as Daily.
 *
 *   Warm-up lock      coolant under 170 °F: Daily, light gas, whatever the pedal does. No coolant reading counts as cold.
 *   Daily → Spirited  coolant warm, oil at 140 °F (when the car reports it), and either the gas over 45 % for 1.0 s or one upshift above 3,500 rpm.
 *   any → Backroad    coolant warm, oil at 175 °F (when the car reports it), and either the gas over 70 % for 1.0 s or two upshifts in a row above 4,800 rpm.
 *   back to Daily     45 s in a row with the gas under 40 % and no boost spike.
 * Spirited is there because the Backroad rule alone almost never fired: on the drives of Dec 28 AUTO left Daily for 1 of 50
 * minutes, although the gas went over 40 % for a second or more 33 times.
 * Oil at 175 °F only holds back Backroad, not the rest of Daily: on 3 of Jay's 10 replayed drives it never reached 175 °F. It only has
 * to get there once, because it can dip again on an easy drive, and it must hold for 10 s, because a trip's first reading
 * can still be the previous drive's. A car that has sent no oil reading after a minute is taken as not reporting it.
 * boostSpikeKpa (3 psi) comes from Jay's 12 drives, Dec 13-24: with the gas under 40 %, boost stayed below 0.4 psi 99.5 % of the time.
 *
 * While a shift cue is armed (ready / shift / over-rev) nothing switches: the change waits for the pull to end, so the target
 * never moves mid-pull. ShiftTargetHold (shiftCues.ts) keeps the value itself steady.
 */
export type AutoEff = 'daily' | 'spirited' | 'backroad';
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
  spiritedOilC: (140 - 32) / 1.8, spiritedGas: 45, spiritedGasMs: 1000, spiritedUpshiftRpm: 3500,
  calmGas: 40, boostSpikeKpa: 20.7, calmMs: 45_000,
} as const;

export class AutoMode {
  private eff: AutoEff = 'daily';
  private since: number | null = null;
  private startedAt: number | null = null;
  private lastAt: number | null = null;
  private oilSince: number | null = null;
  private oilWarm = false;
  private oilMildSince: number | null = null;
  private oilMild = false; // warm enough for Spirited
  private gasSince: number | null = null;
  private calmSince: number | null = null;
  private spiritedGasSince: number | null = null;
  private highUpshifts = 0;
  private wanted: { eff: AutoEff; why: string } | null = null; // the livelier mode that is due, kept while a cue is armed
  private reason = 'starting in Daily';

  get current(): AutoEff { return this.eff; }

  feed(i: AutoModeIn): AutoModeOut {
    const A = AUTO_MODE;
    this.since ??= i.t;
    this.startedAt ??= i.t;
    // time without telemetry proves neither a hard push nor calm driving
    if (this.lastAt != null && (i.t <= this.lastAt || i.t - this.lastAt > 1000)) this.gasSince = this.spiritedGasSince = this.calmSince = this.oilSince = this.oilMildSince = null;
    this.lastAt = i.t;

    if (i.oilC == null || i.oilC < A.oilWarmC) this.oilSince = null;
    else if (i.t - (this.oilSince ??= i.t) >= A.oilWarmMs) this.oilWarm = true;
    if (i.oilC == null || i.oilC < A.spiritedOilC) this.oilMildSince = null;
    else if (i.t - (this.oilMildSince ??= i.t) >= A.oilWarmMs) this.oilMild = true;
    const cold = i.coolC == null || i.coolC < A.coolantWarmC;
    const noOil = i.oilC == null && i.t - this.startedAt >= A.oilWaitMs;
    const ready = !cold && (this.oilWarm || noOil);
    const spiritedReady = !cold && (this.oilMild || noOil);

    if (i.throttle > A.gas && i.kph >= A.minKph) this.gasSince ??= i.t; else this.gasSince = null;
    if (i.throttle > A.spiritedGas && i.kph >= A.minKph) this.spiritedGasSince ??= i.t; else this.spiritedGasSince = null;
    if (i.throttle < A.calmGas && i.boostKpa < A.boostSpikeKpa) this.calmSince ??= i.t; else this.calmSince = null;
    if (i.shift != null) this.highUpshifts = typeof i.shift === 'number' && i.shift > A.upshiftRpm ? this.highUpshifts + 1 : 0;

    if (!ready) { this.gasSince = null; this.highUpshifts = 0; }
    if (!spiritedReady) { this.spiritedGasSince = null; this.wanted = null; }
    const gasWhy = (gas: number, ms: number) => `gas over ${gas} % for ${(ms / 1000).toFixed(1)} s`;
    if (this.gasSince != null && i.t - this.gasSince >= A.gasMs) this.wanted = { eff: 'backroad', why: gasWhy(A.gas, A.gasMs) };
    else if (this.highUpshifts >= A.upshifts) this.wanted = { eff: 'backroad', why: `${A.upshifts} upshifts in a row above ${A.upshiftRpm.toLocaleString('en-US')} rpm` };
    else if (this.eff === 'daily' && this.wanted == null && spiritedReady) {
      if (this.spiritedGasSince != null && i.t - this.spiritedGasSince >= A.spiritedGasMs) this.wanted = { eff: 'spirited', why: gasWhy(A.spiritedGas, A.spiritedGasMs) };
      else if (typeof i.shift === 'number' && i.shift > A.spiritedUpshiftRpm) this.wanted = { eff: 'spirited', why: `upshift above ${A.spiritedUpshiftRpm.toLocaleString('en-US')} rpm` };
    }

    let changed = false;
    if (!i.armed) {
      if (this.wanted && this.eff !== 'backroad') { this.to(this.wanted.eff, i.t, this.wanted.why); changed = true; }
      else if (this.eff !== 'daily' && cold) { this.to('daily', i.t, 'engine not warm'); changed = true; }
      else if (this.eff !== 'daily' && this.calmSince != null && i.t - this.calmSince >= A.calmMs) { this.to('daily', i.t, `${A.calmMs / 1000} s of calm driving`); changed = true; }
      this.wanted = null;
    }
    return { eff: this.eff, cold, since: this.since, changed, reason: this.reason };
  }

  private to(eff: AutoEff, t: number, why: string) {
    this.eff = eff; this.since = t; this.reason = why;
    if (eff !== 'spirited') this.highUpshifts = 0; // on the way up to Backroad the first high upshift still counts
    if (eff !== 'daily') this.calmSince = null; // the 45 s start after the switch: an upshift on light gas must not drop straight back
  }
}

/** Label for the mode chip: "AUTO · DAILY" / "AUTO · SPIRITED" / "AUTO · BACKROAD". */
export const autoLabel = (eff: AutoEff) => `AUTO · ${eff.toUpperCase()}`;
