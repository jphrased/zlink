/** Pure rules for the Coach charge-up bar (ShiftChargeBar.tsx), tested in test/downshift.test.ts. */
import type { CoachState } from '../../packages/telemetry-core/src/coach';

export const SEGMENTS = 20;
/** colour of segment i (of n) when lit: green, then amber for the last 40 %, red for the last 15 % */
export function segColor(i: number, n = SEGMENTS): string {
  const f = (i + 1) / n;
  return f > 0.85 ? '#FF2A3C' : f > 0.6 ? '#FFB000' : '#00E676';
}
/**
 * How full the bar is: the first 60 % (green) follows rpm from 1,000 up to where the shift light's approach starts
 * (target − 1,500); the last 40 % (amber, then red) is the shift light's own approach fill, so amber starts exactly
 * where the watch ring starts filling and the bar is full at Get Ready.
 */
export function chargeFill(rpm: number, target: number | null, approachFill: number, approachRpm = 1500): number {
  if (target == null || target <= 0) return 0;
  const start = Math.max(1000, target - approachRpm);
  if (rpm < start) return Math.max(0, Math.min(0.6, ((rpm - 1000) / Math.max(1, start - 1000)) * 0.6));
  return Math.min(1, 0.6 + 0.4 * Math.max(0, Math.min(1, approachFill)));
}
/** lit segments for a state (Get Ready and up = full bar) */
export function litFor(state: CoachState, fill: number, n = SEGMENTS): number {
  if (state === 'ready' || state === 'shift' || state === 'overRev' || state === 'post') return n;
  if (state === 'cruise') return Math.max(0, Math.min(n, Math.round(fill * n)));
  return 0;
}
