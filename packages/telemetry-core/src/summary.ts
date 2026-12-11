/** Trip-level numbers shown on the phone and in ZLink Studio (one implementation for both). */
import type { Sample } from './types';

/** Push Score 0–100: mean push blended with the 90th percentile, so one hard pull counts but a whole spirited drive counts more. */
export function pushScore(s: Pick<Sample, 'intensity'>[]): number {
  if (!s.length) return 0;
  const v = s.map((x) => x.intensity || 0);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const p90 = [...v].sort((a, b) => a - b)[Math.floor(v.length * 0.9)] ?? 0;
  return Math.round(Math.min(1, 0.45 * mean + 0.75 * p90) * 100);
}
