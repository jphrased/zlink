/**
 * Shift point edits (Garage → Shift Coach). Jay's rule: only their own confirmed edit changes a shift point. The locked table
 * (telemetry-core shiftPoints.ts) stays the original; edits are kept apart, on this phone only, and never come from the watch,
 * an update, a backup or AI. A saved copy that fails the limits is ignored, so Coach falls back to the locked table.
 */
import { useSyncExternalStore } from 'react';
import { Storage } from 'expo-sqlite/kv-store';
import { activeShiftPoints, editedTable, setActiveShiftPoints, SHIFT_POINTS, SHIFT_POINTS_ID, shiftEditProblem, type ShiftEdits, type ShiftRow } from '../../packages/telemetry-core/src/shiftPoints';

export const SHIFT_CALIB_KEY = 'shiftCalib';
const KEEP = 10;
/** One line of the history. row null = the locked table was restored. n names the table saved with each cue (custom-n). */
export type ShiftChange = { at: number; n: number; row: ShiftRow | null; i: number; from: number; to: number };
export type ShiftCalib = { n: number; edits: ShiftEdits; history: ShiftChange[] };

const EMPTY: ShiftCalib = { n: 0, edits: {}, history: [] };
const isRpm = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** The saved copy, or the locked table when it's missing or damaged. */
export function readShiftCalib(raw: string | null): ShiftCalib {
  try {
    const s = JSON.parse(raw ?? 'null') as Partial<ShiftCalib> | null;
    if (!s || !Number.isInteger(s.n) || !s.edits || typeof s.edits !== 'object') return EMPTY;
    const history = (Array.isArray(s.history) ? s.history : []).filter((h) => h && isRpm(h.at) && isRpm(h.n) && isRpm(h.from) && isRpm(h.to)
      && (h.row === null || (Object.hasOwn(SHIFT_POINTS, h.row) && h.i >= 0 && h.i <= 4))).slice(0, KEEP);
    return { n: s.n!, edits: editedTable(s.edits) ? s.edits : {}, history };
  } catch { return EMPTY; }
}

let current: ShiftCalib = EMPTY;
const ls = new Set<() => void>();
function apply(next: ShiftCalib) {
  current = next;
  const edited = Object.keys(next.edits).length > 0;
  setActiveShiftPoints(edited ? `custom-${next.n}` : SHIFT_POINTS_ID, edited ? editedTable(next.edits)! : SHIFT_POINTS);
}
let raw: string | null = null;
try { raw = Storage.getItemSync(SHIFT_CALIB_KEY); } catch {}
apply(readShiftCalib(raw));

/** Saved first, then used: a number that couldn't be saved never reaches Coach. */
function commit(next: ShiftCalib) {
  Storage.setItemSync(SHIFT_CALIB_KEY, JSON.stringify(next));
  apply(next);
  ls.forEach((l) => l());
}

export const shiftTableId = () => activeShiftPoints().id;
export const shiftCalib = () => current;
export const useShiftCalib = () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => current);

/** Call only after the driver confirmed this exact change. Returns why it was refused, or null when saved. */
export function editShiftPoint(row: ShiftRow, i: number, rpm: number, at = Date.now()): string | null {
  const table = activeShiftPoints().table;
  const why = shiftEditProblem(table, row, i, rpm);
  if (why) return why;
  const from = table[row][i];
  if (from === rpm) return null;
  const edits = { ...current.edits };
  if (rpm === SHIFT_POINTS[row][i]) delete edits[`${row}:${i}`]; else edits[`${row}:${i}`] = rpm;
  // putting one number back can break Daily's light ≤ full rule only together with another edit; the whole set is checked again
  if (!editedTable(edits)) return 'That doesn\'t fit with your other edits.';
  const n = current.n + 1;
  commit({ n, edits, history: [{ at, n, row, i, from, to: rpm }, ...current.history].slice(0, KEEP) });
  return null;
}

/** Back to the locked table. The history keeps what was there. */
export function restoreLockedShiftPoints(at = Date.now()) {
  if (!Object.keys(current.edits).length) return;
  const n = current.n + 1;
  commit({ n, edits: {}, history: [{ at, n, row: null, i: 0, from: 0, to: 0 }, ...current.history].slice(0, KEEP) });
}
