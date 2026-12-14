/**
 * Shifter calibration profile, schema 2 (watch Calibrate Shifter, two passes). Written by the watch
 * (wear/.../ShifterCalibration.kt), stored on the watch, and sent to the phone inside /zlink/gate_profile as
 * `profile`. Readers only need this file; fixtures/shifter-profile-v2.json is the contract sample both the Jest
 * and the watch JUnit suites parse.
 *
 * Quaternions are [w, x, y, z] from the watch rotation vector, averaged over a ~1.5 s still hold with the hand
 * on the knob. Neutral is a reference pose (the start of every gear capture), not a gear the classifier names.
 */
export type Quat = [number, number, number, number];

export type ShifterPass = {
  q: Quat;
  /** largest angle of any hold sample from the hold average (hand movement during the hold) */
  spreadDeg: number;
  /** wrist rotation rate during the hold, rad/s RMS */
  gyroRms: number;
  /** Neutral → gear movement time, null if no movement was seen (Neutral itself) */
  throwMs: number | null;
  peakGyro: number;
  /** angle between the Neutral reference and this hold */
  travelDeg: number;
  at: number;
  /** throw direction: Neutral → hold rotation as axis × angle in degrees (Neutral's frame); null for Neutral */
  dir?: [number, number, number] | null;
};

export type ShifterGear = {
  mean: Quat;
  passes: ShifterPass[];
  /** angle between pass 1 and pass 2 */
  repeatDeg: number;
  /** per-gear noise used by the classifier (half the repeat angle, at least 1.5°) */
  sigmaDeg: number;
  status: 'ok' | 'notRepeatable' | 'onePass';
};

export type ShifterProfile = {
  schema: 2;
  /** goes up by one on every save (full calibration or a single redone gear) */
  version: number;
  car: string;
  wrist: 'right' | 'left';
  watch: string;
  createdAt: number;
  updatedAt: number;
  neutral: ShifterGear;
  /** '1'..'6' required, 'R' optional */
  gears: Record<string, ShifterGear>;
  /** hand on the wheel (optional, for shifter vs wheel time) */
  wheel: Quat | null;
  /** gear pairs that can't be told apart: the classifier answers Unknown between them */
  ambiguous: [string, string][];
  /** 0–100: how well the gears separate (worst neighbouring pair vs noise) */
  confidence: number;
};

export const SHIFTER_GEARS = ['1', '2', '3', '4', '5', '6'] as const;

const isQuat = (q: unknown): q is Quat => Array.isArray(q) && q.length === 4 && q.every((x) => typeof x === 'number' && Number.isFinite(x));

function gearOk(g: any): g is ShifterGear {
  return g && isQuat(g.mean) && Array.isArray(g.passes) && g.passes.every((p: any) => p && isQuat(p.q) && typeof p.spreadDeg === 'number')
    && typeof g.repeatDeg === 'number' && typeof g.sigmaDeg === 'number' && ['ok', 'notRepeatable', 'onePass'].includes(g.status);
}

/** Validates a schema-2 profile; null when it is missing, an older schema, or incomplete (1st–6th required). */
export function parseShifterProfile(x: unknown): ShifterProfile | null {
  const p = x as any;
  if (!p || p.schema !== 2 || typeof p.version !== 'number' || p.version < 1) return null;
  if (!gearOk(p.neutral) || !p.gears || typeof p.gears !== 'object') return null;
  if (!SHIFTER_GEARS.every((g) => gearOk(p.gears[g]))) return null;
  if (p.gears.R != null && !gearOk(p.gears.R)) return null;
  if (p.wheel != null && !isQuat(p.wheel)) return null;
  if (!Array.isArray(p.ambiguous) || !p.ambiguous.every((a: any) => Array.isArray(a) && a.length === 2)) return null;
  return p as ShifterProfile;
}
