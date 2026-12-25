/**
 * Coach's upshift points (rpm), one per driving mode and gear.
 *
 * Jay's rule, 2026-12-24: these numbers never change without Jay's explicit permission. That covers this table, and any
 * setting, learned value or default that would override it. test/shift-points.test.ts pins every number.
 *
 * The table is Jay's own, approved 2026-12-24 with one change they agreed to: Drag is 6,500 in 1st, where revs climb fastest,
 * and 6,700 after it. Lower gears wind out a little further because their ratios are further apart.
 * Nissan's figures behind it: 400 hp at 6,400 rpm, 6,800 maximum, ratios 3.795 / 2.325 / 1.625 / 1.272 / 1.000 / 0.795.
 */
export type ShiftMode = 'daily' | 'backroad' | 'circuit' | 'drag';

/** index 0 = 1→2 … 4 = 5→6 */
export const SHIFT_POINTS = {
  dailyLight: [3100, 2800, 2850, 2900, 2950],
  dailyFull: [4600, 4500, 4400, 4300, 4300],
  backroad: [5850, 5800, 5650, 5600, 5500],
  circuit: [6600, 6550, 6500, 6450, 6400],
  drag: [6500, 6700, 6700, 6700, 6700],
} as const;
/** Which table a cue came from, saved with every cue. */
export const SHIFT_POINTS_ID = 'jay-2026-12-24';
export const DAILY_LIGHT_GAS = 25, DAILY_FULL_GAS = 75; // % gas pedal: light up to 25, full from 75, a straight blend between

/** Upshift rpm for this mode and gear; null in top gear (nothing to shift up to) or when the gear isn't known. */
export function shiftPointFor(mode: ShiftMode, gear: number | null, throttle: number): number | null {
  if (gear == null || gear < 1 || gear > 5) return null;
  if (mode !== 'daily') return SHIFT_POINTS[mode][gear - 1];
  const lo = SHIFT_POINTS.dailyLight[gear - 1], hi = SHIFT_POINTS.dailyFull[gear - 1];
  const k = Math.min(1, Math.max(0, (throttle - DAILY_LIGHT_GAS) / (DAILY_FULL_GAS - DAILY_LIGHT_GAS)));
  return Math.round(lo + k * (hi - lo));
}

/** For a marker on a gauge while Coach has no live target (stopped, clutch in, top gear, replay). */
export const markerRpm = (mode: ShiftMode, gear: number | null | undefined) => shiftPointFor(mode, Math.min(5, Math.max(1, gear ?? 1)), 0)!;
