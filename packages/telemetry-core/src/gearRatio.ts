/**
 * FS6R31A 6-speed manual (2025 Nissan Z, RZ34) gear maths.
 *   ratio = (rpm × tireCircM × 60) / (speedKmh × 1000 × finalDrive)
 * matched to the nearest gear within ±8 %. Above 5 mph, a ratio that fits no gear for more than
 * 150 ms means neutral / clutch in. Also: predictive redline lead from dRPM/dt so a shift cue
 * lands on time despite Bluetooth OBD-II lag.
 */
export const FS6R31A = { ratios: [3.794, 2.324, 1.624, 1.271, 1.0, 0.794], reverse: 3.446, final: 3.538 } as const;
/** 9-speed automatic (approximate, from the simulator; the RZ34 AT is not ZLink's focus). */
export const AT9 = { ratios: [5.425, 3.263, 2.249, 1.649, 1.221, 1.0, 0.862, 0.713, 0.597], final: 3.133 } as const;
export const REDLINE = 6800; // published max engine speed
export const DEFAULT_TIRE_CIRC_M = 2.12; // 275/35R19 rear, ~2.12 m (285/35R19 ~2.14 m)

export function overallRatio(rpm: number, speedKmh: number, tireCircM: number, final: number = FS6R31A.final) {
  return (rpm * tireCircM * 60) / (speedKmh * 1000 * final);
}

/**
 * Below this the engine is at or near idle. With the clutch in, an idling engine "matches" some gear by
 * coincidence at every speed under ~45 km/h (800 rpm = 6th at 38 km/h, 5th at 30, 4th at 24…), which made
 * phantom gears and phantom shifts while coasting to a stop. Real driving in gear below 1,000 rpm is lugging.
 */
export const IDLE_CEILING_RPM = 1000;

/** Nearest gear (1–6) within ±8 %, or null. */
export function matchGear(rpm: number, speedKmh: number, tireCircM: number, ratios: readonly number[] = FS6R31A.ratios, final: number = FS6R31A.final, tol = 0.08): number | null {
  if (speedKmh < 4 || rpm < IDLE_CEILING_RPM) return null;
  const r = overallRatio(rpm, speedKmh, tireCircM, final);
  let best: number | null = null, err = tol;
  ratios.forEach((g, i) => { const e = Math.abs(r / g - 1); if (e < err) { err = e; best = i + 1; } });
  return best;
}

export type GearState = { gear: number | null; neutral: boolean };

/** Streaming reads rpm every ~41 ms, so "the next sample" alone would let a blip through again. At 50 ms and slower: unchanged. */
const CONFIRM_MS = 45;
/**
 * Clutch down but one gear's ratio fits this long without a break: the engine is turning with the wheels, so the pedal is
 * only being rested on, or the switch is stuck. The longest real fit with the clutch down was 2.8 s (Dec 26 drives).
 */
const RESTING_MS = 4000;
/**
 * Debounced gear: a new gear must match on two samples in a row at least CONFIRM_MS apart (a heel-toe blip sweeps the rpm through
 * other gears' ratios for one sample, which used to log phantom shifts); holds the last gear through brief
 * mismatches; flags neutral / clutch-in after 150 ms.
 * clutchIn (the car's own switch): the rpm is not tied to the wheels, so no gear is read from it until the pedal is up
 * (Dec 26 evening drive, 27:12: rev-matching to a stop showed 5, 6, 5, 3, 2, 3 in 4 s and fired three downshift cues).
 */
export class GearTracker {
  private last: number | null = null;
  private outSince: number | null = null;
  private pending: number | null = null;
  private pendingAt = 0;
  private fits: { gear: number; since: number } | null = null; // the gear that has matched all along with the clutch down
  /** nowKmh: the speed carried forward to this rpm reading (GearSpeed); left out, the reading itself */
  feed(rpm: number, speedKmh: number, tireCircM: number, t: number, nowKmh = speedKmh, clutchIn = false): GearState {
    const g = speedKmh > 0 ? matchGear(rpm, nowKmh, tireCircM) : null;
    if (!clutchIn || g == null) this.fits = null; else if (g !== this.fits?.gear) this.fits = { gear: g, since: t };
    const tied = !clutchIn || (this.fits != null && t - this.fits.since >= RESTING_MS);
    if (tied && g != null && (g === this.last || (g === this.pending && t - this.pendingAt >= CONFIRM_MS))) { this.last = g; this.pending = null; this.outSince = null; return { gear: g, neutral: false }; }
    if (g !== this.pending) { this.pending = g; this.pendingAt = t; } // first sighting of a different gear: confirm it on a later sample
    if (speedKmh < 8) { this.outSince = null; this.last = null; return { gear: null, neutral: false } } // < 5 mph: stopped / creeping
    this.outSince ??= t;
    if (t - this.outSince > 150) return { gear: null, neutral: true };
    return { gear: this.last, neutral: false };
  }
}

/**
 * The road speed right now, for matching a gear. The car's speed reading trails the rpm: on Jay's 13 drives (Dec 13-25)
 * it fitted the gear best 0.15 to 0.25 s later, it then waits for the next reading, and it is rounded down in 2 km/h steps.
 * Accelerating, the rpm looked too high for the speed, so the gear went blank for 10 to 50 % of the time on the gas in 12
 * of the 13, and with it the shift cue. This carries the reading forward by how fast it is climbing or falling.
 * Only for telling gears apart: the speed shown and recorded stays the car's reading.
 */
export const GEAR_SPEED = {
  lagMs: 175, windowMs: 700, maxAgeMs: 300,
  /** km/h per second a road car can gain and lose */
  maxGain: 25, maxLoss: 40,
  /** the 2 km/h rounding put back, and the rolling circumference that goes with it (domain/driver/shifts.ts) */
  stepKmh: 0.955, circK: 2.0907 / 2.07,
} as const;
export class GearSpeed {
  private seen: { t: number; kmh: number }[] = [];
  /** readAt = when this reading arrived (the same reading repeats between polls) */
  feed(kmh: number, readAt: number, t: number, stepped: boolean): number {
    const G = GEAR_SPEED, last = this.seen[this.seen.length - 1];
    if (last && (readAt < last.t || readAt - last.t > 1000)) this.seen = [];
    if (!last || readAt !== last.t) this.seen.push({ t: readAt, kmh });
    while (this.seen.length > 2 && readAt - this.seen[0].t > G.windowMs) this.seen.shift();
    if (kmh <= 0) return kmh;
    const n = this.seen.length, mt = this.seen.reduce((a, p) => a + (p.t - readAt), 0) / n, mv = this.seen.reduce((a, p) => a + p.kmh, 0) / n;
    let num = 0, den = 0;
    for (const p of this.seen) { const d = p.t - readAt - mt; num += d * (p.kmh - mv); den += d * d; }
    const perSec = den > 0 ? Math.max(-G.maxLoss, Math.min(G.maxGain, (num / den) * 1000)) : 0;
    const now = kmh + (perSec * (G.lagMs + Math.min(G.maxAgeMs, Math.max(0, t - readAt)))) / 1000;
    return stepped ? (now + G.stepKmh) / G.circK : now;
  }
}

/** rpm the engine will be at `leadMs` from now, given the current rate of rise (rpm/s). */
export function predictRpm(rpm: number, rpmPerSec: number, leadMs: number) {
  return rpm + Math.max(0, rpmPerSec) * (leadMs / 1000);
}

/** Lead used for shift cues: 280 ms in 1st/2nd (fast-revving gears), 120 ms above. */
export function shiftLeadMs(gear: number | null) {
  return gear === 1 || gear === 2 ? 280 : 120;
}

/** Engine rpm in a gear at a road speed (for standalone gear estimates and rev-match targets). */
export function rpmAt(gear: number, speedKmh: number, tireCircM: number) {
  return (speedKmh * 1000 * FS6R31A.final * FS6R31A.ratios[gear - 1]) / (tireCircM * 60);
}

/** Plain ratio match (no debounce), ±8 %: what the app used for the automatic and quick lookups. */
export function ratioGear(rpm: number, speedKmh: number, set: { transmission: 'MT' | 'AT'; tireCircM: number }): number | null {
  if (speedKmh < 4 || rpm < 600) return null;
  const wheelRpm = (speedKmh / 3.6 / set.tireCircM) * 60;
  const overall = rpm / wheelRpm;
  const { ratios, final } = set.transmission === 'MT' ? FS6R31A : AT9;
  let best: number | null = null, err = 0.08;
  ratios.forEach((r, i) => { const e = Math.abs(overall / (r * final) - 1); if (e < err) { err = e; best = i + 1; } });
  return best;
}

/**
 * Effective rolling circumference learned from steady cruising in 4th-6th. The car's speed reading and the tire's
 * loaded radius both differ from the size on the sidewall: on the Dec 20 drives 5th and 6th both said 2.07 m while
 * the setting (from 275/35R19) was 2.143 m, so every rpm target from speed (shift light, rev-match, downshift blip)
 * came out ~3.5 % low. circ = speed × 1000 × gearRatio × final / (60 × rpm).
 */
export const TIRE_LEARN_MIN_SAMPLES = 300;
export const TIRE_CIRC_RANGE: readonly [number, number] = [1.9, 2.35];
export type TireLearnSample = { rpm: number; speed: number; gear: number | null; throttle?: number | null };
export function learnTireCirc(samples: readonly TireLearnSample[], ratios: readonly number[] = FS6R31A.ratios, final: number = FS6R31A.final): { circM: number; samples: number } | null {
  const est: number[] = [];
  for (const s of samples) {
    if (s.gear == null || s.gear < 4 || s.gear > ratios.length) continue;
    if (s.speed < 50 || s.rpm < 1300 || (s.throttle != null && s.throttle > 60)) continue; // steady, not a hard pull
    est.push((s.speed * 1000 * ratios[s.gear - 1] * final) / (60 * s.rpm));
  }
  if (est.length < TIRE_LEARN_MIN_SAMPLES) return null;
  est.sort((a, b) => a - b);
  const circM = Math.round(est[Math.floor(est.length / 2)] * 1000) / 1000;
  return circM >= TIRE_CIRC_RANGE[0] && circM <= TIRE_CIRC_RANGE[1] ? { circM, samples: est.length } : null;
}

/** Apply a learned circumference only when it differs by more than 1 % (and blend in: one odd drive can't swing it). */
export function nextTireCirc(current: number, learned: number): number | null {
  if (Math.abs(learned / current - 1) <= 0.01) return null;
  return Math.round((current + (learned - current) * 0.7) * 1000) / 1000;
}
