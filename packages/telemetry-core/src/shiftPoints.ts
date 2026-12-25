/**
 * Coach's upshift points (rpm), one per driving mode and gear.
 *
 * Jay's rule, 2026-12-24: these numbers never change without Jay's explicit permission. That covers this table, and any
 * setting, learned value or default that would override it. test/shift-points.test.ts pins every number.
 *
 * Where they come from:
 *   Daily, light gas  measured: the median of Jay's own upshifts below half gas, 140 on 12 drives, Dec 13-24 (5→6: only 4)
 *   Daily, full gas   where the dash's upshift indicator turns green on Auto, ~4,500 (one 2025 6MT owner's report)
 *   Backroad          where it turns yellow, ~5,500 (same report); Jay's car reads flat torque from 2,500 to 5,500
 *   Circuit           where it turns red, ~6,500 (same report); published peak power is at 6,400
 *   Drag              published: 6,800 maximum, 400 hp at 6,400, gear ratios. Every gear pulls hardest held to the top unless
 *                     power falls over 11 % past 6,400. Kept 100 rpm short of it, 300 in 1st where revs climb fastest.
 */
export type ShiftMode = 'daily' | 'backroad' | 'circuit' | 'drag';

/** index 0 = 1→2 … 4 = 5→6 */
export const SHIFT_POINTS = {
  dailyLight: [3200, 2900, 2950, 3100, 3500],
  dailyFull: [4500, 4500, 4500, 4500, 4500],
  backroad: [5500, 5500, 5500, 5500, 5500],
  circuit: [6500, 6500, 6500, 6500, 6500],
  drag: [6500, 6700, 6700, 6700, 6700],
} as const;
export const DAILY_LIGHT_GAS = 40, DAILY_FULL_GAS = 90; // % throttle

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
