/**
 * Scripted, deterministic drive simulator (for the pre-release test suite and repeatable demos).
 * Unlike SimModel (an endless random loop), a script is a list of driver actions: idle, shift
 * through the gears, rev-match a downshift, hold a WOT pull, launch, lose the adapter, switch off.
 * It integrates simple RZ34 physics at 10 Hz by default (dtMs: 50 for 20 Hz) (FS6R31A ratios, VR30DDTT torque curve, drag, rolling
 * resistance), records what the car would report over OBD, and keeps the true gear alongside so
 * the gear calculation can be checked against ground truth.
 */
import { FS6R31A } from './gearRatio';
import { GearTracker, IDLE_CEILING_RPM } from './gearRatio';
import { GearPick, GearSetup, selectGear } from './gearSelect';
import { intensityOf, Sample } from './types';
import type { LinkEvent } from './linkMarkers';

const G = 9.80665;

export type SimCar = {
  seed: number;
  tireCircM: number;
  massKg: number;
  /** torque multiplier (1 = stock; an intake or tune is a few % more) */
  torqueScale: number;
  /** charge-air rise per second of full boost, °C/s (stock heat exchanger ~1.6) */
  catRisePerSec: number;
  /** charge-air recovery toward ambient, 1/s (stock ~0.035) */
  catRecoverK: number;
  ambientC: number;
  oilStartC: number;
  coolantStartC: number;
  startT: number;
  /** alternator charging voltage while running */
  chargeV: number;
  /** ms per sample (100 = 10 Hz, the suite's default; 50 = 20 Hz for Studio fixtures) */
  dtMs: number;
};
const DEFAULT_CAR: SimCar = { seed: 1, tireCircM: 2.12, massKg: 1684, torqueScale: 1, catRisePerSec: 1.6, catRecoverK: 0.035, ambientC: 24, oilStartC: 45, coolantStartC: 30, startT: Date.UTC(2026, 11, 10, 15, 0, 0), chargeV: 14.2, dtMs: 100 };

/** Truth per sample: 1–6 = in gear, 0 = neutral / stopped, -1 = transition (clutch moving, debounce). */
export type Truth = number;
export type Mark = { name: string; t: number; idx: number };

function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class ScriptedDrive {
  readonly car: SimCar;
  samples: Sample[] = [];
  truth: Truth[] = [];
  /** what the app's gear selection returned for each sample (gear, neutral flag, known) */
  picks: GearPick[] = [];
  events: LinkEvent[] = [];
  marks: Mark[] = [];
  private rnd: () => number;
  private tracker = new GearTracker();
  t: number;
  v = 0; // m/s
  gear = 1; // engaged gear (0 = neutral)
  rpm = 0;
  oil: number; coolant: number; iat: number;
  private online = true;
  private prevRpm = 0;
  private engineOn = true;
  private lat = 34.0522; private lon = -118.2437;
  private boost = -60;
  private get hz() { return 1000 / this.car.dtMs; }

  constructor(car: Partial<SimCar> = {}, private setup: GearSetup = 'obd') {
    this.car = { ...DEFAULT_CAR, ...car };
    this.rnd = prng(this.car.seed);
    this.t = this.car.startT;
    this.oil = this.car.oilStartC; this.coolant = this.car.coolantStartC; this.iat = this.car.ambientC + 6;
    this.rpm = 1100; // cold fast idle
  }

  // ---- physics ----
  private overall(g = this.gear) { return FS6R31A.ratios[g - 1] * FS6R31A.final; }
  private wheelRpm() { return (this.v / this.car.tireCircM) * 60; }
  rpmIn(g: number, v = this.v) { return (v / this.car.tireCircM) * 60 * FS6R31A.ratios[g - 1] * FS6R31A.final; }
  speedFor(g: number, rpm: number) { return (rpm * this.car.tireCircM) / (60 * FS6R31A.ratios[g - 1] * FS6R31A.final); }
  /** VR30DDTT-ish: 260 Nm off boost, ~475 Nm plateau once spooled (~2,800 rpm), power-limited to ~298 kW up top. */
  private spool(rpm: number) { return Math.max(0, Math.min(1, (rpm - 1500) / 1300)); }
  private torque(rpm: number, thr: number) {
    const sp = this.spool(rpm) * (thr / 100);
    let tq = (260 + 215 * sp) * this.car.torqueScale;
    const omega = (rpm * 2 * Math.PI) / 60;
    tq = Math.min(tq, (298000 * this.car.torqueScale) / Math.max(omega, 1));
    return tq * (thr / 100);
  }
  private accel(thr: number, brakeMs2 = 0) {
    const m = this.car.massKg, v = this.v;
    const r = this.car.tireCircM / (2 * Math.PI);
    const drive = this.gear > 0 && thr > 0 ? (this.torque(this.rpm, thr) * this.overall() * 0.86) / r : 0;
    const resist = 0.5 * 1.2 * 0.66 * v * v + (v > 0.1 ? 0.012 * m * G : 0);
    const engBrake = this.gear > 0 && thr < 5 && v > 1 ? 0.04 * m * G * (this.overall() / 13) : 0;
    const mEff = m * (1.04 + 0.0025 * (this.gear > 0 ? this.overall() ** 2 : 0));
    return (drive - resist - engBrake) / mEff - brakeMs2;
  }

  /** Advance one tick and record a sample (unless the adapter is offline). */
  private tick(thr: number, a: number, truth: Truth, rpmOverride?: number) {
    this.t += this.car.dtMs;
    const dt = this.car.dtMs / 1000;
    this.v = Math.max(0, this.v + a * dt);
    if (!this.engineOn) this.rpm = 0;
    else if (rpmOverride != null) this.rpm = rpmOverride;
    else if (this.gear > 0 && this.v > 0.5) this.rpm = Math.max(750, this.rpmIn(this.gear));
    else this.rpm = this.oil < 50 ? 1100 : 750;
    // boost: vacuum at light load, ~15 psi (105 kPa) once spooled, ~12 % taper past 5,800 rpm
    const target = thr > 60 ? 105 * this.car.torqueScale * this.spool(this.rpm) * (this.rpm > 5800 ? 1 - ((this.rpm - 5800) / 1000) * 0.12 : 1) : -60 + thr * 1.2;
    this.boost += (target - this.boost) * Math.min(1, dt * 6);
    if (!this.engineOn) this.boost = 0;
    // temperatures
    const load = thr;
    this.oil += ((100 + load * 0.1) - this.oil) * (this.v > 1 ? 0.0035 : 0.0015) * dt * (this.engineOn ? 1 : 0);
    this.coolant += ((90 + load * 0.03) - this.coolant) * 0.01 * dt * (this.engineOn ? 1 : 0);
    const boosting = thr > 85 && this.boost > 40;
    if (boosting) this.iat += this.car.catRisePerSec * (this.boost / 100) * dt;
    else this.iat -= (this.iat - (this.car.ambientC + 6)) * this.car.catRecoverK * dt;
    // position: straight road east, flat
    this.lon += (this.v * dt) / (111320 * Math.cos((this.lat * Math.PI) / 180));
    // below the idle ceiling the app deliberately shows no gear (and needs one more sample to confirm after it)
    if (truth > 0 && (this.rpm < IDLE_CEILING_RPM + 15 || this.prevRpm < IDLE_CEILING_RPM + 15)) truth = -1;
    this.prevRpm = this.rpm;
    if (!this.online) return;
    const noise = this.engineOn ? (this.rnd() - 0.5) * 20 : 0;
    const rpm = Math.max(0, this.rpm + noise);
    const speed = this.v * 3.6;
    const pick = selectGear(this.tracker, this.setup, rpm, speed, this.t, { transmission: 'MT', tireCircM: this.car.tireCircM });
    const gLon = a / G;
    const s: Sample = {
      t: this.t, lat: this.lat, lon: this.lon, alt: 120, heading: 90, speed, rpm: this.setup === 'phone' ? 0 : rpm, throttle: this.setup === 'phone' ? 0 : thr,
      boost: this.setup === 'phone' ? 0 : this.boost, gear: pick.gear, gLat: 0, gLon, gTot: Math.abs(gLon), intensity: 0,
      v: this.setup === 'phone' ? { speed } : {
        rpm, speed, throttle: thr, map: this.boost + 101.3, baro: 101.3, ambient: this.car.ambientC, iat: this.iat, oil: this.oil, coolant: this.coolant,
        voltage: this.engineOn ? this.car.chargeV + (this.rnd() - 0.5) * 0.08 : 12.4, timing: this.engineOn ? 20 - load * 0.12 : 0,
      },
    };
    s.intensity = intensityOf(s);
    this.samples.push(s);
    this.truth.push(truth);
    this.picks.push(pick);
  }
  private mark(name: string) { this.marks.push({ name, t: this.t, idx: this.samples.length - 1 }); }
  private clutchInAt: number | null = null;
  /** Ground truth (-1 = not checkable); under 5 mph a gear can't be told from a rolling clutch-in, so those samples are skipped (-1). */
  private truthNow(): Truth {
    const kmh = this.v * 3.6;
    if (kmh < 0.5) return 0;
    if (kmh < 8) return -1;
    if (this.gear > 0) return this.gear;
    // clutch in: the engine idles at ~800 rpm, which equals some gear's rpm below ~41 km/h, so neutral is only
    // knowable (and only checked) above 45 km/h
    return kmh >= 45 && this.clutchInAt != null && this.t - this.clutchInAt > 250 ? 0 : -1;
  }

  // ---- driver actions ----
  idle(sec: number) { this.gear = 0; this.v = 0; for (let i = 0; i < sec * this.hz; i++) this.tick(0, 0, 0); return this; }

  /** Clutch in, change gear, clutch out (~400 ms). revMatch: blip to the new gear's rpm (downshift) / let it fall to it (upshift). */
  shift(to: number, opts: { revMatch?: boolean; brake?: number } = {}) {
    const from = this.gear, r0 = this.rpm, revMatch = opts.revMatch ?? true;
    const steps = Math.max(2, Math.round(400 / this.car.dtMs)); // clutch in ~400 ms
    for (let k = 1; k <= steps; k++) {
      const target = this.rpmIn(to) * (to > from ? 1.01 : 1.02);
      const f = (k * 4) / steps; // progress in the original 10 Hz steps
      const rpm = revMatch ? r0 + (target - r0) * Math.min(1, f / 2) : Math.max(900, r0 - 600 * f);
      this.gear = 0;
      this.tick(0, this.accel(0, opts.brake ?? 0.2), -1, rpm);
    }
    this.gear = to;
    this.tick(0, this.accel(0, opts.brake ?? 0), -1); // clutch fully up: first locked sample
    this.mark(`shift ${from}-${to}${revMatch ? '' : ' (no blip)'}`);
    return this;
  }

  /** Accelerate in the current gear at a throttle until rpm or speed is reached. */
  accelerate(thr: number, untilRpm: number, untilKmh = Infinity) {
    for (let i = 0; i < 2000 && this.rpm < untilRpm && this.v * 3.6 < untilKmh; i++) this.tick(thr, this.accel(thr), this.truthNow());
    return this;
  }

  /** Pull away from a stop in 1st (clutch slips until it locks). */
  pullAway(thr: number, launchRpm: number) {
    this.gear = 1;
    for (let i = 0; i < 200; i++) {
      const lockRpm = this.rpmIn(1);
      if (lockRpm >= launchRpm * 0.95 || (thr < 50 && lockRpm > 900)) break;
      const a = thr > 50 ? Math.min(8.5, this.accel(thr) * 1.4) : 1.2;
      this.tick(thr, a, -1, launchRpm);
    }
    return this;
  }

  /** Light-throttle shifts up to `toGear`, shifting at `shiftRpm`. */
  upshifts(toGear: number, shiftRpm: number, thr = 35) {
    if (this.v < 0.5) this.pullAway(thr, 1300);
    while (this.gear < toGear) { this.accelerate(thr, shiftRpm); this.shift(this.gear + 1); }
    return this;
  }

  /** Hold a speed in the current gear. */
  cruise(sec: number) {
    for (let i = 0; i < sec * this.hz; i++) {
      const thr = Math.max(0, Math.min(60, 12 + (-this.accel(0)) * 25));
      this.tick(thr, 0, this.truthNow());
    }
    return this;
  }

  /** Brake (m/s²) to a speed, staying in gear. */
  brakeTo(kmh: number, decel = 3) {
    for (let i = 0; i < 2000 && this.v * 3.6 > kmh; i++) {
      // clutch in before the engine lugs below 1,000 rpm
      if (this.gear > 0 && this.rpmIn(this.gear) < 1000) { this.gear = 0; this.clutchInAt = this.t; }
      this.tick(0, -decel, this.truthNow(), this.gear === 0 ? 800 : undefined);
    }
    if (kmh <= 0) { this.v = 0; this.gear = 0; }
    return this;
  }

  /** Clutch in and coast (engine falls to idle): neutral. */
  coastNeutral(sec: number) {
    this.gear = 0; this.clutchInAt = this.t;
    for (let i = 0; i < sec * this.hz; i++) this.tick(0, this.accel(0), this.truthNow(), 800);
    return this;
  }

  /** Full-throttle pull in a gear from one rpm to another (roll-on). */
  wotPull(gear: number, fromRpm: number, toRpm: number, label = `wot ${gear}`) {
    if (this.gear !== gear) { this.v = this.speedFor(gear, fromRpm); this.gear = gear; }
    while (this.rpm > fromRpm + 50 && this.v > 1) this.tick(0, -1.5, this.truthNow());
    while (this.rpm < fromRpm - 50) this.tick(25, Math.max(0.6, this.accel(25)), this.truthNow());
    this.mark(label + ' start');
    this.accelerate(100, toRpm);
    this.mark(label + ' end');
    return this;
  }

  /** Standing launch: WOT, clutch slip at launchRpm, shift at shiftRpm until targetKmh. */
  launch(targetKmh: number, launchRpm = 3800, shiftRpm = 6600) {
    this.mark('launch');
    this.pullAway(100, launchRpm);
    while (this.v * 3.6 < targetKmh) {
      this.accelerate(100, shiftRpm, targetKmh);
      if (this.v * 3.6 >= targetKmh) break;
      this.shift(this.gear + 1, { brake: 0 });
    }
    this.mark('launch end');
    return this;
  }

  /** Adapter drops out for `ms`; the app logs obdDrop when it notices and obdBack (with the gap) when it reconnects. */
  dropout(ms: number, explained = true) {
    const lastT = this.t;
    this.online = false;
    const thr = Math.max(0, Math.min(60, 12 + (-this.accel(0)) * 25));
    const steps = Math.round(ms / this.car.dtMs);
    for (let i = 0; i < steps; i++) this.tick(thr, 0, -1);
    this.online = true;
    if (explained) {
      const drop = lastT + 50, back = this.t + this.car.dtMs; // noticed 50 ms after the last frame; back with the next frame
      this.events.push({ t: drop, kind: 'obdDrop', ms: null }, { t: back, kind: 'obdBack', ms: back - drop });
    }
    this.marks.push({ name: explained ? 'dropout' : 'gap', t: lastT, idx: this.samples.length - 1 });
    return this;
  }

  /** Engine off: rpm 0, a few seconds of frames, done. */
  shutoff(sec = 3) { this.engineOn = false; this.gear = 0; this.v = 0; for (let i = 0; i < sec * this.hz; i++) this.tick(0, 0, 0); this.mark('shutoff'); return this; }
}

/**
 * The reference drive for the pre-release suite: cold start (oil 113 °F) → gentle 1–6 upshifts and
 * rev-matched downshifts until the oil passes 175 °F (one lazy downshift on the first lap), a neutral
 * coast, three WOT pulls (3rd, 3rd, 4th) that heat-soak the charge air past 135 °F, a 0–60 launch,
 * an OBD dropout and reconnect, an unexplained recording gap, cool-down idle, shutoff.
 */
export function referenceDrive(car: Partial<SimCar> = {}, setup: GearSetup = 'obd') {
  const d = new ScriptedDrive(car, setup);
  d.idle(40);
  let lap = 0;
  while (d.oil < 82 && lap < 12) {
    d.upshifts(6, 2600, 35).cruise(45);
    d.brakeTo(95, 2).shift(5).brakeTo(75, 2).shift(4).brakeTo(60, 2).shift(3, { revMatch: lap !== 0 }).cruise(4);
    d.coastNeutral(3).shift(3).cruise(3);
    d.brakeTo(0, 2.5).idle(4);
    lap++;
  }
  d.upshifts(3, 2600, 30).cruise(5);
  d.wotPull(3, 2500, 6800, 'wot 3 #1').brakeTo(60, 3).cruise(15);
  d.wotPull(3, 2500, 6800, 'wot 3 #2').brakeTo(70, 3).shift(4).cruise(4);
  d.wotPull(4, 2500, 6500, 'wot 4 #3').brakeTo(80, 3).shift(5).cruise(60);
  d.brakeTo(0, 3).idle(4);
  d.launch(100);
  d.brakeTo(70, 3).shift(3).shift(4).shift(5).cruise(10);
  d.dropout(4200, true).cruise(10);
  d.dropout(2500, false).cruise(8);
  d.brakeTo(0, 2.5).idle(30).shutoff(3);
  return d;
}

/** Short warm session with WOT pulls (A/B tests and baselines): warm idle, roll-on pulls in 3rd, cool-down. */
export function pullSession(car: Partial<SimCar> = {}, pulls = 3) {
  const d = new ScriptedDrive({ oilStartC: 92, coolantStartC: 88, ...car });
  d.idle(20).upshifts(3, 2600, 30).cruise(10);
  d.wotPull(3, 1750, 6800, 'wot response').brakeTo(60, 3).cruise(90);
  for (let i = 0; i < pulls; i++) d.wotPull(3, 2500, 6800, `wot ${i + 1}`).brakeTo(60, 3).cruise(120);
  d.upshifts(5, 2600, 30).cruise(60).brakeTo(0, 2.5).idle(20).shutoff(2);
  return d;
}
