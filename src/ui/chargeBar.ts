/**
 * Pure rules for the Coach full-screen shift fill (src/screens/CoachFill.tsx), tested in test/downshift.test.ts.
 * Level 0..1 = how far up the screen the fill reaches.
 */
import type { CoachState } from '../../packages/telemetry-core/src/coach';

/** colour bands by level: emerald to `charge`, emerald→amber to `build`, amber→red-orange to 0.99, 1 = SHIFT */
export const FILL = { charge: 0.45, build: 0.8, ready: 0.99 } as const;

/**
 * Fill level. Below the shift light's approach (target − 1,500 rpm) the fill follows rpm from 1,000 up to the
 * charging band (45 %); through the approach it follows the shift light's own approach fill from 45 % to 99 %, so the
 * amber starts where the watch ring starts filling. SHIFT, over-rev and downshift fill the whole screen.
 */
export function coachLevel(state: CoachState, rpm: number, target: number | null, approachFill: number, approachRpm = 1500): number {
  if (state === 'shift' || state === 'overRev' || state === 'down') return 1;
  if (state === 'idle' || state === 'lost' || target == null || target <= 0) return 0;
  const start = Math.max(1000, target - approachRpm);
  if (rpm < start) return Math.max(0, Math.min(FILL.charge, ((rpm - 1000) / Math.max(1, start - 1000)) * FILL.charge));
  const lvl = FILL.charge + (FILL.ready - FILL.charge) * Math.max(0, Math.min(1, approachFill));
  return state === 'ready' ? Math.max(FILL.build, lvl) : lvl;
}

/** Bottom state label under the readout. */
export function stateLabel(state: CoachState): string {
  switch (state) {
    case 'ready': return 'GET READY';
    case 'shift': return 'SHIFT ▲';
    case 'overRev': return 'OVER-REV';
    case 'down': return '▼ DOWNSHIFT';
    case 'post': return 'SHIFTED';
    case 'cruise': return 'CHARGE ▲';
    default: return '';
  }
}
