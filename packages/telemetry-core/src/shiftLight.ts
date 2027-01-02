/**
 * Shift light: one state machine for the phone's landscape cockpit strip and the Galaxy Watch ring
 * (the watch's Kotlin ShiftLightCore mirrors it; shared thresholds in shared/shift-light.json and
 * shared test vectors in fixtures/shift-light-vectors.txt keep the two identical).
 *
 *   off → approach (green segments fill over the last 1,500 rpm)
 *       → ready    (≤ 300 rpm to the target, predicted with the gear's lead, and at least half a second before the
 *                   flash on a fast climb; single tap)
 *       → shift    (predicted rpm reaches the target: red/white flash + "↑ 4TH"; double tap)
 *       → overRev  (6,800 rpm, Nissan's published maximum, in every mode; urgent buzz)
 *       → post     (new, higher gear locked: 1 s confirmation tinted by shift quality)
 *
 * The rpm target comes from the locked table per driving mode and gear (shiftPoints.ts), so the light and the buzz
 * agree.
 */
import T from '../shared/shift-light.json';
import { predictRpm, shiftLeadMs } from './gearRatio';

export const SHIFT_LIGHT = T;

/** The post-shift tint shows at least this long. Phone only (the watch sends no leadRpm and keeps the full second). */
export const POST_MIN_MS = 300;

/**
 * Get Ready comes at least this long before Shift Now. 300 rpm alone is gone in 0.15 s at full gas in 2nd: on Dec 31 the
 * two came 34 ms apart. Only Get Ready moves, never Shift Now. Phone only, like leadRpm: the watch plays the phone's cues.
 */
export const READY_MS = 500;

/**
 * Cruising just under the shift point crossed the Get Ready line again and again: six taps in a row on Jan 1, no shift.
 * One tap, then quiet in that gear until Shift Now, a shift, or this long without being near the point. A real pull
 * (QUIET_CLIMB rpm a second) always taps. The strip still lights; Shift Now is never held back. Phone only, like climb.
 */
export const READY_QUIET_MS = 30_000;
export const QUIET_CLIMB = 400;

export type ShiftStage = 'off' | 'approach' | 'ready' | 'shift' | 'overRev' | 'post';
export type ShiftQuality = 'good' | 'ok' | 'late' | 'early';
export type ShiftLightIn = {
  t: number; rpm: number; gear: number | null; throttle: number; kph: number;
  /** shift rpm for this gear; null = shift light off (stealth, no rpm, phone-only) */
  target: number | null;
  /** how old the newest rpm reading is (adapter lag); seconds-to-shift is only shown when fresh */
  ageMs?: number;
  /** rpm the cue fires ahead of the target (shiftCues CueLead). Left out: the built-in lead per gear, as on the watch */
  leadRpm?: number;
  /** climb rate behind leadRpm, rpm a second; 0 = not a pull in gear */
  climb?: number;
  /** highest gear (6 on the FS6R31A) */
  topGear?: number;
};
export type ShiftLightOut = {
  stage: ShiftStage;
  /** 0..1 approach progress (1 from Get Ready up) */
  fill: number;
  /** lit segments for a strip/ring of `n` segments */
  rpmToShift: number | null;
  /** only when the climb is steady and the signal fresh */
  secToShift: number | null;
  nextGear: number | null;
  event: Exclude<ShiftStage, 'off' | 'approach'> | null;
  quality: ShiftQuality | null;
  /** set once, on the sample the new gear locks */
  log: ShiftLightLog | null;
};
export type ShiftLightLog = { t: number; from: number; to: number; cueAt: number | null; cueToLockMs: number | null; overRev: boolean; peakRpm: number; target: number; quality: ShiftQuality };

export const litSegments = (fill: number, n: number) => Math.max(0, Math.min(n, Math.round(fill * n)));

export class ShiftLight {
  private stage: ShiftStage = 'off';
  private stageAt = 0;
  private rate = 0;
  private rates: number[] = [];
  private prev: { t: number; rpm: number } | null = null;
  private lastGear: number | null = null;
  private lockGear: number | null = null; // last gear seen while armed (ready/shift/overRev)
  private armedAt = -Infinity;
  private cueAt: number | null = null;
  private readyAt = Infinity; // rpm when Get Ready came
  private tapped: { gear: number; t: number } | null = null; // last Get Ready that no shift cue followed
  private sawOver = false;
  private peak = 0;
  private lastTarget = 0;
  private quality: ShiftQuality | null = null;

  feed(f: ShiftLightIn): ShiftLightOut {
    const top = f.topGear ?? 6;
    if (this.prev && f.t > this.prev.t) {
      const inst = ((f.rpm - this.prev.rpm) * 1000) / (f.t - this.prev.t);
      this.rate += (inst - this.rate) * 0.4;
      this.rates.push(inst); if (this.rates.length > 5) this.rates.shift();
    }
    this.prev = { t: f.t, rpm: f.rpm };
    const gear = f.gear;
    let event: ShiftLightOut['event'] = null;
    let log: ShiftLightLog | null = null;
    const go = (s: ShiftStage) => { if (s !== this.stage) { this.stage = s; this.stageAt = f.t; if (s === 'ready' || s === 'shift' || s === 'overRev' || s === 'post') event = s; } };

    // 1) a higher gear locked after we were armed: post-shift confirmation + log
    const armed = this.stage === 'ready' || this.stage === 'shift' || this.stage === 'overRev';
    if (this.stage === 'overRev') this.sawOver = true;
    if (gear != null && this.lockGear != null && gear > this.lockGear && (armed || f.t - this.armedAt <= T.lockWaitMs)) {
      const ms = this.cueAt != null ? f.t - this.cueAt : null;
      const q: ShiftQuality = this.cueAt == null ? 'early' : this.sawOver || (ms as number) > T.lateMs ? 'late' : (ms as number) <= T.goodMs ? 'good' : 'ok';
      log = { t: f.t, from: this.lockGear, to: gear, cueAt: this.cueAt, cueToLockMs: ms, overRev: this.sawOver, peakRpm: Math.round(this.peak), target: this.lastTarget, quality: q };
      this.quality = q;
      this.reset();
      go('post');
    } else if (armed) { this.armedAt = f.t; if (gear != null) this.lockGear = gear; this.peak = Math.max(this.peak, f.rpm); }
    this.lastGear = gear;

    const target = f.target;
    const out = (stage: ShiftStage, fill: number, rpmToShift: number | null, sec: number | null): ShiftLightOut =>
      ({ stage, fill, rpmToShift, secToShift: sec, nextGear: gear != null && gear < top ? gear + 1 : this.lockGear != null && this.lockGear < top && (stage === 'shift' || stage === 'overRev') ? this.lockGear + 1 : null, event, quality: stage === 'post' ? this.quality : null, log });

    if (this.stage === 'post') {
      // on the gas and already at the new gear's point: that cue doesn't wait for the tint to finish (Dec 25: it came 1.0 s late, twice)
      const due = f.leadRpm != null && target != null && gear != null && gear < top && f.throttle >= T.minThrottle && f.rpm + f.leadRpm >= target && f.t - this.stageAt >= POST_MIN_MS;
      if (!due && f.t - this.stageAt < T.postShiftMs) return out('post', 0, null, null);
      go('off');
    }
    if (target == null) { this.reset(); go('off'); return out('off', 0, null, null); }
    this.lastTarget = target;

    // 2) over-rev: the engine's own limit. Past the shift point but under it stays "shift now" (approved 2026-12-25)
    if (f.rpm >= T.overRevAtRpm) { if (this.cueAt == null) this.cueAt = f.t; go('overRev'); return out('overRev', 1, Math.round(target - f.rpm), null); }

    // (an over-rev is a cue too: lifting to shift from it keeps the light armed, so a late shift is still graded)
    // 3) clutch in mid-shift: hold the flash until the new gear locks (or give up)
    if (gear == null && (this.stage === 'shift' || this.stage === 'overRev')) {
      if (f.t - this.armedAt <= T.lockWaitMs) return out(this.stage === 'overRev' ? 'overRev' : 'shift', 1, null, null);
      this.reset(); go('off'); return out('off', 0, null, null);
    }
    if (gear == null || gear >= top || f.kph < T.minKph || (f.throttle < T.minThrottle && this.stage !== 'shift' && this.stage !== 'overRev')) {
      if (this.stage === 'shift' && f.t - this.stageAt < T.shiftHoldMs) return out('shift', 1, null, null);
      if (!(gear == null && f.t - this.armedAt <= T.lockWaitMs)) this.reset();
      go('off'); return out('off', 0, null, null);
    }

    const ahead = f.leadRpm != null ? f.rpm + f.leadRpm : predictRpm(f.rpm, this.rate, shiftLeadMs(gear));
    const toGo = target - ahead;
    const rpmToShift = Math.max(0, Math.round((target - f.rpm) / 50) * 50);
    if (toGo <= 0 || ((this.stage === 'shift' || this.stage === 'overRev') && (f.t - this.stageAt < T.shiftHoldMs || f.rpm >= target - T.readyRpm - T.readyExitRpm))) {
      if (this.cueAt == null) this.cueAt = f.t; // an over-rev before the flash keeps its earlier cue time
      this.tapped = null;
      go('shift');
      return out('shift', 1, rpmToShift, null);
    }
    const early = Math.max(T.readyRpm, Math.min(T.approachRpm, ((f.climb ?? 0) * READY_MS) / 1000));
    // stays on while the rpm holds, also when the climb eases: no second tap for the same shift
    if (toGo <= early || (this.stage === 'ready' && f.rpm >= Math.min(target - T.readyRpm, this.readyAt) - T.readyExitRpm)) {
      if (this.stage !== 'ready') this.readyAt = f.rpm;
      const quiet = f.climb != null && f.climb < QUIET_CLIMB && this.tapped?.gear === gear && f.t - this.tapped.t < READY_QUIET_MS && f.t >= this.tapped.t;
      go('ready');
      if (quiet && event === 'ready') event = null;
      this.tapped = { gear, t: f.t };
      return out('ready', 1, rpmToShift, this.steadySec(toGo, f.ageMs));
    }
    const from = target - T.approachRpm;
    if (f.rpm >= from) {
      go('approach');
      return out('approach', Math.min(1, (f.rpm - from) / (T.approachRpm - T.readyRpm)), rpmToShift, null);
    }
    this.reset(); go('off');
    return out('off', 0, null, null);
  }

  private steadySec(toGo: number, ageMs?: number): number | null {
    if (ageMs != null && ageMs > T.freshMs) return null;
    if (this.rates.length < 5 || this.rates.some((r) => r < T.steadyRateMin)) return null;
    const m = this.rates.reduce((a, b) => a + b, 0) / this.rates.length;
    const sd = Math.sqrt(this.rates.reduce((a, b) => a + (b - m) ** 2, 0) / this.rates.length);
    if (sd / m > T.steadyCvMax) return null;
    return Math.round((Math.max(0, toGo) / m) * 10) / 10;
  }

  private reset() { this.cueAt = null; this.sawOver = false; this.peak = 0; this.lockGear = null; }
}

/** "↑ 4TH" */
export const ordinal = (g: number) => `${g}${g === 1 ? 'ST' : g === 2 ? 'ND' : g === 3 ? 'RD' : 'TH'}`;
export const shiftPrompt = (g: number | null) => (g == null ? '' : `↑ ${ordinal(g)}`);
