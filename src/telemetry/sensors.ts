import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';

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
  start(cb: (fix: { lat: number; lon: number; alt: number | null; speed: number | null; heading: number | null; t: number }) => void): Promise<void>;
  stop(): void;
}

export class PhoneGps implements GpsSource {
  private sub: Location.LocationSubscription | null = null;
  async start(cb: Parameters<GpsSource['start']>[0]) {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return;
    this.sub = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 200, distanceInterval: 0 },
      (p) => cb({
        lat: p.coords.latitude, lon: p.coords.longitude, alt: p.coords.altitude ?? null,
        speed: p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed * 3.6 : null,
        heading: p.coords.heading != null && p.coords.heading >= 0 ? p.coords.heading : null, t: p.timestamp,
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
 * Until forward is learned, G falls back to OBD speed change + gyro yaw.
 */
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

  async start() {
    if (!(await DeviceMotion.isAvailableAsync())) return;
    DeviceMotion.setUpdateInterval(10);
    this.sub = DeviceMotion.addListener((m) => {
      const ag = m.accelerationIncludingGravity;
      const lin = m.acceleration;
      if (ag) this.grav = add(this.grav, mul(sub(lin ? sub(ag, lin) : ag, this.grav), 0.02));
      const down = unit(this.grav);
      if (lin) {
        let a = sub(lin, this.bias);
        a = sub(a, mul(down, dot(a, down)));
        if (this.calib) this.calib.push(a);
        this.ah = add(this.ah, mul(sub(a, this.ah), 0.15));
      }
      const r = m.rotationRate;
      if (r) {
        const w = { x: r.beta, y: r.gamma, z: r.alpha };
        this.yawRate += ((dot(w, down) * Math.PI) / 180 - this.yawRate) * 0.2;
      }
      if (this.learned > 0.5) {
        const f = unit(sub(this.fwdAcc, mul(down, dot(this.fwdAcc, down))));
        const right = cross(down, f);
        this.gLon = dot(this.ah, f) / 9.81;
        this.gLat = (dot(this.ah, right) / 9.81) * (this.latSign < 0 ? -1 : 1);
      }
    });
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

  stop() { this.sub?.remove(); this.sub = null; }
}
