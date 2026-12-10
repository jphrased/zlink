/** Trips list filter pills. */
export type TripFilter = 'all' | 'obd' | 'sinceMod' | 'drag' | 'watch';
export const TRIP_FILTERS: { key: TripFilter; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'obd', label: 'OBD trips' }, { key: 'sinceMod', label: 'Since last mod' }, { key: 'drag', label: 'Drag runs' }, { key: 'watch', label: 'Watch solo' },
];
type T = { startedAt: number; source?: string; runs?: unknown[]; mode?: string };
export function filterTrips<X extends T>(trips: X[], f: TripFilter, mods: { at: number; kind: string }[]): X[] {
  switch (f) {
    case 'obd': return trips.filter((t) => t.source === 'obd');
    case 'watch': return trips.filter((t) => t.source === 'watch' || t.mode === 'watch');
    case 'drag': return trips.filter((t) => (t.runs?.length ?? 0) > 0);
    case 'sinceMod': {
      const last = mods.filter((m) => m.kind === 'mod').reduce((a, m) => Math.max(a, m.at), -Infinity);
      return isFinite(last) ? trips.filter((t) => t.startedAt >= last) : trips;
    }
    default: return trips;
  }
}

/** "4 s ago", "3 min ago", "2 h ago". */
export function fmtAge(ms: number | null): string {
  if (ms == null) return '';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}
