import { AgreementKind, WristAgreement } from './wristAgreement';

/**
 * Wrist throw (watch, calibrated shifter classifier) vs the ratio gear from rpm + speed.
 *
 * Since the Watch Ultra cockpit spec (2026-12-14) the wrist is a candidate shift event only: the gear shown and
 * every shift cue come from the car (ratio gear), never from the wrist classifier. This class passes the ratio
 * gear straight through and records agreement, disagreement, uncertainty, misses and false positives for the
 * post-drive review (WristAgreement). The earlier version held the displayed gear when the wrist disagreed;
 * that coupling is gone on purpose. Blip phantoms are handled by gearSelect (a new gear needs 2 samples).
 */
export type WristVerdict = 'pass' | AgreementKind;

export class WristGearCheck {
  /** watch has a saved shifter calibration and is linked */
  calibrated = false;
  /** outcome of the last settled event (diagnostics) */
  last: WristVerdict = 'pass';
  agreement = new WristAgreement();

  get stats() { return this.agreement.stats; }

  /** gate: the classifier's gear ('1'..'6', 'R') or null when it said Unknown. */
  wristThrow(t: number, gate: string | null | undefined) {
    this.agreement.wristThrow(t, gate ?? null, this.calibrated);
    this.settle();
  }

  reset() { this.agreement = new WristAgreement(); this.last = 'pass'; }

  /** ratio gear in (null = stopped / neutral), the same gear out: the wrist never changes what is shown. */
  filter(ratio: number | null, t: number): number | null {
    if (this.calibrated) { this.agreement.gear(t, ratio); this.settle(); }
    return ratio;
  }

  private settle() {
    const r = this.agreement.records;
    if (r.length) this.last = r[r.length - 1].kind;
  }
}
