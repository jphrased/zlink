/**
 * Cross-check between the right-wrist shift throw (watch, calibrated gates N/1–6/R) and the ratio gear
 * from rpm + speed. The ratio match stays the authority: this never invents a gear the ratio didn't see.
 * It only decides how fast a ratio change is believed:
 *   - throw within THROW_WINDOW_MS that names the new gear → accept at once
 *   - throw that names a different gate → hold the old gear up to CONFLICT_HOLD_MS (clutch slip / blip)
 *   - calibrated watch linked but no throw → hold up to NO_THROW_HOLD_MS (a real shift almost always
 *     has a throw; a ratio jump without one is usually a rev blip with the clutch in)
 *   - no calibrated watch → pass through unchanged
 */
export const THROW_WINDOW_MS = 1500;
export const CONFLICT_HOLD_MS = 600;
export const NO_THROW_HOLD_MS = 300;

export type WristVerdict = 'pass' | 'agree' | 'conflict' | 'noThrow';

export class WristGearCheck {
  private throwT = -1e12;
  private throwGate: string | null = null;
  private shown: number | null = null;
  private cand: number | null = null;
  private candSince = 0;
  /** watch has a saved gate calibration and is linked */
  calibrated = false;
  /** outcome of the last gear change (diagnostics) */
  last: WristVerdict = 'pass';
  /** counters for the trip report */
  stats = { agree: 0, conflict: 0, noThrow: 0 };

  wristThrow(t: number, gate: string | null | undefined) { this.throwT = t; this.throwGate = gate ?? null; }
  reset() { this.shown = null; this.cand = null; this.throwT = -1e12; this.throwGate = null; }

  /** ratio gear in (null = stopped/neutral), gear to show out */
  filter(ratio: number | null, t: number): number | null {
    if (!this.calibrated || ratio == null || this.shown == null || ratio === this.shown) {
      this.cand = null; this.shown = ratio; this.last = 'pass'; return ratio;
    }
    if (ratio !== this.cand) { this.cand = ratio; this.candSince = t; }
    const recent = t - this.throwT <= THROW_WINDOW_MS;
    const held = t - this.candSince;
    let verdict: WristVerdict;
    let accept: boolean;
    if (recent && this.throwGate === String(ratio)) { verdict = 'agree'; accept = true; }
    else if (recent && this.throwGate != null) { verdict = 'conflict'; accept = held >= CONFLICT_HOLD_MS; }
    else { verdict = 'noThrow'; accept = held >= NO_THROW_HOLD_MS; }
    if (accept) { this.stats[verdict]++; this.last = verdict; this.shown = ratio; this.cand = null; }
    return this.shown;
  }
}
