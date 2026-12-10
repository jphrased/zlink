/**
 * Phone-only telemetry (no OBD-II): shift detection from the phone's own longitudinal G,
 * gear estimate from GPS speed, barometric elevation and road grade.
 */
import { FS6R31A, rpmAt } from './gearRatio';

export type DetectedShift = { t: number; ms: number; fromGear: number | null; toGear: number | null; source: 'phone' | 'phone+wrist' };

/**
 * Manual upshift signature at 100 Hz:  pulling (> +0.18 g for ≥ 150 ms) → clutch-in coast
 * (|g| < 0.06 for 150–700 ms) → re-engagement surge (> +0.10 g). The coast window is the
 * clutch-to-clutch shift time. A wrist "throw" from the watch within ±400 ms confirms it.
 */
export class StandaloneShiftDetector {
  private phase: 'idle' | 'pull' | 'coast' = 'idle';
  private pullSince = 0;
  private coastSince = 0;
  private lastShift = 0;
  private wristAt = 0;
  shifts: DetectedShift[] = [];
  gear: number | null = null;

  /** Watch saw a shift-hand throw (Pass 3 wrist kinematics). */
  wristThrow(t: number) { this.wristAt = t; }

  /** Feed every IMU sample (g, ms). Returns a shift when one completes. */
  feed(gLon: number, t: number, speedKmh: number, tireCircM: number): DetectedShift | null {
    if (speedKmh < 5) { this.phase = 'idle'; this.gear = speedKmh < 1 ? null : 1; return null; }
    switch (this.phase) {
      case 'idle':
        if (gLon > 0.18) { this.phase = 'pull'; this.pullSince = t; }
        break;
      case 'pull':
        if (gLon > 0.18) break;
        if (t - this.pullSince >= 150 && Math.abs(gLon) < 0.06) { this.phase = 'coast'; this.coastSince = t; }
        else if (gLon < 0.12) this.phase = 'idle';
        break;
      case 'coast': {
        const dur = t - this.coastSince;
        if (dur > 700 || gLon < -0.15) { this.phase = 'idle'; break; } // lifted or braking, not a shift
        if (gLon > 0.10 && dur >= 150) {
          this.phase = gLon > 0.18 ? 'pull' : 'idle';
          this.pullSince = t;
          if (t - this.lastShift < 1200) break;
          this.lastShift = t;
          const from = this.gear ?? estimateGear(speedKmh, tireCircM);
          const to = from != null ? Math.min(6, from + 1) : null;
          this.gear = to;
          const s: DetectedShift = { t, ms: dur, fromGear: from, toGear: to, source: Math.abs(t - this.wristAt) < 400 ? 'phone+wrist' : 'phone' };
          this.shifts.push(s);
          return s;
        }
        if (Math.abs(gLon) >= 0.06 && gLon <= 0.10) { /* tolerate noise */ }
        break;
      }
    }
    // keep the counted gear plausible for the road speed (catches missed shifts / downshifts)
    if (this.gear != null) {
      const rpm = rpmAt(this.gear, speedKmh, tireCircM);
      if (rpm > 7400 || rpm < 1000) this.gear = estimateGear(speedKmh, tireCircM);
    }
    return null;
  }
}

/** Without rpm: the gear that puts the engine nearest a typical 2,800 rpm cruise, kept within 1,100–7,000. */
export function estimateGear(speedKmh: number, tireCircM: number): number | null {
  if (speedKmh < 5) return null;
  let best: number | null = null, bestErr = Infinity;
  for (let g = 1; g <= FS6R31A.ratios.length; g++) {
    const rpm = rpmAt(g, speedKmh, tireCircM);
    if (rpm < 1100 || rpm > 7000) continue;
    const e = Math.abs(rpm - 2800);
    if (e < bestErr) { bestErr = e; best = g; }
  }
  return best;
}

/** Barometric altitude (relative to the first reading) and road grade over the last ~150 m. */
export class BaroGrade {
  private p0: number | null = null;
  private hist: { d: number; h: number }[] = [];
  private dist = 0;
  altM: number | null = null;
  gradePct: number | null = null;
  gainM = 0;
  private lastH: number | null = null;

  /** hPa from the barometer; distance step in metres since the previous call. */
  feed(hPa: number, stepM: number) {
    this.p0 ??= hPa;
    const h = 44330 * (1 - Math.pow(hPa / this.p0, 1 / 5.255));
    this.altM = this.altM == null ? h : this.altM + (h - this.altM) * 0.2; // smooth the sensor noise
    if (this.lastH != null && this.altM - this.lastH > 0.5) { this.gainM += this.altM - this.lastH; this.lastH = this.altM; }
    else if (this.lastH == null || this.altM < this.lastH) this.lastH = this.altM;
    this.dist += Math.max(0, stepM);
    this.hist.push({ d: this.dist, h: this.altM });
    while (this.hist.length > 2 && this.dist - this.hist[0].d > 150) this.hist.shift();
    const a = this.hist[0];
    this.gradePct = this.dist - a.d > 40 ? Math.round(((this.altM - a.h) / (this.dist - a.d)) * 1000) / 10 : null;
  }
}
