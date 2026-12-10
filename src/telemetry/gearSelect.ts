/**
 * Gear selection, one place for the rule Jay set: never guess a gear without engine rpm.
 *   - phone-only (no OBD): always null → shown as "--"
 *   - manual (FS6R31A): debounced ratio match from RPM + VSS, NEUTRAL when nothing fits above 5 mph for 150 ms
 *   - automatic: plain ratio match
 * Pure: the engine and the tests call the same function.
 */
import { GearTracker } from './gearRatio';
import { gearFrom, Settings } from './settings';

export type GearSetup = 'obd' | 'sim' | 'phone';
export type GearPick = { gear: number | null; neutral: boolean; known: boolean };

export function selectGear(tracker: GearTracker, setup: GearSetup, rpm: number, speedKmh: number, t: number, set: Pick<Settings, 'transmission' | 'tireCircM'>): GearPick {
  if (setup === 'phone') return { gear: null, neutral: false, known: false };
  if (set.transmission === 'MT') { const g = tracker.feed(rpm, speedKmh, set.tireCircM, t); return { ...g, known: true }; }
  return { gear: gearFrom(rpm, speedKmh, set as Settings), neutral: false, known: true };
}

/** What the gear badge shows: "1"–"6", "N", or "--" when there is no rpm to work from. */
export function gearLabel(p: { gear: number | null | undefined; known: boolean }): string {
  if (!p.known) return '--';
  return p.gear ? String(p.gear) : 'N';
}
