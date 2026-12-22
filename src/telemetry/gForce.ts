/** Car-frame G fallback. Only actual, fresh speed readings establish acceleration. */
export const MAX_CAR_G = 2;
export const MAX_SPEED_GAP_MS = 2000;
export function plausibleCarG(g: number): boolean {
  return Number.isFinite(g) && Math.abs(g) <= MAX_CAR_G;
}

export class SpeedAcceleration {
  private previous: { t: number; speed: number } | null = null;
  private g = 0;
  reset() { this.previous = null; this.g = 0; }

  read(speed: number, readAt: number | null, now: number): number {
    if (readAt == null || now - readAt > MAX_SPEED_GAP_MS || !Number.isFinite(speed)) {
      this.reset(); return 0;
    }
    if (this.previous?.t === readAt) return this.g; // repeated cached PID
    const previous = this.previous;
    this.previous = { t: readAt, speed };
    if (!previous || readAt <= previous.t || readAt - previous.t > MAX_SPEED_GAP_MS) {
      this.g = 0; return this.g;
    }
    const a = (speed - previous.speed) / 3.6 / ((readAt - previous.t) / 1000) / 9.81;
    if (!plausibleCarG(a)) { this.g = 0; return this.g; }
    this.g += (a - this.g) * 0.3;
    return this.g;
  }
}

/** A phone being handled or a bad gyro must not poison the vehicle grip reading.
 * Preserve valid longitudinal acceleration if the lateral fallback is implausible. */
export function safeFallbackG(lat: number, lon: number): { gLat: number; gLon: number } {
  const gLon = plausibleCarG(lon) ? lon : 0;
  const gLat = plausibleCarG(lat) && Math.hypot(lat, gLon) <= MAX_CAR_G ? lat : 0;
  return { gLat, gLon };
}
