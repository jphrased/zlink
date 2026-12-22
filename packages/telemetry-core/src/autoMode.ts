/**
 * AUTO (smart) driving mode, Jay's spec 2026-12-20. Two effective modes to start with:
 *   AUTO · DAILY     daily shift points (the Street target)
 *   AUTO · SPIRITED  spirited shift points (6,400 rpm, or your dash rpm)
 * It adapts the recommended shift point only: the watch keeps its familiar cue patterns for that target, and
 * every other feature (downshift advice, drag timers, trip filing) behaves as Daily.
 *
 * It switches on sustained evidence, never on one moment:
 *   - a PULL is the main evidence: pedal >= 70 % above 4,000 rpm, held for 0.8 s (counts once per pull)
 *   - hard BRAKING (<= -0.45 g) and real CORNERING (>= 0.45 g lateral), each held 0.4 s, only SUPPORT a pull
 *   DAILY → SPIRITED: two pulls, or one pull plus two supporting events, inside 90 s, with the oil warm (or no
 *   oil reading). SPIRITED → DAILY: 60 s without any evidence. 20 s minimum in a mode after a switch.
 * While a shift cue is armed (Get Ready given: ready / shift / over-rev) nothing switches: the change waits for the pull to end,
 * so the target never moves mid-pull. ShiftTargetHold freezes the target value itself for the same window.
 * The thresholds are ZLink's starting guesses, not Nissan figures; they're in AUTO_MODE so tests pin them.
 */
export type AutoEff = 'daily' | 'spirited';
export type AutoModeIn = {
  t: number; kph: number; rpm: number; throttle: number; gLat: number; gLon: number;
  oilC: number | null; oilWarmC: number;
  /** a shift cue is armed: the shift light has given Get Ready (ready / shift / over-rev) */
  armed: boolean;
};
export type AutoModeOut = { eff: AutoEff; since: number; changed: boolean; reason: string; pulls: number; support: number };

export const AUTO_MODE = {
  pullThrottle: 70, pullRpm: 4000, pullMs: 800, pullRearm: 40,
  brakeG: 0.45, latG: 0.45, supportMs: 400, supportRearmG: 0.2,
  windowMs: 90_000, calmMs: 60_000, minDwellMs: 20_000, minKph: 10,
} as const;

type Edge = { since: number | null; fired: boolean };
const edge = (): Edge => ({ since: null, fired: false });

export class AutoMode {
  private eff: AutoEff = 'daily';
  private since = 0;
  private started = false;
  private pulls: number[] = [];
  private support: number[] = [];
  private pull = edge();
  private brake = edge();
  private corner = edge();
  private lastEvidence = -Infinity;
  private lastSampleAt: number | null = null;
  private reason = 'starting in Daily';

  get current(): AutoEff { return this.eff; }

  feed(i: AutoModeIn): AutoModeOut {
    const A = AUTO_MODE;
    if (!this.started) { this.started = true; this.since = i.t; }
    // Time without telemetry cannot establish that a pull/brake/corner was sustained.
    if (this.lastSampleAt != null && (i.t <= this.lastSampleAt || i.t - this.lastSampleAt > 1000)) {
      this.pull.since = this.brake.since = this.corner.since = null;
    }
    this.lastSampleAt = i.t;
    const moving = i.kph >= A.minKph;
    // evidence edges: each one counts once, then needs to let go before it can count again
    if (this.held(this.pull, moving && i.throttle >= A.pullThrottle && i.rpm >= A.pullRpm, i.throttle < A.pullRearm, i.t, A.pullMs)) { this.pulls.push(i.t); this.lastEvidence = i.t; }
    if (this.held(this.brake, moving && i.gLon <= -A.brakeG, Math.abs(i.gLon) < A.supportRearmG, i.t, A.supportMs)) { this.support.push(i.t); this.lastEvidence = i.t; }
    if (this.held(this.corner, moving && Math.abs(i.gLat) >= A.latG, Math.abs(i.gLat) < A.supportRearmG, i.t, A.supportMs)) { this.support.push(i.t); this.lastEvidence = i.t; }
    this.pulls = this.pulls.filter((t) => i.t - t <= A.windowMs);
    this.support = this.support.filter((t) => i.t - t <= A.windowMs);

    let changed = false;
    const dwellOk = i.t - this.since >= A.minDwellMs; // also 20 s after the session starts
    if (!i.armed && dwellOk) {
      const p = this.pulls.length, s = this.support.length;
      const warm = i.oilC == null || i.oilC >= i.oilWarmC;
      if (this.eff === 'daily' && warm && (p >= 2 || (p >= 1 && s >= 2))) {
        this.switch('spirited', i.t, p >= 2 ? `${p} hard pulls in ${A.windowMs / 1000} s` : `a hard pull with ${s} hard braking/cornering moments`);
        changed = true;
      } else if (this.eff === 'spirited' && i.t - this.lastEvidence >= A.calmMs) {
        this.switch('daily', i.t, `${A.calmMs / 1000} s of calm driving`);
        changed = true;
      }
    }
    return { eff: this.eff, since: this.since, changed, reason: this.reason, pulls: this.pulls.length, support: this.support.length };
  }

  private switch(to: AutoEff, t: number, why: string) {
    this.eff = to; this.since = t; this.reason = why;
    if (to === 'daily') { this.pulls = []; this.support = []; }
  }

  /** true once when `on` has held for `ms`; re-arms when `off` */
  private held(e: Edge, on: boolean, off: boolean, t: number, ms: number): boolean {
    if (off) { e.since = null; e.fired = false; return false; }
    if (!on) { e.since = null; return false; }
    e.since ??= t;
    if (!e.fired && t - e.since >= ms) { e.fired = true; return true; }
    return false;
  }
}

/**
 * Keeps the shift target fixed from the moment a cue arms until the pull ends (Get Ready / Shift / Over-rev are over) or the gear
 * changes, so a load-based target (Street rises with pedal) or a mode switch can't move the cue mid-pull.
 */
export class ShiftTargetHold {
  private held: { target: number; gear: number | null } | null = null;
  feed(target: number | null, gear: number | null, armed: boolean): number | null {
    if (target == null) { this.held = null; return null; }
    if (!armed) { this.held = null; return target; }
    if (!this.held || this.held.gear !== gear) this.held = { target, gear };
    return this.held.target;
  }
  reset() { this.held = null; }
}

/** Label for the mode chip: "AUTO · DAILY" / "AUTO · SPIRITED". */
export const autoLabel = (eff: AutoEff) => `AUTO · ${eff === 'spirited' ? 'SPIRITED' : 'DAILY'}`;
