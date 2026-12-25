/**
 * One reading, several sensors: which one is shown, which one steps in when it goes quiet, and when they disagree.
 *  - Road speed: the car's. It is replaced by GPS only while the car has stopped sending it.
 *  - Air pressure (for boost): the phone's barometer, lined up with the car's own reading while parked. The car's reading
 *    sinks by up to 5 kPa on the move on level ground (Dec 24 drives), which made boost read up to 0.7 psi high.
 * The readings that aren't shown are still recorded, so any disagreement can be looked at afterwards.
 */

/** The RZ34 sends its speed in 2 km/h steps, rounded down, so the real speed is on average this much higher (GPS, Dec 20-24). */
export const SPEED_STEP_FIX_KMH = 0.955;
/** Different speeds that must be seen, all even, before a car counts as sending 2 km/h steps. */
export const STEP_MIN_DISTINCT = 10;

/** Finds out whether this car sends whole 2 km/h steps. null = not known yet. */
export class SpeedSteps {
  private seen = new Set<number>();
  private odd = false;
  feed(kmh: number): boolean | null {
    if (kmh > 0) { if (kmh % 2 === 0) this.seen.add(kmh); else this.odd = true; }
    return this.odd ? false : this.seen.size >= STEP_MIN_DISTINCT ? true : null;
  }
}
/** Standing still stays 0. */
export const fixSteps = (kmh: number) => (kmh > 0 ? kmh + SPEED_STEP_FIX_KMH : kmh);

export const CHECK = {
  carQuietMs: 3000, gpsFreshMs: 2000, gpsGoodM: 25,
  /** speeds are compared only in steady driving: GPS trails the car by about a second */
  steadyG: 0.08, steadyMs: 3000, speedKmh: 6, speedPct: 0.08, holdMs: 10_000,
  baroFreshMs: 5000, carBaroFreshMs: 15_000, baroKpa: 3,
} as const;
/** A position this far off (metres) is not put on the map; its accuracy is still recorded. */
export const GPS_MAX_ERROR_M = 50;

export type SourceIn = {
  t: number;
  car: number | null; carAge: number | null;
  gps: number | null; gpsAge: number | null; gpsAccM: number | null;
  gLon: number;
  /** the car sends 2 km/h steps */
  stepped: boolean;
  carBaro: number | null; carBaroAge: number | null;
  phoneHpa: number | null; phoneAge: number | null;
};
export type SourceOut = {
  speed: number; speedFrom: 'car' | 'gps' | 'none';
  /** air pressure to take off the manifold pressure, kPa */
  baro: number; baroFrom: 'phone' | 'car' | 'standard';
  /** what just changed, for the drive's log */
  notes: string[];
  mismatch: { speed: boolean; baro: boolean };
};
/** Outside air pressure of a sample for the weather correction: the one used for boost, else the car's. */
export const airPressure = (v: Record<string, number | null | undefined>) => v.baroRef ?? v.baro ?? null;

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const mph = (k: number) => Math.round(k * 0.621371);
const young = (age: number | null, max: number) => age != null && age <= max;

export class SourceCheck {
  private steadySince: number | null = null;
  private offSince: number | null = null;
  private speedOff = false;
  private baroOff = false;
  private from: SourceOut['speedFrom'] = 'none';
  private offsets: number[] = [];
  private lastOffsetAt = -Infinity;

  feed(i: SourceIn): SourceOut {
    const notes: string[] = [];
    const carOk = i.car != null && young(i.carAge, CHECK.carQuietMs);
    const gpsOk = i.gps != null && young(i.gpsAge, CHECK.gpsFreshMs) && i.gpsAccM != null && i.gpsAccM <= CHECK.gpsGoodM;
    const carKmh = i.car == null ? 0 : i.stepped ? fixSteps(i.car) : i.car;
    const speedFrom = carOk ? 'car' : gpsOk ? 'gps' : 'none';
    if (speedFrom === 'gps' && this.from === 'car') notes.push(`The car stopped sending its speed: showing GPS speed (${mph(i.gps!)} mph)`);
    if (speedFrom === 'car' && this.from === 'gps') notes.push('The car is sending its speed again');
    if (speedFrom !== 'none') this.from = speedFrom;

    // two speeds, one car: do they agree?
    if (Math.abs(i.gLon) < CHECK.steadyG && carOk && gpsOk) this.steadySince ??= i.t; else this.steadySince = null;
    if (this.steadySince != null && i.t - this.steadySince >= CHECK.steadyMs) {
      const off = Math.abs(carKmh - i.gps!) > Math.max(CHECK.speedKmh, carKmh * CHECK.speedPct);
      if (off !== this.speedOff) {
        this.offSince ??= i.t;
        if (i.t - this.offSince >= CHECK.holdMs) {
          this.speedOff = off; this.offSince = null;
          notes.push(off ? `Speeds disagree: car ${mph(carKmh)} mph, GPS ${mph(i.gps!)} mph (showing the car's)` : 'Car and GPS speed agree again');
        }
      } else this.offSince = null;
    } else this.offSince = null;

    // air pressure
    const phone = i.phoneHpa != null && young(i.phoneAge, CHECK.baroFreshMs) ? i.phoneHpa / 10 : null;
    const carBaro = i.carBaro != null ? i.carBaro : null;
    if (phone != null && carBaro != null && young(i.carBaroAge, CHECK.carBaroFreshMs) && carOk && i.car === 0 && i.t - this.lastOffsetAt >= 1000) {
      this.lastOffsetAt = i.t;
      const d = carBaro - phone;
      const off = Math.abs(d) > CHECK.baroKpa;
      if (off !== this.baroOff) { this.baroOff = off; notes.push(off ? `Air pressure disagrees while parked: car ${carBaro} kPa, phone ${phone.toFixed(1)} kPa (using the car's)` : 'Car and phone air pressure agree again'); }
      if (!off) { this.offsets.push(d); if (this.offsets.length > 60) this.offsets.shift(); }
    }
    const lined = phone != null && !this.baroOff && this.offsets.length > 0;
    return {
      speed: speedFrom === 'gps' ? i.gps! : carKmh, speedFrom,
      baro: lined ? phone! + median(this.offsets) : carBaro ?? phone ?? 101.3,
      baroFrom: lined ? 'phone' : carBaro != null ? 'car' : phone != null ? 'phone' : 'standard',
      notes, mismatch: { speed: this.speedOff, baro: this.baroOff },
    };
  }
}
