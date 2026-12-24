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
 * Debounced gear: a new gear must match on two samples in a row at least CONFIRM_MS apart (a heel-toe blip sweeps the rpm through
 * other gears' ratios for one sample, which used to log phantom shifts); holds the last gear through brief
 * mismatches; flags neutral / clutch-in after 150 ms.
 */
export class GearTracker {
  private last: number | null = null;
  private outSince: number | null = null;
  private pending: number | null = null;
  private pendingAt = 0;
  feed(rpm: number, speedKmh: number, tireCircM: number, t: number): GearState {
    const g = matchGear(rpm, speedKmh, tireCircM);
    if (g != null && (g === this.last || (g === this.pending && t - this.pendingAt >= CONFIRM_MS))) { this.last = g; this.pending = null; this.outSince = null; return { gear: g, neutral: false }; }
    if (g !== this.pending) { this.pending = g; this.pendingAt = t; } // first sighting of a different gear: confirm it on a later sample
    if (speedKmh < 8) { this.outSince = null; this.last = null; return { gear: null, neutral: false } } // < 5 mph: stopped / creeping
    this.outSince ??= t;
    if (t - this.outSince > 150) return { gear: null, neutral: true };
    return { gear: this.last, neutral: false };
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
