/**
 * A pretend Nissan Z driving a twisty loop. Feeds the simulator adapter (so the
 * whole OBD code path is exercised) plus fake GPS and G-force, so the app can be
 * tried with no car. Gear ratios/final drive are approximations, not factory data.
 */
const G = 9.81;
// 6-speed manual (FS6R31A) and 9AT ratios live in telemetry-core so phone and ZLink Studio share them
import { AT9, FS6R31A, REDLINE as CORE_REDLINE } from '../../packages/telemetry-core/src/gearRatio';
export const MT_RATIOS: number[] = [...FS6R31A.ratios];
export const MT_FINAL: number = FS6R31A.final;
export const AT_RATIOS: number[] = [...AT9.ratios];
export const AT_FINAL: number = AT9.final;
export const REDLINE = CORE_REDLINE;
const RATIOS = MT_RATIOS;
const FINAL = MT_FINAL;
const TIRE_CIRC = 2.09; // m, rolling circumference of 275/35R19 or 245/45R18 (both ~2.12 m unloaded)

export type SimState = {
  lat: number; lon: number; heading: number;
  speed: number; rpm: number; throttle: number; load: number; map: number; baro: number;
  coolant: number; oil: number; iat: number; ambient: number; voltage: number; fuel: number;
  timing: number; maf: number; gLat: number; gLon: number; gear: number; runTime: number; alt: number;
};

type P = { x: number; y: number; s: number; k: number };

export type PedalPos = 'up' | 'half' | 'floor';

export class SimModel {
  private path: P[] = [];
  private len = 0;
  private s = 0;
  private v = 0;
  private gear = 1;
  private t = 0;
  private lastA = 0;
  /** Demo drag runs: stop, launch flat out to ~115 mph, brake, repeat. */
  dragDemo = false;
  /**
   * Demo shift point: follows the live shift-light target (the engine sets it), and every third full-throttle
   * upshift goes late, just past 6,800, so Garage → Demo Drive shows every shift-light stage (approach, ready, shift,
   * over-rev, post-shift) on the phone strip and the watch ring.
   */
  shiftRpm = 6600;
  private wotShifts = 0;
  private upshiftAt(throttle: number) { return throttle > 80 && this.wotShifts % 3 === 2 ? (this.shiftRpm < 5000 ? 6600 : Math.max(REDLINE + 60, this.shiftRpm + 190)) : this.shiftRpm; }
  private dragPhase: 'stop' | 'run' | 'brake' = 'stop';
  private dragT = 0;
  private dragS = 0;
  private soak = 0; // intercooler heat soak, builds on back-to-back pulls
  private knockT = 0;
  private clutch = 0; // seconds left with the clutch in during a shift
  private clutchRpm = 0;
  /** demo feet: what the pedals do around a shift (most lifts clean, some sloppy so every strip colour shows up) */
  private footGas = 0; private footRamp = 0;
  /** Demo Drive: tap the CLUTCH pill in Coach to hold the simulated pedal down, tap again to let go */
  clutchHeld = false;
  /** CAN Diff Finder demo: where the simulated pedal is held (null = the demo drives) */
  pedalPos: PedalPos | null = null;
  /** Pedal scan demo: the simulated brake pedal */
  brakeHeld = false;
  /** Parking brake scan demo: the simulated lever */
  parkOn = true;
  /** tests: read the clutch through the simulated CAN frame like on the car, instead of the direct value */
  realCan = false;
  st: SimState;
  constructor(private lat0 = 34.0522, private lon0 = -118.2437) {
    const N = 900, R = 1400;
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const r = R * (1 + 0.22 * Math.sin(3 * a) + 0.1 * Math.sin(7 * a + 1) + 0.05 * Math.sin(13 * a));
      pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) * 0.7 });
    }
    let s = 0;
    this.path = pts.map((p, i) => {
      const a = pts[(i - 1 + N) % N], b = pts[(i + 1) % N];
      if (i > 0) s += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
      const h1 = Math.atan2(p.y - a.y, p.x - a.x), h2 = Math.atan2(b.y - p.y, b.x - p.x);
      let dh = h2 - h1;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      const ds = (Math.hypot(p.x - a.x, p.y - a.y) + Math.hypot(b.x - p.x, b.y - p.y)) / 2;
      return { ...p, s, k: dh / ds };
    });
    this.len = s + Math.hypot(pts[0].x - pts[N - 1].x, pts[0].y - pts[N - 1].y);
    this.st = {
      lat: lat0, lon: lon0, heading: 0, speed: 0, rpm: 750, throttle: 0, load: 20, map: 35, baro: 101,
      coolant: 70, oil: 60, iat: 28, ambient: 22, voltage: 14.3, fuel: 72, timing: 12, maf: 4,
      gLat: 0, gLon: 0, gear: 1, runTime: 0, alt: 120,
    };
  }

  private at(s: number): P {
    s = ((s % this.len) + this.len) % this.len;
    let lo = 0, hi = this.path.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.path[m].s <= s) lo = m; else hi = m - 1; }
    return this.path[lo];
  }

  step(dt: number) {
    this.t += dt;
    // Target speed from the tightest curve in the next 120 m, with an "aggression" wave
    let kmax = 0;
    for (let d = 0; d < 120; d += 10) kmax = Math.max(kmax, Math.abs(this.at(this.s + d + this.v * 0.5).k));
    const aggression = 0.75 + 0.35 * Math.sin(this.t / 40);
    const vCurve = Math.sqrt((0.9 * aggression * G) / Math.max(kmax, 1e-4));
    const vTarget = Math.min(vCurve, 33 * aggression);
    let a: number, throttle: number;
    if (this.dragDemo) {
      this.dragT += dt;
      if (this.dragPhase === 'stop') {
        throttle = 0; a = -8; // brake to a full stop, then sit still for 3 s so the timer arms
        if (this.v > 0.3) this.dragT = 0;
        else if (this.dragT > 3) { this.dragPhase = 'run'; this.dragT = 0; }
      } else if (this.dragPhase === 'run') {
        throttle = 100;
        a = Math.max(1.2, (this.v < 6 ? 6.2 : 8.4 - this.v * 0.13));
        if (this.v > 58) { this.dragPhase = 'brake'; this.dragT = 0; }
      } else {
        throttle = 0; a = -9;
        if (this.v < 0.5) { this.dragPhase = 'stop'; this.dragT = 0; }
      }
    } else if (this.v < vTarget - 1) {
      throttle = Math.min(100, 25 + (vTarget - this.v) * 12);
      a = (throttle / 100) * Math.max(2.5, 7.5 - this.v * 0.09);
    } else if (this.v > vTarget + 1) {
      throttle = 0;
      a = -Math.min(10, (this.v - vTarget) * 2.2);
    } else {
      throttle = 18;
      a = 0;
    }
    this.v = Math.max(0, this.v + a * dt);
    this.lastA += (a - this.lastA) * Math.min(1, dt * 5);
    this.s = (this.s + this.v * dt) % this.len;

    // Gearbox
    const wheelRpm = (this.v / TIRE_CIRC) * 60;
    const top = RATIOS.length;
    let rpm = wheelRpm * RATIOS[this.gear - 1] * FINAL;
    const was = this.gear;
    if (rpm > this.upshiftAt(throttle) && this.gear < top) { this.gear++; if (throttle > 80) this.wotShifts++; }
    else if (throttle < 30 && rpm > 2800 && this.gear < top) this.gear++;
    else if (rpm < (throttle > 60 ? 3800 : 1500) && this.gear > 1) this.gear--;
    if (this.gear !== was && this.v > 3) {
      // Human shift: clutch in for ~0.3 s. Downshifts are blipped well most of the time, sometimes not.
      this.clutch = 0.3; this.footRamp = 0.35;
      const target = wheelRpm * RATIOS[this.gear - 1] * FINAL;
      const r = Math.random();
      this.footGas = this.gear < was ? 35 : r < 0.75 ? 0 : r < 0.92 ? 32 : 75;
      this.clutchRpm = this.gear < was ? (r < 0.6 ? target * (0.97 + Math.random() * 0.05) : r < 0.85 ? target * 0.9 : rpm) : target * (0.96 + Math.random() * 0.06);
    }
    rpm = Math.max(this.v < 2 && throttle > 50 ? 3500 : 750, wheelRpm * RATIOS[this.gear - 1] * FINAL);
    let foot = throttle;
    if (this.clutch > 0) { this.clutch -= dt; rpm = this.clutchRpm; foot = Math.min(100, this.footGas); }
    else if (this.footRamp > 0) { this.footRamp -= dt; foot = throttle * Math.min(1, 1 - this.footRamp / 0.35); }

    const p = this.dragDemo ? { ...this.at(0), k: 0 } : this.at(this.s), q = this.dragDemo ? this.at(3) : this.at(this.s + 3);
    const heading = Math.atan2(q.y - p.y, q.x - p.x);
    const st = this.st;
    const boostable = Math.min(1, Math.max(0, (rpm - 1600) / 1800));
    st.map = throttle > 20 ? 100 + (throttle / 100) * 105 * boostable : 30 + throttle * 2.5;
    if (this.dragDemo) this.dragS += this.v * dt;
    const px = this.dragDemo ? this.path[0].x + this.dragS : p.x, py = this.dragDemo ? this.path[0].y : p.y;
    st.lat = this.lat0 + py / 111320;
    st.lon = this.lon0 + px / (111320 * Math.cos((this.lat0 * Math.PI) / 180));
    st.heading = (90 - (heading * 180) / Math.PI + 360) % 360;
    st.speed = this.v * 3.6;
    st.rpm = rpm + (Math.random() - 0.5) * 20;
    st.throttle = foot;
    st.load = Math.min(100, 15 + throttle * 0.85);
    st.gLat = (this.v * this.v * p.k) / G;
    st.gLon = this.lastA / G;
    st.gear = this.gear;
    st.coolant += ((88 + st.load * 0.06) - st.coolant) * dt * 0.02;
    st.oil += ((96 + st.load * 0.12) - st.oil) * dt * 0.01;
    const boosting = st.map > 130;
    this.soak = Math.max(0, Math.min(1, this.soak + (boosting ? dt * 0.03 : -dt * 0.006)));
    st.iat += ((30 + boostable * throttle * 0.08 + this.soak * 24) - st.iat) * dt * 0.1;
    st.fuel = Math.max(0, st.fuel - dt * 0.0015 * (1 + throttle / 30));
    st.maf = 3 + (rpm / 7000) * (st.map / 100) * 160;
    st.timing = 25 - st.load * 0.18;
    if (boosting && this.knockT <= 0 && Math.random() < dt * (0.01 + this.soak * 0.05)) this.knockT = 0.6;
    if (this.knockT > 0) { this.knockT -= dt; st.timing -= 2.5 + this.soak * 2; }
    st.voltage = 14.2 + (Math.random() - 0.5) * 0.1;
    st.runTime += dt;
    st.alt = 120 + 25 * Math.sin(this.s / 900) + 10 * Math.sin(this.s / 230);
  }

  private opcHighSince: number | null = null;
  /** Two-stage oil pump: low stage at light load, high stage above ~3,500 rpm under load (~250 ms to build). */
  private oilPress() {
    const st = this.st, now = Date.now();
    const wantHigh = st.rpm > 3500 && st.load > 50;
    if (wantHigh) this.opcHighSince ??= now; else if (st.rpm < 3200) this.opcHighSince = null;
    const built = this.opcHighSince ? Math.min(1, (now - this.opcHighSince) / 250) : 0;
    const visc = Math.max(0.8, Math.min(1.4, 1.4 - (st.oil - 60) / 100));
    return Math.round((120 + st.rpm * 0.045 + built * 160) * visc);
  }

  /** simulated pedal: how far down it is */
  pedal(): PedalPos { return this.pedalPos ?? (this.clutch > 0 || this.clutchHeld ? 'floor' : 'up'); }
  /**
   * Made-up broadcast frames for Demo Drive, shaped like a real bus: two clutch switches (the lower one where a 370Z has
   * it), a counter + checksum, rpm, gear position and a slow counter. Not RZ34 data.
   */
  canFrames(): [number, number[]][] {
    const n = ++this.canN, p = this.pedal(), r = Math.round(this.st.rpm * 8), hold = this.pedalPos != null;
    return [
      [0x180, [r >> 8 & 255, r & 255, 0, 0, 0, Math.round(this.st.throttle * 2.55), n & 255, (n * 7) & 255]],
      [0x216, [p === 'floor' ? 0x6c : 0x64, 0, 0x12, n & 15]],
      [0x2a4, [0x40, 0x11, p === 'up' ? 0x90 : 0x80, 0]],
      [0x421, [hold ? 24 : 120 + this.gear * 8, 0, 0]],
      [0x551, [80, (n >> 7) & 255, 0, 0x84, 0, 0, 0, 0]],
    ];
  }
  private canN = 0;
  /**
   * Made-up enhanced codes for the pedal scan demo: a brake switch with a pressure that follows it and two counters at
   * the brake computer, two clutch switches in one byte at the engine computer, the parking brake at the meter. Not RZ34 data. null = no such code.
   */
  pedalDids(header: string, did: number): number[] | null {
    const n = ++this.didN, on = this.brakeHeld;
    if (header === '740') switch (did) {
      case 0x1102: return [0x00, on ? 0x1c : 0x14, 0x80];
      case 0x1108: return on ? [0x01, 0x40 + (n % 7)] : [0x00, 0x02];
      case 0x1110: return [n & 255];
      case 0x1115: return [0x5a, (n >> 4) & 255];
      case 0x1120: return [0x33, 0x00, 0x7f, 0x10];
    }
    if (header === '743' && did === 0x1105) return [0x40 | (this.parkOn ? 0x02 : 0), 0x19];
    if (header === '743' && did === 0x1130) return [0x5a, (n >> 3) & 255];
    if (header === '7E0' && did === 0x1114) { const p = this.pedal(); return [0x80 | (p !== 'up' ? 0x04 : 0) | (p === 'floor' ? 0x20 : 0), 0x07]; }
    return null;
  }
  private didN = 0;

  extras(): Record<string, number> {
    const st = this.st, v = st.speed;
    const launch = this.dragDemo && this.dragPhase === 'run' && this.v < 14 ? Math.max(0, 0.14 - this.v * 0.01) : 0;
    const out: Record<string, number> = {
      smode: 0,
      ...(this.realCan ? {} : { clutchSw: this.pedal() === 'up' ? 0 : 1 }),
      oilPress: this.oilPress(),
      wgdc: Math.max(0, Math.min(100, (st.map - 100) * 0.55 + (st.rpm > 5500 ? 8 : 0))),
      ws_fl: v, ws_fr: v, ws_rl: v * (1 + launch), ws_rr: v * (1 + launch * 1.05),
    };
    return out;
  }
}
