/**
 * Readings that can't be true, taken out of a recording when it is read. The stored samples are never changed.
 * Shared by the phone (db/trips getSamples) and Studio (analysis.ts), so both show the same numbers.
 */
import { fixSteps, SpeedSteps } from './crossCheck';
import { intensityOf, type Sample } from './types';

type V = Record<string, number | null | undefined>;

/** Slip comes from real wheel speeds (rear ws_rl/ws_rr), not from the car's speed against GPS, which trails by about a second. */
export const wheelSpeedSlip = (v: V) => v.ws_rl != null && v.ws_rr != null;
/** Knock retard counts only when the car answers a knock code. Without one it is a guess from ignition timing. */
export const knockMeasured = (v: V) => v.knock != null;

/** More than a road car on street tires can pull or brake (the Z manages about 1 g). */
export const MAX_REAL_G = 1.5;
/** The phone being handled (or its sensor settling) swings on both sides of the impossible reading, so those go too. */
export const HANDLED_MS = 1500;
const impossible = (lat: number, lon: number) => !(Math.hypot(lat, lon) <= MAX_REAL_G);

/**
 * A phone that slides, or is held, turns by itself: turn rate x speed then reads as cornering (Dec 31: "1.48 g" on a
 * straight road). Gravity shows it: in a mounted phone it hardly moves. Checked on Jay's recorded drives: half a second
 * never turned it 20 degrees, nor 3 degrees with a 0.6 g swing, unless the phone itself was moved. A quick left-right
 * swings the G but not gravity. Needs the recorded motion (v.mGx...); without it nothing is called loose.
 */
export const LOOSE = { windowMs: 500, tiltDeg: 20, swingG: 0.6, swingTiltDeg: 3 } as const;
export class LoosePhone {
  private seen: { t: number; g: number; x: number; y: number; z: number }[] = [];
  feed(t: number, kph: number, v: V): boolean {
    const { mGx: x, mGy: y, mGz: z } = v, g = ((kph / 3.6) * (v.mYaw ?? 0)) / 9.81, last = this.seen[this.seen.length - 1];
    if (x == null || y == null || z == null) { this.seen = []; return false; }
    if (last && (t < last.t || t - last.t > 2 * LOOSE.windowMs)) this.seen = [];
    this.seen.push({ t, g, x, y, z });
    while (t - this.seen[0].t > LOOSE.windowMs) this.seen.shift();
    const a = this.seen[0], n = Math.hypot(a.x, a.y, a.z) * Math.hypot(x, y, z);
    if (!n) return false;
    const tilt = (Math.acos(Math.max(-1, Math.min(1, (a.x * x + a.y * y + a.z * z) / n))) * 180) / Math.PI;
    if (tilt > LOOSE.tiltDeg) return true;
    const gs = this.seen.map((s) => s.g);
    return tilt > LOOSE.swingTiltDeg && Math.max(...gs) - Math.min(...gs) > LOOSE.swingG;
  }
}

/** Live: is the phone being handled, and which G is old enough that no impossible reading followed it (only that may become a peak). */
export class HandledPhone {
  private until = -Infinity;
  private waiting: { t: number; gLat: number; gLon: number }[] = [];
  /** raw = size of the sensor's own reading, before anything refused it; loose = LoosePhone says so */
  feed(t: number, gLat: number, gLon: number, raw = 0, loose = false): { handled: boolean; settled: { gLat: number; gLon: number }[] } {
    if (loose || impossible(gLat, gLon) || !(raw <= MAX_REAL_G)) { this.until = t + HANDLED_MS; this.waiting = []; }
    const handled = t < this.until;
    if (!handled) this.waiting.push({ t, gLat, gLon });
    let n = 0;
    while (n < this.waiting.length && t - this.waiting[n].t >= HANDLED_MS) n++;
    return { handled, settled: this.waiting.splice(0, n) };
  }
}

/**
 * Fuel level: the tank's sensor slides with the fuel, so single readings jump by up to 38 points in corners and under
 * braking. The middle value of the last minute stays put. Used live and when a recording is read.
 */
export class FuelLevel {
  private seen: { t: number; x: number }[] = [];
  feed(t: number, x: number): number {
    const last = this.seen[this.seen.length - 1];
    if (last && t < last.t) this.seen = [];
    if (!last || t < last.t || x !== last.x || t - last.t >= 5000) this.seen.push({ t, x });
    while (this.seen.length > 1 && t - this.seen[0].t > 60_000) this.seen.shift();
    const v = this.seen.map((y) => y.x).sort((a, b) => a - b);
    return v[v.length >> 1];
  }
}

/** A drive recorded before v.spd existed, on a car that sends its speed in 2 km/h steps (rounded down)? */
export function steppedSpeed(s: Sample[]): boolean {
  if (!s.some((x) => x.rpm > 0) || s.some((x) => x.v.spd != null)) return false;
  const k = new SpeedSteps();
  let r: boolean | null = null;
  for (const x of s) { r = k.feed(x.speed); if (r === false) return false; }
  return r === true;
}

/** The recording without impossible G or cornering from a loose phone, guessed knock and GPS "wheel slip", with a steady fuel level and v.spd (roadSpeed). The same array when nothing changes. */
export function cleanRecorded(s: Sample[]): Sample[] {
  const bad = s.filter((x) => impossible(x.gLat, x.gLon)).map((x) => x.t);
  const phone = new LoosePhone(), loose = s.filter((x) => phone.feed(x.t, x.speed, x.v)).map((x) => x.t);
  const tank = new FuelLevel(), stepped = steppedSpeed(s);
  let k = 0, l = 0, changed = false;
  const out = s.map((x) => {
    while (k < bad.length && bad[k] < x.t - HANDLED_MS) k++;
    const g = k < bad.length && bad[k] <= x.t + HANDLED_MS && (x.gLat !== 0 || x.gLon !== 0 || x.gTot !== 0);
    while (l < loose.length && loose[l] < x.t - HANDLED_MS) l++;
    const side = l < loose.length && loose[l] <= x.t + HANDLED_MS && (x.gLat !== 0 || x.v.turnG != null);
    const slip = x.v.slip != null && !wheelSpeedSlip(x.v), knock = x.v.knockRet != null && !knockMeasured(x.v);
    const fuel = x.v.fuel != null ? tank.feed(x.t, x.v.fuel) : null;
    if (!stepped && !g && !side && !slip && !knock && fuel === (x.v.fuel ?? null)) return x;
    changed = true;
    const y: Sample = { ...x, v: { ...x.v } };
    if (stepped) y.v.spd = fixSteps(x.speed);
    if (fuel != null) y.v.fuel = fuel;
    if (slip) delete y.v.slip;
    if (knock) delete y.v.knockRet;
    if (side) { y.gLat = 0; y.gTot = Math.abs(y.gLon); delete y.v.turnG; y.intensity = intensityOf(y); } // gLon comes from the car's speed
    if (g) { y.gLat = y.gLon = y.gTot = 0; y.intensity = intensityOf(y); }
    return y;
  });
  return changed ? out : s;
}
