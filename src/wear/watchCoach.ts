/**
 * Wrist intelligence for the Galaxy Watch (phone side, because the phone has the data):
 *  - WatchShiftCues: the five watch shift modes (Street, Spirited, Track, Auto-Smart, Stealth)
 *  - WatchAlerts: oil warm-up "green light", heat soak / over-temp, knock or wheelspin,
 *    and the post-run turbo cool-down prompt, each with its own debounce.
 * Pure logic: feed it one frame at a time, it returns which wrist cues to fire.
 */
import type { WatchCueKind, WatchShiftMode } from './watchBridge';
import { predictRpm, shiftLeadMs } from '../telemetry/gearRatio';

export const F_TO_C = (f: number) => ((f - 32) * 5) / 9;
export const OIL_WARM_C = F_TO_C(175); // 79.4
const OIL_HOT_C = F_TO_C(245); // 118.3
const COOL_HOT_C = F_TO_C(225); // 107.2
const IAT_HOT_C = F_TO_C(135); // 57.2
const COOLDOWN_OIL_C = F_TO_C(215); // 101.7

export type Frame = {
  t: number; rpm: number; kph: number; throttle: number; boostKpa: number; gear: number | null;
  oilC: number | null; coolC: number | null; iatC: number | null; knockDeg: number | null; slipPct: number | null;
};

/** Sample → coach frame (the engine and the tests build frames the same way). */
export function toCoachFrame(s: { t: number; rpm: number; speed: number; throttle: number; boost: number; gear: number | null; v: Record<string, number | undefined> }, knockDeg: number | null, slipPct: number | null): Frame {
  return { t: s.t, rpm: s.rpm, kph: s.speed, throttle: s.throttle, boostKpa: s.boost, gear: s.gear, oilC: s.v.oil ?? null, coolC: s.v.coolant ?? null, iatC: s.v.cact ?? s.v.iat ?? null, knockDeg, slipPct };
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
  private boostHist: { t: number; b: number }[] = [];
  private movedSinceStop = false;
  private stopSince: number | null = null;
  private prompted = false;

  /** New drive cycle (phone connected to the car / sim). */
  reset() { Object.assign(this, new WatchAlerts()); }

  feed(f: Frame): AlertOut {
    const cues: WatchCueKind[] = [];
    let heatReason: string | null = null;
    // 1) warm-up green light: once per drive, only if we actually saw it cold
    if (f.oilC != null) {
      if (f.oilC < OIL_WARM_C - 1) this.sawCold = true;
      if (this.sawCold && !this.warmDone && f.oilC >= OIL_WARM_C) { cues.push('warmup'); this.warmDone = true; }
      this.peakOil = Math.max(this.peakOil, f.oilC);
    }
    // 2) heat soak / over-temp: 90 s cooldown, re-arms after it drops 3 °C below every limit
    const hot = (f.oilC ?? 0) > OIL_HOT_C ? 'oil' : (f.coolC ?? 0) > COOL_HOT_C ? 'coolant' : (f.iatC ?? 0) > IAT_HOT_C ? 'intake air' : null;
    const clear = (f.oilC ?? 0) < OIL_HOT_C - 3 && (f.coolC ?? 0) < COOL_HOT_C - 3 && (f.iatC ?? 0) < IAT_HOT_C - 3;
    if (hot && (!this.heatOn || f.t - this.heatAt > 90000)) { cues.push('heat'); this.heatAt = f.t; this.heatOn = true; heatReason = hot; }
    else if (clear) this.heatOn = false;
    // 3) knock retard (> 3°) or wheelspin: immediate, 15 s debounce
    const knock = (f.knockDeg ?? 0) > 3;
    const slip = (f.slipPct ?? 0) >= 15 && f.kph > 8;
    if ((knock || slip) && f.t - this.knockAt > 15000) { cues.push('knock'); this.knockAt = f.t; }
    // 4) turbo cool-down prompt at a full stop after a hot or boosted run, once per stop
    this.boostHist.push({ t: f.t, b: f.boostKpa });
    while (this.boostHist.length && f.t - this.boostHist[0].t > 120000) this.boostHist.shift();
    let cooldownSec: number | null = null;
    if (f.kph > 20) { this.movedSinceStop = true; this.prompted = false; this.stopSince = null; }
    if (f.kph < 1 && f.rpm > 300) {
      this.stopSince ??= f.t;
      const recentBoost = this.boostHist.reduce((m, x) => Math.max(m, x.b), 0);
      if (this.movedSinceStop && !this.prompted && f.t - this.stopSince > 2000 && (this.peakOil > COOLDOWN_OIL_C || recentBoost > 60)) {
        cooldownSec = 60; this.prompted = true; this.movedSinceStop = false;
      }
    } else if (f.kph >= 1) this.stopSince = null;
    return { cues, cooldownSec, heatReason };
  }
}
