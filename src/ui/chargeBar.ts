/**
 * Pure rules for the Coach full-screen shift fill (src/screens/CoachFill.tsx), tested in test/downshift.test.ts.
 * Level 0..1 = how far up the screen the fill reaches.
 */
import type { CoachState } from '../../packages/telemetry-core/src/coach';

/** colour bands by level: emerald to `charge`, emerald→amber to `build`, amber→red-orange to 0.99, 1 = SHIFT */
export const FILL = { charge: 0.45, build: 0.8, ready: 0.99 } as const;

/**
 * Display curve for the fill, by rpm still to go to the shift target (Jay's reference, 6,400 rpm example):
 * 3,400 to go ≈ 20 %, 750 to go ≈ two-thirds, 300 to go near the top. Piecewise linear between these anchors,
 * clamped, so the horizon rises and falls continuously. Presentation only: the cue thresholds stay in ShiftLight.
 */
export const CURVE: readonly (readonly [number, number])[] = [
  [5400, 0], [3400, 0.2], [750, 0.667], [300, 0.93], [0, FILL.ready],
];

export function displayLevel(remaining: number): number {
  if (!Number.isFinite(remaining)) return 0;
  if (remaining >= CURVE[0][0]) return 0;
  if (remaining <= 0) return FILL.ready;
  for (let i = 1; i < CURVE.length; i++) {
    const [r1, l1] = CURVE[i], [r0, l0] = CURVE[i - 1];
    if (remaining >= r1) return l0 + ((r0 - remaining) / (r0 - r1)) * (l1 - l0);
  }
  return FILL.ready;
}

/** Fill level for a Coach state. SHIFT, over-rev, downshift and engine-hot fill the whole screen; idle / stale rpm empty it. */
export function coachLevel(state: CoachState, rpm: number, target: number | null): number {
  if (state === 'shift' || state === 'overRev' || state === 'down' || state === 'hot') return 1;
  if (state === 'idle' || state === 'lost' || target == null || target <= 0) return 0;
  return displayLevel(target - rpm);
}

/** State names, used as headings on the preview board (not drawn on the Coach screen itself). */
export function stateLabel(state: CoachState): string {
  switch (state) {
    case 'ready': return 'GET READY';
    case 'shift': return 'SHIFT ▲';
    case 'overRev': return 'OVER-REV';
    case 'hot': return 'ENGINE HOT';
    case 'down': return '▼ DOWNSHIFT';
    case 'post': return 'SHIFTED';
    case 'cruise': return 'CHARGE ▲';
    default: return '';
  }
}

/**
 * One short interpolation for the fill (no filter stacked on top): rising glides over about one rpm sample so the
 * horizon moves continuously between OBD-II replies (60-120 fps is the screen's job, not the adapter's); falling is
 * quicker, and a big drop (the rpm falling after an upshift) lands almost at once. Cues never wait on this.
 */
export const FILL_MOTION = { riseMin: 60, riseMax: 120, fall: 50, drop: 30, dropAt: 0.15 } as const;
export function fillDuration(from: number, to: number, sampleMs: number | null): number {
  if (to >= from) return Math.round(Math.min(FILL_MOTION.riseMax, Math.max(FILL_MOTION.riseMin, (sampleMs ?? 100) * 0.8)));
  return from - to >= FILL_MOTION.dropAt ? FILL_MOTION.drop : FILL_MOTION.fall;
}
