/**
 * Wrist intelligence for the Galaxy Watch (phone side, because the phone has the data):
 *  - WatchShiftCues: the five watch shift modes (Street, Spirited, Track, Auto-Smart, Stealth)
 *  - WatchAlerts: oil warm-up "green light", heat soak / over-temp, knock or wheelspin,
 *    and the post-run turbo cool-down prompt, each with its own debounce.
 * Pure logic: feed it one frame at a time, it returns which wrist cues to fire.
 */
import type { WatchCueKind, WatchShiftMode } from './watchBridge';
import { predictRpm, shiftLeadMs } from '../telemetry/gearRatio';
import { CooldownTracker } from '../telemetry/cooldown';
import { chargeAirTemp, type IatLocation } from '../../packages/telemetry-core/src/chargeAir';

export const F_TO_C = (f: number) => ((f - 32) * 5) / 9;
export const OIL_WARM_C = F_TO_C(175); // 79.4
const OIL_HOT_C = F_TO_C(245); // 118.3
const COOL_HOT_C = F_TO_C(225); // 107.2
const IAT_HOT_C = F_TO_C(135); // 57.2 (charge air; Garage catHotC overrides)

/**
 * Critical temperature limits for the wrist, from Garage (oilHotC / coolantHotC), so the phone banner, the watch
 * heat buzz and the watch's red critical face all turn on at the same reading. Sent in every telemetry frame
 * (coolLimC / oilLimC). Safe defaults when unset or not a number; clamped so a typo can't switch the alert off.
 * Mirrored in CockpitCore.kt CriticalWatch (contract-tested).
 */
export type TempLimits = { coolC: number; oilC: number; catC?: number };
export const TEMP_LIMIT_DEFAULTS: TempLimits = { coolC: COOL_HOT_C, oilC: OIL_HOT_C, catC: IAT_HOT_C };
export const TEMP_LIMIT_RANGE = { cool: [80, 125], oil: [90, 150], cat: [35, 90] } as const;
/**
 * A temperature older than this is not used for a heat cue (phone side) or the critical face (watch side,
 * CockpitCore.kt FRESH_MS, contract-tested): an adapter that stopped answering must not keep, or start, an alarm.
 */
export const TEMP_FRESH_MS = 15_000;
const clampLim = (v: unknown, [lo, hi]: readonly [number, number], dflt: number) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 10) / 10 : dflt);
export function watchTempLimits(set: { coolantHotC?: number | null; oilHotC?: number | null; catHotC?: number | null } | null | undefined): TempLimits {
  return {
    coolC: clampLim(set?.coolantHotC, TEMP_LIMIT_RANGE.cool, TEMP_LIMIT_DEFAULTS.coolC),
    oilC: clampLim(set?.oilHotC, TEMP_LIMIT_RANGE.oil, TEMP_LIMIT_DEFAULTS.oilC),
    catC: clampLim(set?.catHotC, TEMP_LIMIT_RANGE.cat, IAT_HOT_C),
  };
}

export type Frame = {
  t: number; rpm: number; kph: number; throttle: number; boostKpa: number; gear: number | null;
  oilC: number | null; coolC: number | null; iatC: number | null; knockDeg: number | null; slipPct: number | null;
};

/**
 * Sample → coach frame (the engine and the tests build frames the same way). `iatC` is CHARGE AIR (shared rule:
 * a pre-turbo PID 0F is intake air and gives null here). `ages` (ms since each reading): a temperature older than
 * TEMP_FRESH_MS is dropped from the frame, so a held value can't raise a heat cue.
 */
export function toCoachFrame(s: { t: number; rpm: number; speed: number; throttle: number; boost: number; gear: number | null; v: Record<string, number | undefined> }, knockDeg: number | null, slipPct: number | null, loc: IatLocation = 'postIc', ages: { oil?: number | null; coolant?: number | null; cat?: number | null } = {}): Frame {
  const fresh = (x: number | null | undefined, age: number | null | undefined) => (x == null || (age != null && age > TEMP_FRESH_MS) ? null : x);
  return {
    t: s.t, rpm: s.rpm, kph: s.speed, throttle: s.throttle, boostKpa: s.boost, gear: s.gear,
    oilC: fresh(s.v.oil, ages.oil), coolC: fresh(s.v.coolant, ages.coolant), iatC: fresh(chargeAirTemp(s.v, loc), ages.cat), knockDeg, slipPct,
  };
}

export const SHIFT_POINTS = { street: 3200, spiritedPre: 5800, spirited: 6400, track: 6750 } as const;

export type ShiftOut = { cues: WatchCueKind[]; eff: 'street' | 'spirited' | 'track' | null; target: number | null; pre: number | null };

export class WatchShiftCues {
  private armed = { pre: true, shift: true };
  private lastGear: number | null = null;
  private lastFire = 0;
  private prevRpm: { t: number; rpm: number } | null = null;
  private rate = 0; // rpm/s, smoothed
  private spiritedUntil = 0; // auto mode: stay in Spirited 20 s after the last hard push (no flapping)
  /** Garage → Shift coach "Match my dash" / "Custom by gear": Spirited and Track buzz at your cluster's shift rpm (per gear). null = built-in points. */
  dashRpm: ((gear: number | null) => number) | null = null;

  /** Effective mode and thresholds for this frame. */
  resolve(f: Frame, mode: WatchShiftMode): Omit<ShiftOut, 'cues'> {
    if (mode === 'stealth') return { eff: null, target: null, pre: null };
    let eff: 'street' | 'spirited' | 'track' = mode === 'auto' ? 'street' : mode;
    if (mode === 'auto') {
      const warm = f.oilC == null || f.oilC >= OIL_WARM_C; // no oil PID: don't hold the car in Street forever
      const demand = f.throttle > 55 || f.boostKpa > 35;
      if (warm && demand) this.spiritedUntil = f.t + 20000;
      eff = warm && f.t < this.spiritedUntil ? 'spirited' : 'street';
    }
    if (eff === 'street') {
      // load-based: 3,200 at light throttle, up to 4,500 when you lean on it
      const load = Math.min(1, Math.max(0, (f.throttle - 40) / 50));
      return { eff, target: Math.round(SHIFT_POINTS.street + load * 1300), pre: null };
    }
    const dash = this.dashRpm ? this.dashRpm(f.gear) : null;
    if (eff === 'spirited') return dash != null ? { eff, target: dash, pre: dash - 600 } : { eff, target: SHIFT_POINTS.spirited, pre: SHIFT_POINTS.spiritedPre };
    return { eff, target: dash ?? SHIFT_POINTS.track, pre: null };
  }

  feed(f: Frame, mode: WatchShiftMode): ShiftOut {
    const r = this.resolve(f, mode);
    const cues: WatchCueKind[] = [];
    // dRPM/dt for predictive lead (OBD polling + Bluetooth make a cue late, worst in 1st/2nd)
    if (this.prevRpm && f.t > this.prevRpm.t) this.rate += (((f.rpm - this.prevRpm.rpm) * 1000) / (f.t - this.prevRpm.t) - this.rate) * 0.4;
    this.prevRpm = { t: f.t, rpm: f.rpm };
    const lead = r.eff === 'track' || r.eff === 'spirited' ? shiftLeadMs(f.gear) : 0;
    const rpmAhead = lead ? predictRpm(f.rpm, this.rate, lead) : f.rpm;
    if (f.gear !== this.lastGear) { this.armed = { pre: true, shift: true }; this.lastGear = f.gear; }
    const silent = r.target == null || f.kph < 3 || f.throttle < 10 || (mode === 'auto' && f.kph < 1);
    if (r.target != null) {
      if (f.rpm < r.target - 600) this.armed.shift = true;
      if (r.pre != null && f.rpm < r.pre - 600) this.armed.pre = true;
    }
    if (!silent && f.t - this.lastFire > 700) {
      if (r.pre != null && this.armed.pre && rpmAhead >= r.pre && rpmAhead < r.target!) {
        cues.push('spiritedPre'); this.armed.pre = false; this.lastFire = f.t;
      } else if (this.armed.shift && rpmAhead >= r.target!) {
        cues.push(r.eff === 'street' ? 'street' : r.eff === 'track' ? 'track' : 'spiritedShift');
        this.armed.shift = false; this.armed.pre = false; this.lastFire = f.t;
      }
    }
    return { ...r, cues };
  }
}

export type AlertOut = { cues: WatchCueKind[]; cooldownSec: number | null; heatReason: string | null };

export class WatchAlerts {
  private sawCold = false;
  private warmDone = false;
  private heatAt = -Infinity;
  private heatOn = false;
  private knockAt = -Infinity;
  private peakOil = 0;
  private cool = new CooldownTracker();

  /** New drive cycle (phone connected to the car / sim). */
  reset() { Object.assign(this, new WatchAlerts()); }

  feed(f: Frame, lim: TempLimits = TEMP_LIMIT_DEFAULTS): AlertOut {
    const cues: WatchCueKind[] = [];
    const OIL_HOT_C = lim.oilC, COOL_HOT_C = lim.coolC, IAT_HOT_C = lim.catC ?? TEMP_LIMIT_DEFAULTS.catC!;
    let heatReason: string | null = null;
    // 1) warm-up green light: once per drive, only if we actually saw it cold
    if (f.oilC != null) {
      if (f.oilC < OIL_WARM_C - 1) this.sawCold = true;
      if (this.sawCold && !this.warmDone && f.oilC >= OIL_WARM_C) { cues.push('warmup'); this.warmDone = true; }
      this.peakOil = Math.max(this.peakOil, f.oilC);
    }
    // 2) heat soak / over-temp (Garage limits): 90 s cooldown, re-arms after it drops 3 °C below every limit
    const hot = (f.oilC ?? 0) > OIL_HOT_C ? 'oil' : (f.coolC ?? 0) > COOL_HOT_C ? 'coolant' : (f.iatC ?? 0) > IAT_HOT_C ? 'charge air' : null;
    const clear = (f.oilC ?? 0) < OIL_HOT_C - 3 && (f.coolC ?? 0) < COOL_HOT_C - 3 && (f.iatC ?? 0) < IAT_HOT_C - 3;
    if (hot && (!this.heatOn || f.t - this.heatAt > 90000)) { cues.push('heat'); this.heatAt = f.t; this.heatOn = true; heatReason = hot; }
    else if (clear) this.heatOn = false;
    // 3) knock retard (> 3°) or wheelspin: immediate, 15 s debounce
    const knock = (f.knockDeg ?? 0) > 3;
    const slip = (f.slipPct ?? 0) >= 15 && f.kph > 8;
    if ((knock || slip) && f.t - this.knockAt > 15000) { cues.push('knock'); this.knockAt = f.t; }
    // 4) automatic turbo cool-down at a full stop after sustained boost or hot oil (shared with the phone)
    const cd = this.cool.feed({ t: f.t, kph: f.kph, rpm: f.rpm, boostKpa: f.boostKpa, oilC: f.oilC });
    const cooldownSec = cd.started ? cd.totalSec : null;
    return { cues, cooldownSec, heatReason };
  }
}
