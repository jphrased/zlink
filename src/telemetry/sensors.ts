import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';
import { startNativeLocation, startNativeMotion } from './phoneNative';

type V3 = { x: number; y: number; z: number };
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a: V3, b: V3) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mul = (a: V3, k: number) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const add = (a: V3, b: V3) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const cross = (a: V3, b: V3) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: V3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: V3) => { const n = norm(a) || 1; return mul(a, 1 / n); };

/** A position source. Phone GPS today; an external 10-25 Hz receiver (RaceBox etc.) can implement this later. */
export interface GpsSource {
  start(cb: (fix: { lat: number; lon: number; alt: number | null; speed: number | null; heading: number | null; t: number; msl?: boolean; /** how far off the position may be, m */ acc?: number | null; altAcc?: number | null }) => void): Promise<void>;
  stop(): void;
}

export class PhoneGps implements GpsSource {
  private sub: { remove(): void } | null = null;
  async start(cb: Parameters<GpsSource['start']>[0]) {
    if (this.sub) return;
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return;
    // ZLink's own listener keeps running while Maps or Spotify is in front; expo-location stops itself off screen
    this.sub = startNativeLocation(200, (f) => cb({ ...f, speed: f.speed != null && f.speed >= 0 ? f.speed * 3.6 : null }));
    if (this.sub) return;
    this.sub = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 200, distanceInterval: 0 },
      (p) => cb({
        lat: p.coords.latitude, lon: p.coords.longitude, alt: p.coords.altitude ?? null,
        speed: p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed * 3.6 : null,
        heading: p.coords.heading != null && p.coords.heading >= 0 ? p.coords.heading : null, t: p.timestamp, acc: p.coords.accuracy ?? null, altAcc: p.coords.altitudeAccuracy ?? null,
      }),
    );
  }
  stop() { this.sub?.remove(); this.sub = null; }
}

/**
 * Phone IMU at 100 Hz, turned into car-frame G-force without caring how the
 * phone is mounted:
 *  - "down" comes from gravity (low-passed accelerometer)
 *  - "forward" is learned automatically by matching the phone's horizontal
 *    acceleration against the car's own speed changes from OBD
 *  - "right" is down x forward; its sign is checked against gyro yaw x speed
 * Calibrate (zero) once mounted, while parked: it removes sensor bias and restarts learning.
 * The recorded G does not use this: Android takes acceleration that lasts over a second or two out as tilt, so engine.ts
 * uses the car's speed change and the gyro. This feeds the short pulses that time launches and phone-only shifts.
 */
/** Ignore linear acceleration this long after (re)subscribing. */
export const IMU_SETTLE_MS = 1_000;
/** 2.5 g: beyond any road car's grip; a phone reading above it is a sensor glitch or the phone being handled. */
export const IMU_MAX_MS2 = 2.5 * 9.81;
export class PhoneImu {
  gLat = 0;
  gLon = 0;
  yawRate = 0; // rad/s
  learned = 0; // 0..1 confidence in the forward axis
  private grav: V3 = { x: 0, y: 0, z: 9.81 };
  private bias: V3 = { x: 0, y: 0, z: 0 };
  private fwdAcc: V3 = { x: 0, y: 0, z: 0 };
  private latSign = 0;
  private ah: V3 = { x: 0, y: 0, z: 0 }; // smoothed horizontal accel (m/s²), phone frame
  private calib: V3[] | null = null;
  private sub: { remove(): void } | null = null;
  /** 100 Hz longitudinal G (once the forward axis is learned), for the phone-only shift detector. */
  onLon: ((gLon: number, t: number) => void) | null = null;
  /** Phone barometer, hPa: comes with the motion events (DriveSensors.kt). */
  onPressure: ((hPa: number) => void) | null = null;
  hasPressure = false;
  private sum = { n: 0, a: { x: 0, y: 0, z: 0 } as V3, yaw: 0, g: { x: 0, y: 0, z: 0 } as V3 };
  private gravNow: V3 = { x: 0, y: 0, z: 9.81 }; // follows a moving phone within ~50 ms; grav takes seconds
  /** Gravity and turn rate right now, named as takeMotion records them: for LoosePhone. */
  pose(): Record<string, number> { return { mGx: this.gravNow.x, mGy: this.gravNow.y, mGz: this.gravNow.z, mYaw: this.yawRate }; }
  /** Mean raw motion (phone axes) since the last call: no learned direction, no bias removed. null = no reading. */
  takeMotion(): Record<string, number> | null {
    const { n, a, g, yaw } = this.sum;
    this.sum = { n: 0, a: { x: 0, y: 0, z: 0 }, yaw: 0, g: { x: 0, y: 0, z: 0 } };
    if (!n) return null;
    const r = (x: number, d = 1000) => Math.round((x / n) * d) / d;
    return { mAx: r(a.x), mAy: r(a.y), mAz: r(a.z), mGx: r(g.x, 100), mGy: r(g.y, 100), mGz: r(g.z, 100), mYaw: r(yaw, 10000) };
  }
  private still: V3[] = [];
  private stillSince: number | null = null;
  private lastAutoZero = 0;
  private rawLin: V3 = { x: 0, y: 0, z: 0 };

  /** Date.now() of the last IMU event (Android pauses sensors for background apps; see sessionGuard.ts). */
  lastAt: number | null = null;
  /** After (re)subscribing, the first readings aren't settled (Dec 19 drive: "4.99 g peak cornering" 3 s in). */
  private settleUntil = 0;
  private fresh = true;

  async start() {
    if (this.sub) return;
    this.settleUntil = Date.now() + IMU_SETTLE_MS;
    this.fresh = true;
    // ZLink's own listener keeps running while another app is in front; expo-sensors stops itself off screen
    this.sub = startNativeMotion((v) => {
      this.feed({ x: v[0], y: v[1], z: v[2] }, { x: -v[3], y: -v[4], z: -v[5] }, { x: v[6], y: v[7], z: v[8] });
      if (v[9] > 0) { this.hasPressure = true; this.onPressure?.(v[9]); }
    });
    if (this.sub) return;
    if (!(await DeviceMotion.isAvailableAsync())) return;
    DeviceMotion.setUpdateInterval(10);
    this.sub = DeviceMotion.addListener((m) => {
      const ag = m.accelerationIncludingGravity, lin = m.acceleration, r = m.rotationRate;
      const k = Math.PI / 180;
      // Android's expo-sensors puts the x / y / z rates in alpha / beta / gamma (its docs say z / x / y). Reading them
      // the documented way measured roll as yaw, which could flip left and right in the middle of a drive (Dec 24).
      this.feed(lin ?? null, ag ? (lin ? sub(ag, lin) : ag) : null, r ? { x: r.alpha * k, y: r.beta * k, z: r.gamma * k } : null);
    });
  }

  /** One reading in phone axes: linear acceleration (m/s²), gravity pointing DOWN (m/s²), rotation (rad/s). */
  feed(lin: V3 | null, g: V3 | null, rot: V3 | null, now = Date.now()) {
    this.lastAt = now;
    if (g) {
      // first event after (re)start: take gravity as measured (the phone may sit differently than last drive)
      this.grav = this.fresh && Math.abs(norm(g) - 9.81) < 3 ? g : add(this.grav, mul(sub(g, this.grav), now < this.settleUntil ? 0.2 : 0.02));
      this.gravNow = this.fresh ? g : add(this.gravNow, mul(sub(g, this.gravNow), 0.2));
      this.fresh = false;
    }
    const down = unit(this.grav);
    // settling, or a reading no car can produce: keep the last good G instead of a spike
    if (lin && (now < this.settleUntil || norm(lin) > IMU_MAX_MS2)) return;
    if (lin) {
      this.rawLin = lin;
      if (this.stillSince != null) { this.still.push(lin); if (this.still.length > 200) this.still.shift(); }
      let a = sub(lin, this.bias);
      a = sub(a, mul(down, dot(a, down)));
      if (this.calib) this.calib.push(a);
      this.ah = add(this.ah, mul(sub(a, this.ah), 0.15));
    }
    if (lin) {
      this.sum.n++; this.sum.a = add(this.sum.a, lin); this.sum.g = add(this.sum.g, g ?? this.grav);
      if (rot) this.sum.yaw += dot(rot, down);
    }
    if (rot) this.yawRate += (dot(rot, down) - this.yawRate) * 0.2;
    if (this.learned > 0.5) {
      const f = unit(sub(this.fwdAcc, mul(down, dot(this.fwdAcc, down))));
      const right = cross(down, f);
      this.gLon = dot(this.ah, f) / 9.81;
      this.gLat = (dot(this.ah, right) / 9.81) * (this.latSign < 0 ? -1 : 1);
      this.onLon?.(this.gLon, now);
    }
  }

  /** Feed the car's own longitudinal G (from OBD speed) and speed, to learn orientation. */
  teach(gLonCar: number, speedKmh: number) {
    if (Math.abs(gLonCar) > 0.08) {
      this.fwdAcc = add(this.fwdAcc, mul(this.ah, gLonCar));
      this.learned = Math.min(1, norm(this.fwdAcc) / 40);
    }
    if (this.learned > 0.5 && speedKmh > 20) {
      const expected = ((speedKmh / 3.6) * this.yawRate) / 9.81;
      const down = unit(this.grav);
      const f = unit(sub(this.fwdAcc, mul(down, dot(this.fwdAcc, down))));
      const raw = dot(this.ah, cross(down, f)) / 9.81;
      if (Math.abs(expected) > 0.15) this.latSign += Math.sign(raw * expected);
      this.latSign = Math.max(-50, Math.min(50, this.latSign));
    }
  }

  /**
   * Auto-zero: whenever the car has been stopped for > 2 s, the average reading of the last
   * second becomes the new bias (removes mount tilt / sensor drift) without forgetting which way
   * the phone faces. Call every frame with the road speed.
   */
  autoZero(speedKmh: number, t: number) {
    if (speedKmh > 0.8) { this.stillSince = null; this.still = []; return; }
    this.stillSince ??= t;
    if (t - this.stillSince > 2000 && t - this.lastAutoZero > 5000 && this.still.length >= 100) {
      const m = mul(this.still.reduce(add, { x: 0, y: 0, z: 0 }), 1 / this.still.length);
      if (norm(sub(m, this.bias)) < 1.5) this.bias = add(mul(this.bias, 0.5), mul(m, 0.5)); // ignore a phone being handled
      this.lastAutoZero = t;
      this.still = [];
    }
  }

  /** Zero the sensor: call while parked. Takes ~1.5 s. */
  async calibrate() {
    this.calib = [];
    await new Promise((r) => setTimeout(r, 1500));
    const c = this.calib;
    this.calib = null;
    if (c.length) this.bias = add(this.bias, mul(c.reduce(add, { x: 0, y: 0, z: 0 }), 1 / c.length));
    this.fwdAcc = { x: 0, y: 0, z: 0 };
    this.learned = 0;
    this.latSign = 0;
  }

  stop() { this.sub?.remove(); this.sub = null; this.lastAt = null; this.hasPressure = false; this.takeMotion(); }
}
