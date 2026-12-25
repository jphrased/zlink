import { Sample } from './types';
import { Settings } from './settings';
import { AT_FINAL, AT_RATIOS, MT_FINAL, MT_RATIOS, REDLINE } from './simModel';
import { matchGear } from './gearRatio';
import { shiftPointFor, type ShiftMode } from '../../packages/telemetry-core/src/shiftPoints';
import { HEALTH_SLOTS } from '../../packages/telemetry-core/src/domain/health/schema';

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
  // v0.5
  { key: 'oilPress', name: 'Oil pressure', unit: 'kPa', fallback: 'None: the Pressure Response Watchdog stays off until found' },
  { key: 'opcSol', name: 'Oil pump high-pressure stage command (1 = high)', unit: '', fallback: 'Inferred from the pressure step' },
  { key: 'clutchSw', name: 'Clutch pedal switch (1 = pressed)', unit: '', fallback: 'None: the pedal strip shows the clutch as N/A until found' },
  { key: 'brakeSw', name: 'Brake pedal switch (1 = pressed)', unit: '', fallback: 'Inferred from braking G' },
  { key: 'fuelPressHi', name: 'High-pressure fuel rail', unit: 'MPa', fallback: '' },
  { key: 'hxTemp', name: 'Charge-cooler coolant temp', unit: '°C', fallback: 'Estimated from CAT recovery' },
  // v0.8
  { key: 'transTemp', name: 'Transmission oil temp', unit: '°C', fallback: '' },
  { key: 'turboSpd', name: 'Turbo speed', unit: 'rpm', fallback: 'Shown on the center-stack gauge only' },
  { key: 'steer', name: 'Steering angle (0 = centered)', unit: '°', fallback: 'Unknown: Drag pre-flight shows it as unchecked' },
  { key: 'launchCtl', name: 'Factory launch control active (1)', unit: '', fallback: 'Unknown: ZLink never guesses it' },
];

/** More Nissan channels, wanted only by the Engine Health log (telemetry-core domain/health). None of them is estimated. */
export const LOG_SLOTS = HEALTH_SLOTS.filter((h) => !SLOTS.some((s) => s.key === h.key));

/** Wheel-speed slots: polled at 10 Hz in Drag mode only, never in the other modes. */
export const isWheelSlot = (key: string) => key.startsWith('ws_');

type GearMathSetup = Pick<Settings, 'transmission' | 'tireCircM'>;
const ratios = (s: GearMathSetup) => (s.transmission === 'MT' ? { r: MT_RATIOS, fd: MT_FINAL } : { r: AT_RATIOS, fd: AT_FINAL });
/** Engine rpm the car would turn in `gear` at `speedKmh`. */
export function rpmInGear(gear: number, speedKmh: number, s: GearMathSetup) {
  const { r, fd } = ratios(s);
  return (speedKmh / 3.6 / s.tireCircM) * 60 * r[gear - 1] * fd;
}

/** AUTO trips are summarised as Daily (AUTO only moves the live shift point). */
const dailyish = (mode: string) => mode === 'daily' || mode === 'auto';
export const asShiftMode = (mode: string): ShiftMode => (mode === 'backroad' || mode === 'circuit' || mode === 'drag' ? mode : 'daily');

export type ShiftEvent = {
  t: number; from: number; to: number; kind: 'up' | 'down';
  rpmBefore: number; rpmAfter: number; expected: number;
  /** rpm the engine was off from a perfect match when the clutch came up, % */
  mismatchPct: number;
  /** clutch was slipping (rpm didn't lock to any gear under load) */
  slip: boolean;
  quality: 'smooth' | 'ok' | 'rough';
  durationMs: number;
  /** Only from the car's own S-Mode code (verified signal); the manual override never sets this. */
  assist?: 'smode' | 'manual' | 'unknown';
  /** throttle in the last sample of the old gear */
  throttleBefore?: number;
};

export type ShiftHud = {
  /** time to upshift */
  upshift: boolean;
  /** rev-match target while braking for a downshift (only when SynchroRev is off/unknown) */
  revMatch: { gear: number; rpm: number; lo: number; hi: number; inWindow: boolean } | null;
  smode: boolean | null;
  /** where smode came from: the car's code, your manual override, or nothing */
  smodeSrc?: 'code' | 'override' | null;
  /** rev-match target hidden because you're below the low-speed cutoff */
  belowBlipSpeed?: boolean;
  last: ShiftEvent | null;
};

/**
 * Detects gear changes from engine vs wheel speed. When the gear calculation
 * goes blank (clutch in) and comes back as a different gear, that's a shift.
 * The first locked sample after the clutch comes up is compared to the rpm the
 * new gear should turn at that speed: a big gap means a lurch (no rev-match on a
 * downshift, or dumping the clutch on an upshift). Clutch slip = engine speed
 * not matching any gear for over 0.6 s with throttle applied.
 *
 * With the foot off the gas the engine speed falls through other gears' ratios while the clutch is in (Dec 24: 26 of
 * 101 logged "shifts" held the new gear under 0.4 s). Such a shift counts only once the gear has held COAST_HOLD_MS or
 * the gas is back on; until then nothing is reported, and a gear that doesn't last leaves no trace.
 */
export const COAST_HOLD_MS = 500, COAST_THROTTLE = 5;
export class ShiftTracker {
  private lastLocked: { gear: number; t: number; rpm: number; throttle: number } | null = null;
  /** a coasting shift that hasn't proven itself yet */
  private unproven: ShiftEvent | null = null;
  private unlockedSince: number | null = null;
  private lastUnlocked: { rpm: number; speed: number } | null = null;
  private loadedUnlockMs = 0;
  private prevT = 0;
  events: ShiftEvent[] = [];
  hud: ShiftHud = { upshift: false, revMatch: null, smode: null, last: null };

  private lock(s: Sample) {
    this.lastLocked = { gear: s.gear!, t: s.t, rpm: s.rpm, throttle: s.throttle };
    this.unlockedSince = null;
    this.lastUnlocked = null;
    this.loadedUnlockMs = 0;
  }

  feed(s: Sample, set: GearMathSetup & Pick<Settings, 'smodeOverride' | 'blipMinKmh'>, mode: string): ShiftEvent | null {
    const dt = this.prevT ? s.t - this.prevT : 0;
    this.prevT = s.t;
    let out: ShiftEvent | null = null;
    const g = s.gear;
    if (this.unproven && g !== this.unproven.to) this.unproven = null; // it didn't last: still the old gear, clutch in
    if (this.unproven) {
      if (s.t - this.unproven.t >= COAST_HOLD_MS || s.throttle >= COAST_THROTTLE) { out = this.unproven; this.unproven = null; this.lock(s); }
    } else if (g == null) {
      if (s.speed > 8) {
        this.unlockedSince ??= s.t;
        // A sample that already matches a gear (waiting for the gear tracker's 2-sample confirmation) is the
        // clutch coming up, not "engine speed before it bit": keep the clutch-in rpm we already have.
        const lockingIn = set.transmission === 'MT' && matchGear(s.rpm, s.speed, set.tireCircM) != null;
        if (!lockingIn || !this.lastUnlocked) this.lastUnlocked = { rpm: s.rpm, speed: s.speed };
        if (s.throttle > 20) this.loadedUnlockMs += dt;
      }
    } else {
      if (this.lastLocked && this.lastLocked.gear !== g && s.speed > 15 && (this.unlockedSince == null || s.t - this.unlockedSince < 4000)) {
        // The engine speed just before the clutch bit (last unlocked sample) vs. what the new gear needed.
        const u = this.lastUnlocked ?? { rpm: s.rpm, speed: s.speed };
        const expected = rpmInGear(g, u.speed, set);
        const mismatchPct = Math.abs(u.rpm - expected) / Math.max(800, expected) * 100;
        const slip = this.loadedUnlockMs > 600;
        const e: ShiftEvent = {
          t: s.t, from: this.lastLocked.gear, to: g, kind: g > this.lastLocked.gear ? 'up' : 'down',
          rpmBefore: this.lastLocked.rpm, rpmAfter: u.rpm, expected, mismatchPct, slip,
          quality: slip || mismatchPct > 12 ? 'rough' : mismatchPct > 5 ? 'ok' : 'smooth',
          durationMs: s.t - this.lastLocked.t,
          // S-Mode can stay on across ignition cycles and switch itself off temporarily, so only the live code counts
          assist: s.v.smode == null ? 'unknown' : s.v.smode >= 0.5 ? 'smode' : 'manual',
          throttleBefore: this.lastLocked.throttle,
        };
        if (set.transmission === 'MT' && s.throttle < COAST_THROTTLE) this.unproven = e; else out = e;
      }
      if (!this.unproven) this.lock(s);
    }
    if (out) { this.events.push(out); this.hud.last = out; }
    const code = s.v.smode != null ? s.v.smode >= 0.5 : null;
    const ov = set.smodeOverride ?? 'auto';
    const smode = ov === 'on' ? true : ov === 'off' ? false : code;
    const smodeSrc: ShiftHud['smodeSrc'] = ov !== 'auto' ? 'override' : code != null ? 'code' : null;
    const minKmh = set.blipMinKmh ?? 24.1;
    const top = set.transmission === 'MT' ? 6 : 9;
    const upshift = g != null && g < top && s.rpm >= (shiftPointFor(asShiftMode(mode), g, s.throttle) ?? REDLINE - 300) && s.throttle > (dailyish(mode) ? 10 : 50);
    // Braking with the clutch about to go in: show the blip target for one gear down.
    let revMatch: ShiftHud['revMatch'] = null;
    const cur = g ?? this.lastLocked?.gear ?? null;
    const braking = set.transmission === 'MT' && cur != null && cur > 1 && s.gLon < -0.15 && s.throttle < 5;
    const belowBlipSpeed = braking && s.speed <= minKmh;
    if (smode !== true && braking && cur != null && s.speed > minKmh) {
      const rpm = rpmInGear(cur - 1, s.speed, set);
      // Heel-toe window: ±4% of the target (min ±150 rpm). Goes green once the blip lands inside it.
      const w = Math.max(150, rpm * 0.04);
      if (rpm < REDLINE - 200) revMatch = { gear: cur - 1, rpm, lo: rpm - w, hi: rpm + w, inWindow: s.rpm >= rpm - w && s.rpm <= rpm + w };
    }
    this.hud = { upshift, revMatch, smode, smodeSrc, belowBlipSpeed, last: this.hud.last };
    return out;
  }
}

/**
 * Intercooler efficiency: how much of the heat the turbos add the intercooler
 * removes. (compressor outlet − charge air) / (compressor outlet − intake).
 * Without a compressor outlet sensor, estimate it from the pressure ratio at
 * 72% compressor efficiency, which is typical for small twin turbos.
 */
export function icEfficiency(v: Record<string, number>, boostKpa: number, iatLocation: Settings['iatLocation'] = 'postIc'): { eff: number; estimated: boolean } | null {
  // PID 0F is either the charge air (post-intercooler) or the turbo inlet, depending on the car. Garage → Advanced says which.
  const intake = iatLocation === 'preTurbo' ? v.iat ?? v.ambient : v.iatSensor ?? v.ambient;
  const charge = iatLocation === 'preTurbo' ? v.cact : v.cact ?? v.iat;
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
  private recent: { t: number; throttle: number; gear: number | null }[] = [];
  retard = 0;
  estimated = true;
  feed(s: Sample): number {
    if (s.v.knock != null) { this.estimated = false; this.retard = Math.abs(s.v.knock); return this.retard; }
    this.recent.push({ t: s.t, throttle: s.throttle, gear: s.gear });
    while (this.recent.length && s.t - this.recent[0].t > 1500) this.recent.shift();
    const tim = s.v.timing;
    if (tim == null || s.rpm < 1500) { this.retard *= 0.95; return this.retard; }
    // Without a real knock channel this is only a guess from timing advance. The ECU pulls timing on purpose
    // at every tip-in, shift and rev-match (torque management), and can go negative for traction/torque cuts:
    // none of that is knock, so only steady throttle in a steady gear counts (first drive: 10 false "events").
    const th = this.recent.map((x) => x.throttle);
    const transient = Math.max(...th) - Math.min(...th) > 10 || this.recent.some((x) => x.gear !== s.gear) || s.gear == null || tim < 0;
    if (transient) { this.retard *= 0.9; return this.retard; }
    const key = `${Math.round(s.rpm / 500)}:${Math.round((s.v.load ?? 0) / 10)}`;
    const b = this.base.get(key);
    if (b == null) { this.base.set(key, tim); return this.retard; }
    const r = b - tim;
    if (r >= 2 && s.boost > 10) this.retard = r; // sudden pull under boost: don't learn it as normal
    else { this.base.set(key, b + (tim - b) * 0.03); this.retard *= 0.9; }
    return this.retard;
  }
}

/**
 * Accelerator pedal scaled to real travel. PID 49 is a raw sensor percentage: the RZ34 reads 12.9% with the
 * foot off and 91% floored, so "pedal < 5%" (lift-off, idle) never happened and "WOT" was out of reach.
 * Rest = lowest reading seen (under 30%), floor = highest seen (at least 85% until the pedal has been floored).
 */
export class PedalScale {
  rest: number | null = null;
  full = 0;
  feed(raw: number): number {
    if (raw < 30) this.rest = this.rest == null ? raw : Math.min(this.rest, raw);
    this.full = Math.max(this.full, raw);
    const r = this.rest ?? 0, f = Math.max(this.full, 85);
    return f - r < 20 ? raw : Math.max(0, Math.min(100, ((raw - r) / (f - r)) * 100));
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
/** Slip comes from real wheel speeds (rear ws_rl/ws_rr, Drag mode), not the PID 0D vs GPS fallback. */
export const wheelSpeedSlip = (v: Record<string, number>) => v.ws_rl != null && v.ws_rr != null;

export function wheelSlip(v: Record<string, number>, speed: number, gpsSpeed: number | null, source: Settings['speedSource'] = 'rear'): number | null {
  if (v.ws_rl != null && v.ws_rr != null) {
    const rear = (v.ws_rl + v.ws_rr) / 2;
    const front = v.ws_fl != null && v.ws_fr != null ? (v.ws_fl + v.ws_fr) / 2 : gpsSpeed;
    if (front == null || front < 3) return rear > 5 ? 100 : null;
    return Math.max(0, ((rear - front) / front) * 100);
  }
  // GPS speed lags and wanders at low speed (first drive: "47% slip" on a gentle launch, 135% max), so the GPS
  // fallback only runs once both speeds are above 30 km/h. Launch slip needs real wheel speeds (Drag mode).
  if (gpsSpeed == null || gpsSpeed < 30 || speed < 30) return null;
  // PID 0D vs GPS. If 0D is the 4-wheel ABS average, the (non-driven) fronts dilute rear spin by half.
  const k = source === 'abs4' ? 2 : 1;
  return Math.max(0, ((speed - gpsSpeed) / gpsSpeed) * 100 * k);
}

/** Tire temperature band. TPMS sensors read air temp inside the tire, which runs cooler than the tread. */
export function tireBand(tempC: number | null | undefined, s: Settings): 'cold' | 'ok' | 'hot' | 'over' | null {
  if (tempC == null) return null;
  return tempC < s.tireColdC ? 'cold' : tempC < s.tireHotC ? 'ok' : tempC < s.tireHotC + 15 ? 'hot' : 'over';
}

/**
 * Heat-soak predictor ("pulls remaining before timing pull").
 * Learns two things live: how much charge-air temp (CAT) rises per full-throttle pull,
 * and how fast it recovers toward ambient while cruising (first-order, per second).
 * Limit = CAT where timing pull started last time (learned from Knock Guard), else the heat-soak setting.
 */
export class HeatSoakPredictor {
  private inPull = false;
  private pullStartCat = 0;
  private prevT = 0;
  private prevCat: number | null = null;
  risePerPull: number;
  recoverK = 0.012; // 1/s: fraction of (CAT - ambient - floor) shed per second at cruise
  limitC: number | null = null;
  constructor(upgradedHx: boolean) { this.risePerPull = upgradedHx ? 6 : 9; }
  feed(s: Sample, set: Settings): { delta: number; pullsLeft: number; cruiseSecPerPull: number; limit: number } | null {
    const cat = set.iatLocation === 'preTurbo' ? s.v.cact : s.v.cact ?? s.v.iat;
    const amb = s.v.ambient ?? (set.iatLocation === 'preTurbo' ? s.v.iat : undefined);
    const dt = this.prevT ? (s.t - this.prevT) / 1000 : 0;
    this.prevT = s.t;
    if (cat == null || amb == null) return null;
    if ((s.v.knockRet ?? 0) >= 2 && s.boost > 40) this.limitC = this.limitC == null ? cat : this.limitC * 0.8 + cat * 0.2;
    const wot = s.throttle > 85 && s.boost > 40;
    if (wot && !this.inPull) { this.inPull = true; this.pullStartCat = cat; }
    if (!wot && this.inPull) {
      this.inPull = false;
      const rise = cat - this.pullStartCat;
      if (rise > 1 && rise < 30) this.risePerPull = this.risePerPull * 0.7 + rise * 0.3;
    }
    if (!wot && this.prevCat != null && dt > 0 && dt < 2 && s.throttle < 40) {
      const excess = this.prevCat - amb - 4;
      const fall = this.prevCat - cat;
      if (excess > 4 && fall > 0) this.recoverK = this.recoverK * 0.98 + Math.min(0.08, fall / dt / excess) * 0.02;
    }
    this.prevCat = cat;
    const limit = this.limitC ?? set.catHotC;
    const pullsLeft = Math.max(0, Math.floor((limit - cat) / Math.max(1, this.risePerPull)));
    const excess = Math.max(1, cat - amb - 4);
    const cruiseSecPerPull = Math.min(600, Math.round(this.risePerPull / Math.max(0.002, this.recoverK * excess)));
    return { delta: cat - amb, pullsLeft, cruiseSecPerPull, limit };
  }
}

/** Seconds until oil reaches the warm threshold, from the last ~60 s of oil temp (linear fit). null = not warming / unknown. */
export function warmupEta(hist: Sample[], warmC: number): number | null {
  const pts = hist.filter((x) => x.v.oil != null).map((x) => [x.t / 1000, x.v.oil as number]);
  if (pts.length < 10) return null;
  const last = pts[pts.length - 1][1];
  if (last >= warmC) return 0;
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
  const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / Math.max(1e-6, pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0));
  if (slope < 0.005) return null;
  return Math.round((warmC - last) / slope);
}

/** Recommended idle before shut-off after boost-heavy driving: 0–90 s from weighted boost-seconds in the recent history (about the last minute). */
export function turboCooldownSec(hist: Sample[]): number {
  let boostSec = 0;
  for (let i = 1; i < hist.length; i++) {
    const dt = (hist[i].t - hist[i - 1].t) / 1000;
    if (dt > 0 && dt < 2 && hist[i].boost > 50) boostSec += dt * Math.min(2, hist[i].boost / 100);
  }
  return Math.min(90, Math.round(boostSec * 1.5));
}
