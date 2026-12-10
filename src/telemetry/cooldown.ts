/**
 * Automatic turbo cool-down countdown (phone and watch share this).
 * Starts by itself when the car comes to a stop with the engine idling after sustained boost or with
 * hot oil (above 225 °F), counts down while you idle, cancels when you drive off, and ends at shut-off.
 * Idling briefly after hard driving lets turbo bearings cool with oil still flowing. The trigger
 * thresholds and lengths are ZLink's (an advisory), not figures from Nissan.
 */
export const COOLDOWN_OIL_C = ((225 - 32) * 5) / 9; // 107.2 °C
export const SUSTAINED_BOOST_KPA = 35; // ~5 psi
export const SUSTAINED_BOOST_SEC = 8; // seconds above it in the last 2 minutes

export type CooldownFrame = { t: number; kph: number; rpm: number; boostKpa: number; oilC: number | null };
export type CooldownState = { active: boolean; leftSec: number; totalSec: number; reason: 'boost' | 'oil' | null; started: boolean; endedEarly: boolean };

export class CooldownTracker {
  private hist: { t: number; b: number; oil: number | null }[] = [];
  private armed = false; // drove since the last countdown
  private stopSince: number | null = null;
  private until: number | null = null;
  private total = 0;
  private reason: CooldownState['reason'] = null;

  feed(f: CooldownFrame): CooldownState {
    this.hist.push({ t: f.t, b: f.boostKpa, oil: f.oilC });
    while (this.hist.length && f.t - this.hist[0].t > 120000) this.hist.shift();
    let started = false, endedEarly = false;
    if (f.kph > 20) { this.armed = true; this.stopSince = null; this.until = null; }
    const idling = f.kph < 1 && f.rpm > 300;
    if (this.until != null) {
      if (f.rpm <= 300) { endedEarly = f.t < this.until; this.until = null; } // shut off
      else if (f.kph >= 3) this.until = null; // drove off
    }
    if (idling) {
      this.stopSince ??= f.t;
      if (this.armed && this.until == null && f.t - this.stopSince > 2000) {
        let boostSec = 0;
        for (let i = 1; i < this.hist.length; i++) {
          const dt = (this.hist[i].t - this.hist[i - 1].t) / 1000;
          if (dt > 0 && dt < 2 && this.hist[i].b > SUSTAINED_BOOST_KPA) boostSec += dt;
        }
        const oilHot = (f.oilC ?? 0) > COOLDOWN_OIL_C || this.hist.some((h) => (h.oil ?? 0) > COOLDOWN_OIL_C);
        if (oilHot || boostSec >= SUSTAINED_BOOST_SEC) {
          this.total = Math.round(Math.min(120, Math.max(45, boostSec * 3, oilHot ? 90 : 0)));
          this.until = f.t + this.total * 1000;
          this.reason = oilHot ? 'oil' : 'boost';
          this.armed = false; started = true;
        }
      }
    } else if (f.kph >= 1) this.stopSince = null;
    if (this.until != null && f.t >= this.until) this.until = null;
    const leftSec = this.until != null ? Math.ceil((this.until - f.t) / 1000) : 0;
    return { active: this.until != null, leftSec, totalSec: this.total, reason: this.reason, started, endedEarly };
  }
}
