/**
 * Keeps the AI texts in line with Driver DNA. The stored shift grades (smooth / ok / rough, "% off rev-match") judge
 * the driver's rev-matching, but when the throttle opens with the driver's foot off the gas (S-Mode) the car did it.
 * So the grades reach a debrief, chat or share prompt only for a drive where the driver's own blips were seen.
 */
import type { RevMatchBy } from './shifts';

export const canCoachRevMatch = (by: RevMatchBy | null | undefined): boolean => by === 'driver';

/** Added to every AI prompt about a drive that can't be coached on rev-matching. */
export const revMatchRule = (by: RevMatchBy | null | undefined): string => canCoachRevMatch(by) ? ''
  : `${by === 'car' ? 'On this drive the car matched the revs itself (the throttle opened with the driver\'s foot off the gas, S-Mode).' : 'Who matched the revs on this drive (the driver or the car\'s S-Mode) could not be measured.'} Do not grade, criticise or coach rev-matching, throttle blips or shift smoothness, even where stored data or an older debrief does.`;

type GradedTrip = { shifts?: object[]; moments?: { category: string; label: string }[] };
/** The same trip summary without what judges rev-matching: shift grades, and the moments that exist because of a grade. */
export function withoutShiftGrades<T extends GradedTrip>(t: T): T {
  const out = { ...t };
  if (t.shifts) out.shifts = t.shifts.map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'quality' && k !== 'mismatchPct')));
  if (t.moments) out.moments = t.moments.filter((m) => m.category !== 'shift' || /clutch slip/.test(m.label)).map((m) => (m.category === 'shift' ? { ...m, label: ungradedLabel(m.label) } : m));
  return out;
}
/** "3→2 rough (clutch slip), 12% off rev-match" → "3→2 (clutch slip)" */
export const ungradedLabel = (label: string): string => label.replace(/,? *[\d.]+% off rev-match/i, '').replace(/ (smooth|ok|rough)\b/i, '');

const CRITIQUE = /rev[- ]?match|\bblip|\bshift\w*\b[^.!?]*\b(smooth|rough|sloppy|clean)|\b(smooth|rough|sloppy)\w*\b[^.!?]*\bshift/i;
const SAFETY = /knock|heat[- ]?soak|coolant|\boil\b/i;
/**
 * Removes rev-match critique from a debrief written before this rule (or by a model that ignored it). A sentence that
 * also carries a safety note loses only the clauses about shifting.
 */
export function scrubRevMatch(text: string): string {
  return text.split(/(?<=[.!?])\s+/).map((s) => {
    if (!CRITIQUE.test(s)) return s;
    if (!SAFETY.test(s)) return '';
    const kept = s.split(/(?<=[;,])\s+/).filter((c) => !CRITIQUE.test(c)).join(' ').replace(/[;,]\s*$/, '');
    return kept && SAFETY.test(kept) ? kept.charAt(0).toUpperCase() + kept.slice(1) + (/[.!?]$/.test(kept) ? '' : '.') : '';
  }).filter(Boolean).join(' ');
}

/** The same for a debrief of any shape (Studio reads both plain text and { headline, bullets, note }). */
export function scrubDebrief<T>(x: T): T {
  if (typeof x === 'string') return scrubRevMatch(x) as T;
  if (Array.isArray(x)) return x.map(scrubDebrief).filter((v) => v !== '') as T;
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, scrubDebrief(v)])) as T;
  return x;
}
