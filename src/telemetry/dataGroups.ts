/**
 * Data tab grouping and health summary (pure, tested in test/redesign.test.ts).
 * Groups are by what a reading is about, never by whether it is verified: unverified Nissan values keep their own label.
 */
export type ReadingGroup = 'Thermals' | 'Intake & Boost' | 'Electrical' | 'Other';
export const READING_GROUPS: ReadingGroup[] = ['Thermals', 'Intake & Boost', 'Electrical', 'Other'];

const THERMAL = new Set(['coolant', 'oil', 'catTemp1', 'catTemp2', 'ambient', 'compOut', 'transTemp', 'egt1', 'egt2', 'diffTemp', 'hxTemp']);
const INTAKE = new Set(['map', 'boost', 'iat', 'iatSensor', 'iatSensor2', 'cact', 'maf', 'baro', 'wgdc', 'turboRpm', 'turboRpm2', 'boostS1', 'boostS2', 'mafSum', 'throttle', 'relThrottle', 'throttleCmd', 'load', 'absLoad']);
const ELECTRICAL = new Set(['voltage', 'battery']);

export function readingGroup(key: string): ReadingGroup {
  if (THERMAL.has(key)) return 'Thermals';
  if (INTAKE.has(key)) return 'Intake & Boost';
  if (ELECTRICAL.has(key)) return 'Electrical';
  return 'Other';
}

export function groupReadings<T extends { key: string }>(items: T[]): { group: ReadingGroup; items: T[] }[] {
  return READING_GROUPS.map((group) => ({ group, items: items.filter((x) => readingGroup(x.key) === group) })).filter((g) => g.items.length > 0);
}

/** Sample age wording: fresh readings show their age, old ones say stale, never-seen ones say so. */
export function readingAge(ageMs: number | null | undefined, staleMs = 3000): { text: string; stale: boolean } {
  if (ageMs == null) return { text: 'no reading yet', stale: false };
  if (ageMs > staleMs) return { text: `stale · ${ageMs < 60_000 ? `${Math.round(ageMs / 1000)} s` : `${Math.round(ageMs / 60_000)} min`} old`, stale: true };
  return { text: ageMs < 1000 ? 'just now' : `${(ageMs / 1000).toFixed(1)} s ago`, stale: false };
}

export type HealthLine = { key: 'link' | 'mil' | 'dtc' | 'pending'; level: 'fault' | 'ok' | 'unknown'; text: string };

/**
 * Top-of-Data health lines. Keeps four cases apart: no adapter (missing hardware), not read yet (no verified reading),
 * a completed read with no fault, and a reported fault. Faults come first.
 */
export function healthSummary(i: { status: string; phoneOnly: boolean; sim: boolean; mil: boolean | null; dtcs: string[] | null; pending: string[]; permanent: string[] }): HealthLine[] {
  const out: HealthLine[] = [];
  const obd = i.status === 'live' && !i.phoneOnly;
  if (!obd) {
    out.push({ key: 'link', level: 'unknown', text: i.phoneOnly ? 'Phone sensors only: no OBD adapter, so the car\'s fault codes can\'t be read.' : 'Not connected: fault codes and the check-engine light read once an adapter connects.' });
    return out;
  }
  if (i.mil == null) out.push({ key: 'mil', level: 'unknown', text: 'Check-engine light: not read yet' });
  else out.push({ key: 'mil', level: i.mil ? 'fault' : 'ok', text: i.mil ? 'Check-engine light ON (reported by the ECU)' : 'Check-engine light off (reported by the ECU)' });
  if (i.dtcs == null) out.push({ key: 'dtc', level: 'unknown', text: 'Trouble codes: not read yet. Read them under Diagnostics.' });
  else {
    const stored = [...i.dtcs, ...i.permanent.filter((c) => !i.dtcs!.includes(c))];
    out.push({ key: 'dtc', level: stored.length ? 'fault' : 'ok', text: stored.length ? `Stored codes: ${stored.join(' · ')}` : 'Code read complete: no stored codes' });
    if (i.pending.length) out.push({ key: 'pending', level: 'fault', text: `Pending codes: ${i.pending.join(' · ')}` });
  }
  if (i.sim) out.forEach((l) => { l.text = `DEMO · ${l.text}`; });
  return out.sort((a, b) => (a.level === 'fault' ? 0 : 1) - (b.level === 'fault' ? 0 : 1));
}
