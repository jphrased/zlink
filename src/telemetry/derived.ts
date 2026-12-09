import { Sample } from './types';
import { Settings } from './settings';
import { AT_FINAL, AT_RATIOS, MT_FINAL, MT_RATIOS, REDLINE } from './simModel';

/**
 * Values ZLink works out from the raw channels: shift quality and rev-match
 * targets, intercooler efficiency, knock guard, boost taper and wheel slip.
 *
 * Feature "slots": a custom Mode 22 channel saved under one of these keys feeds
 * the matching feature. Until a slot is filled the feature uses the estimate
 * described next to it (or shows "needs code" on the car).
 */
export const SLOTS: { key: string; name: string; unit: string; fallback: string }[] = [
  { key: 'smode', name: 'S-Mode / SynchroRev on (1) or off (0)', unit: '', fallback: 'Unknown until found on the car' },
  { key: 'knock', name: 'Knock retard, worst cylinder', unit: '°', fallback: 'Estimated from timing advance drop under boost' },
  { key: 'wgdc', name: 'Wastegate duty', unit: '%', fallback: 'Standard PID 72 if the car reports it' },
  { key: 'compOut', name: 'Compressor outlet temp (pre-intercooler)', unit: '°C', fallback: 'Estimated from boost and intake temp' },
  { key: 'cact', name: 'Charge air temp (post-intercooler)', unit: '°C', fallback: 'Intake air temp PID 0F' },
  { key: 'tp_fl', name: 'Tire pressure FL', unit: 'kPa', fallback: '' },
  { key: 'tp_fr', name: 'Tire pressure FR', unit: 'kPa', fallback: '' },
  { key: 'tp_rl', name: 'Tire pressure RL', unit: 'kPa', fallback: '' },
  { key: 'tp_rr', name: 'Tire pressure RR', unit: 'kPa', fallback: '' },
  { key: 'tt_fl', name: 'Tire temp FL', unit: '°C', fallback: '' },
  { key: 'tt_fr', name: 'Tire temp FR', unit: '°C', fallback: '' },
  { key: 'tt_rl', name: 'Tire temp RL', unit: '°C', fallback: '' },
  { key: 'tt_rr', name: 'Tire temp RR', unit: '°C', fallback: '' },
  { key: 'ws_rl', name: 'Wheel speed RL', unit: 'km/h', fallback: '' },
  { key: 'ws_rr', name: 'Wheel speed RR', unit: 'km/h', fallback: '' },
  { key: 'ws_fl', name: 'Wheel speed FL', unit: 'km/h', fallback: '' },
  { key: 'ws_fr', name: 'Wheel speed FR', unit: 'km/h', fallback: '' },
];

const ratios = (s: Settings) => (s.transmission === 'MT' ? { r: MT_RATIOS, fd: MT_FINAL } : { r: AT_RATIOS, fd: AT_FINAL });
/** Engine rpm the car would turn in `gear` at `speedKmh`. */
export function rpmInGear(gear: number, speedKmh: number, s: Settings) {
  const { r, fd } = ratios(s);
  return (speedKmh / 3.6 / s.tireCircM) * 60 * r[gear - 1] * fd;
}

/** Upshift point per drive mode (rpm). */
export const shiftPoint = (mode: string) => (mode === 'daily' ? 3000 : mode === 'backroad' ? 6200 : 6500);

export type ShiftEvent = {
  t: number; from: number; to: number; kind: 'up' | 'down';
  rpmBefore: number; rpmAfter: number; expected: number;
  /** rpm the engine was off from a perfect match when the clutch came up, % */
  mismatchPct: number;
  /** clutch was slipping (rpm didn't lock to any gear under load) */
  slip: boolean;
  quality: 'smooth' | 'ok' | 'rough';
  durationMs: number;
};

export type ShiftHud = {
  /** time to upshift */
  upshift: boolean;
  /** rev-match target while braking for a downshift (only when SynchroRev is off/unknown) */
  revMatch: { gear: number; rpm: number } | null;
  smode: boolean | null;
  last: ShiftEvent | null;
};

/**
 * Detects gear changes from engine vs wheel speed. When the gear calculation
 * goes blank (clutch in) and comes back as a different gear, that's a shift.
 * The first locked sample after the clutch comes up is compared to the rpm the
 * new gear should turn at that speed: a big gap means a lurch (no rev-match on a
 * downshift, or dumping the clutch on an upshift). Clutch slip = engine speed
 * not matching any gear for over 0.6 s with throttle applied.
 */
export class ShiftTracker {
  private gear: number | null = null;
  private gearSince = 0;
  private lastLocked: { gear: number; t: number; rpm: number } | null = null;
  private unlockedSince: number | null = null;
  private lastUnlocked: { rpm: number; speed: number } | null = null;
  private loadedUnlockMs = 0;
  private prevT = 0;
  events: ShiftEvent[] = [];
  hud: ShiftHud = { upshift: false, revMatch: null, smode: null, last: null };

  feed(s: Sample, set: Settings, mode: string): ShiftEvent | null {
    const dt = this.prevT ? s.t - this.prevT : 0;
    this.prevT = s.t;
    let out: ShiftEvent | null = null;
    const g = s.gear;
    if (g == null) {
      if (s.speed > 8) {
        this.unlockedSince ??= s.t;
        this.lastUnlocked = { rpm: s.rpm, speed: s.speed };
        if (s.throttle > 20) this.loadedUnlockMs += dt;
      }
    } else {
      if (this.lastLocked && this.lastLocked.gear !== g && s.speed > 15 && (this.unlockedSince == null || s.t - this.unlockedSince < 4000)) {
        // The engine speed just before the clutch bit (last unlocked sample) vs. what the new gear needed.
        const u = this.lastUnlocked ?? { rpm: s.rpm, speed: s.speed };
        const expected = rpmInGear(g, u.speed, set);
        const mismatchPct = Math.abs(u.rpm - expected) / Math.max(800, expected) * 100;
        const slip = this.loadedUnlockMs > 600;
        out = {
          t: s.t, from: this.lastLocked.gear, to: g, kind: g > this.lastLocked.gear ? 'up' : 'down',
          rpmBefore: this.lastLocked.rpm, rpmAfter: u.rpm, expected, mismatchPct, slip,
          quality: slip || mismatchPct > 12 ? 'rough' : mismatchPct > 5 ? 'ok' : 'smooth',
          durationMs: s.t - this.lastLocked.t,
        };
        this.events.push(out);
        this.hud.last = out;
      }
      if (g !== this.gear) { this.gear = g; this.gearSince = s.t; }
      this.lastLocked = { gear: g, t: s.t, rpm: s.rpm };
      this.unlockedSince = null;
      this.lastUnlocked = null;
      this.loadedUnlockMs = 0;
    }
    const smode = s.v.smode != null ? s.v.smode >= 0.5 : null;
    const top = set.transmission === 'MT' ? 6 : 9;
    const upshift = g != null && g < top && s.rpm >= Math.min(REDLINE - 300, shiftPoint(mode)) && s.throttle > (mode === 'daily' ? 10 : 50);
    // Braking with the clutch about to go in: show the blip target for one gear down.
    let revMatch: ShiftHud['revMatch'] = null;
    const cur = g ?? this.lastLocked?.gear ?? null;
    if (smode !== true && set.transmission === 'MT' && cur != null && cur > 1 && s.gLon < -0.15 && s.throttle < 5 && s.speed > 15) {
      const rpm = rpmInGear(cur - 1, s.speed, set);
      if (rpm < REDLINE - 200) revMatch = { gear: cur - 1, rpm };
    }
    this.hud = { upshift, revMatch, smode, last: this.hud.last };
    return out;
  }
}

/**
 * Intercooler efficiency: how much of the heat the turbos add the intercooler
 * removes. (compressor outlet − charge air) / (compressor outlet − intake).
 * Without a compressor outlet sensor, estimate it from the pressure ratio at
 * 72% compressor efficiency, which is typical for small twin turbos.
 */
export function icEfficiency(v: Record<string, number>, boostKpa: number): { eff: number; estimated: boolean } | null {
  const intake = v.iatSensor ?? v.ambient;
  const charge = v.cact ?? v.iat;
  if (intake == null || charge == null || boostKpa < 40) return null;
  let out = v.compOut, estimated = false;
  if (out == null) {
    const pr = (boostKpa + (v.baro ?? 101.3)) / (v.baro ?? 101.3);
    const t1 = intake + 273.15;
    out = t1 * (1 + (Math.pow(pr, 0.2857) - 1) / 0.72) - 273.15;
    estimated = true;
  }
  if (out - intake < 8) return null;
  return { eff: Math.max(0, Math.min(100, ((out - charge) / (out - intake)) * 100)), estimated };
}

/**
 * Knock guard. With a knock-retard channel it uses that directly. Otherwise it
 * learns normal timing advance for each rpm/load cell and flags when timing
 * under boost suddenly drops 2° or more below what that cell normally runs.
 */
export class KnockGuard {
  private base = new Map<string, number>();
  retard = 0;
  estimated = true;
  feed(s: Sample): number {
    if (s.v.knock != null) { this.estimated = false; this.retard = Math.abs(s.v.knock); return this.retard; }
    const tim = s.v.timing;
    if (tim == null || s.rpm < 1500) { this.retard *= 0.95; return this.retard; }
    const key = `${Math.round(s.rpm / 500)}:${Math.round((s.v.load ?? 0) / 10)}`;
    const b = this.base.get(key);
    if (b == null) { this.base.set(key, tim); return this.retard; }
    const r = b - tim;
    if (r >= 2 && s.boost > 10) this.retard = r; // sudden pull under boost: don't learn it as normal
    else { this.base.set(key, b + (tim - b) * 0.03); this.retard *= 0.9; }
    return this.retard;
  }
}

/** Boost taper: during a full-throttle pull, how far boost has fallen from its peak at high rpm. */
export class BoostWatch {
  private peak = 0;
  taper = 0;
  feed(s: Sample): number {
    if (s.throttle < 85) { this.peak = 0; this.taper *= 0.98; return this.taper; }
    this.peak = Math.max(this.peak, s.boost);
    this.taper = s.rpm > 5000 ? Math.max(0, this.peak - s.boost) : 0;
    return this.taper;
  }
}

/**
 * Wheel slip %. Best: rear vs front wheel speeds. Fallback: car speed (from the
 * ABS wheel sensors) vs GPS ground speed, which reacts slower and only works
 * with a good GPS fix.
 */
export function wheelSlip(v: Record<string, number>, speed: number, gpsSpeed: number | null): number | null {
  if (v.ws_rl != null && v.ws_rr != null) {
    const rear = (v.ws_rl + v.ws_rr) / 2;
    const front = v.ws_fl != null && v.ws_fr != null ? (v.ws_fl + v.ws_fr) / 2 : gpsSpeed;
    if (front == null || front < 3) return rear > 5 ? 100 : null;
    return Math.max(0, ((rear - front) / front) * 100);
  }
  if (gpsSpeed == null || gpsSpeed < 5) return null;
  return Math.max(0, ((speed - gpsSpeed) / gpsSpeed) * 100);
}

/** Tire temperature band. TPMS sensors read air temp inside the tire, which runs cooler than the tread. */
export function tireBand(tempC: number | null | undefined, s: Settings): 'cold' | 'ok' | 'hot' | 'over' | null {
  if (tempC == null) return null;
  return tempC < s.tireColdC ? 'cold' : tempC < s.tireHotC ? 'ok' : tempC < s.tireHotC + 15 ? 'hot' : 'over';
}
