/**
 * Coach's upshift points (rpm), one per driving mode and gear.
 *
 * Jay's rule, 2026-12-24: these numbers never change without Jay's explicit permission. That covers this table, and any
 * setting, learned value or default that would override it. test/shift-points.test.ts pins every number.
 *
 * The table is Jay's own, approved 2026-12-24 with one change they agreed to: Drag is 6,500 in 1st, where revs climb fastest,
 * and 6,700 after it. Lower gears wind out a little further because their ratios are further apart.
 * Spirited was added 2026-12-29: between Daily and Backroad, blended by the gas pedal like Daily, because Daily is too tame when
 * driving harder and Backroad ignores the pedal.
 * Nissan's figures behind it: 400 hp at 6,400 rpm, 6,800 maximum, ratios 3.795 / 2.325 / 1.625 / 1.272 / 1.000 / 0.795.
 */
export type ShiftMode = 'daily' | 'spirited' | 'backroad' | 'circuit' | 'drag';

/** index 0 = 1→2 … 4 = 5→6 */
export const SHIFT_POINTS = {
  dailyLight: [3100, 2800, 2850, 2900, 2950],
  dailyFull: [4600, 4500, 4400, 4300, 4300],
  spiritedLight: [3900, 3700, 3600, 3500, 3500],
  spiritedFull: [5200, 5150, 5050, 4950, 4900],
  backroad: [5850, 5800, 5650, 5600, 5500],
  circuit: [6600, 6550, 6500, 6450, 6400],
  drag: [6500, 6700, 6700, 6700, 6700],
} as const;
/** Which table a cue came from, saved with every cue. */
export const SHIFT_POINTS_ID = 'jay-2026-12-29';
export const DAILY_LIGHT_GAS = 25, DAILY_FULL_GAS = 75; // % gas pedal (Daily and Spirited): light up to 25, full from 75, a straight blend between
/** The two modes whose point rises with the gas, and their rows. */
const BLENDED = { daily: ['dailyLight', 'dailyFull'], spirited: ['spiritedLight', 'spiritedFull'] } as const;

/** AUTO trips are summarised as Daily (AUTO only moves the live shift point). */
export const asShiftMode = (mode: string): ShiftMode => (mode === 'spirited' || mode === 'backroad' || mode === 'circuit' || mode === 'drag' ? mode : 'daily');

export type ShiftRow = keyof typeof SHIFT_POINTS;
export type ShiftTable = Record<ShiftRow, readonly number[]>;
/**
 * Jay's own edits from Garage → Shift points (src/telemetry/shiftCalib.ts), keyed `row:index`. This is the only way a point can
 * differ from the locked table, and only the confirmed edit there writes it. SHIFT_POINTS itself never changes.
 */
export type ShiftEdits = Record<string, number>;
/** Limits for an edit: under Nissan's 6,800 maximum with room to react, above lugging, in steps of 50. */
export const SHIFT_EDIT = { min: 2500, max: 6700, step: 50 } as const;

/** Why this number can't go in, or null when it's fine. */
export function shiftEditProblem(table: ShiftTable, row: ShiftRow, i: number, rpm: number): string | null {
  if (!(row in SHIFT_POINTS) || !Number.isInteger(i) || i < 0 || i > 4) return 'Unknown shift point.';
  if (!Number.isFinite(rpm) || rpm % SHIFT_EDIT.step !== 0) return `Use steps of ${SHIFT_EDIT.step} rpm.`;
  if (rpm < SHIFT_EDIT.min || rpm > SHIFT_EDIT.max) return `Keep it between ${SHIFT_EDIT.min.toLocaleString('en-US')} and ${SHIFT_EDIT.max.toLocaleString('en-US')} rpm.`;
  for (const [light, full] of Object.values(BLENDED)) {
    if (row === light && rpm > table[full][i]) return 'Light gas can\'t be above full gas in the same gear.';
    if (row === full && rpm < table[light][i]) return 'Full gas can\'t be below light gas in the same gear.';
  }
  return null;
}
/** The locked table with these edits on top. null = at least one edit isn't valid, so none of them count. */
export function editedTable(edits: ShiftEdits): ShiftTable | null {
  const t = Object.fromEntries(Object.entries(SHIFT_POINTS).map(([k, v]) => [k, [...v]])) as Record<ShiftRow, number[]>;
  for (const [k, rpm] of Object.entries(edits)) {
    const [row, i] = k.split(':');
    if (!Object.hasOwn(t, row) || !/^[0-4]$/.test(i ?? '')) return null;
    t[row as ShiftRow][+i] = rpm;
  }
  for (const k of Object.keys(edits)) { const [row, i] = k.split(':'); if (shiftEditProblem(t, row as ShiftRow, +i, edits[k])) return null; }
  return t;
}

let active: { id: string; table: ShiftTable } = { id: SHIFT_POINTS_ID, table: SHIFT_POINTS };
/** The table Coach uses now: the locked one unless Jay edited it in Garage. */
export const activeShiftPoints = () => active;
/** Only for src/telemetry/shiftCalib.ts. */
export const setActiveShiftPoints = (id: string, table: ShiftTable) => { active = { id, table }; };

/** Upshift rpm for this mode and gear; null in top gear (nothing to shift up to) or when the gear isn't known. */
export function shiftPointFor(mode: ShiftMode, gear: number | null, throttle: number, table: ShiftTable = active.table): number | null {
  if (gear == null || gear < 1 || gear > 5) return null;
  if (mode !== 'daily' && mode !== 'spirited') return table[mode][gear - 1];
  const [light, full] = BLENDED[mode];
  const lo = table[light][gear - 1], hi = table[full][gear - 1];
  const k = Math.min(1, Math.max(0, (throttle - DAILY_LIGHT_GAS) / (DAILY_FULL_GAS - DAILY_LIGHT_GAS)));
  return Math.round(lo + k * (hi - lo));
}

/** For a marker on a gauge while Coach has no live target (stopped, clutch in, top gear, replay). */
export const markerRpm = (mode: ShiftMode, gear: number | null | undefined, table?: ShiftTable) => shiftPointFor(mode, Math.min(5, Math.max(1, gear ?? 1)), 0, table)!;
