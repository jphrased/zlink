/** Operating regimes: a reading is only ever averaged with readings taken while the engine was doing the same job. */
export type Regime = 'COLD_START' | 'IDLE' | 'CRUISE' | 'WOT_BOOST';
export const REGIMES: Regime[] = ['COLD_START', 'IDLE', 'CRUISE', 'WOT_BOOST'];
export const REGIME_LABEL: Record<Regime, string> = { COLD_START: 'Cold start', IDLE: 'Idle', CRUISE: 'Cruise', WOT_BOOST: 'Boost / WOT' };

export const REGIME_RULES = {
  coldBelowF: 170,
  /** positive boost, above MAP sensor and barometer rounding (PID 33 reads whole kPa) */
  boostBar: 0.05,
  wotThrottlePct: 75,
  cruiseThrottlePct: 35,
  /** steady = speed stayed inside this band ... */
  steadyMph: 4,
  /** ... for this long */
  steadyMs: 4000,
  gapMs: 2000,
};

export type RegimeInput = { coolantF: number | null; speedMph: number; rpm: number; boostBar: number; throttlePct: number; steady: boolean };

/**
 * null = none of the four: engine off, no coolant reading, or a transition (accelerating off boost, coasting down,
 * changing speed). Those samples are kept in the trip but left out of the averages, because calling them CRUISE
 * would break "steady speed" and widen every cruise baseline.
 */
export function classifyRegime(x: RegimeInput): Regime | null {
  if (x.rpm < 400 || x.coolantF == null) return null;
  if (x.coolantF < REGIME_RULES.coldBelowF) return 'COLD_START';
  if (x.speedMph < 0.5) return 'IDLE';
  if (x.boostBar > REGIME_RULES.boostBar || x.throttlePct > REGIME_RULES.wotThrottlePct) return 'WOT_BOOST';
  if (x.steady && x.throttlePct < REGIME_RULES.cruiseThrottlePct) return 'CRUISE';
  return null;
}

/** Remembers the last few seconds of speed so "steady" means something. Feed samples in time order. */
export class RegimeClassifier {
  private win: { t: number; v: number }[] = [];
  feed(t: number, x: Omit<RegimeInput, 'steady'>): Regime | null {
    const last = this.win[this.win.length - 1];
    if (last && (t - last.t > REGIME_RULES.gapMs || t < last.t)) this.win = [];
    this.win.push({ t, v: x.speedMph });
    // keep one point at or beyond the window edge, so the window really covers steadyMs
    while (this.win.length > 2 && t - this.win[1].t >= REGIME_RULES.steadyMs) this.win.shift();
    let lo = Infinity, hi = -Infinity;
    for (const p of this.win) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
    const steady = t - this.win[0].t >= REGIME_RULES.steadyMs && hi - lo <= REGIME_RULES.steadyMph;
    return classifyRegime({ ...x, steady });
  }
}
