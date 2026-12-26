/**
 * Trips → Last Drive: the most recent completed real trip, plain capture labels and up to three recorded moments.
 * Pure (tested in test/redesign.test.ts). Everything comes from what the trip already stored: no new score.
 *
 * Moment priority: explicit marks first (driver bookmarks, then Mark Issue), then notable shifts (rough before ok),
 * then confirmed capture gaps (OBD link lost). Each moment keeps its own trip timestamp and identity.
 */
import type { CoachMoment } from '../../packages/telemetry-core/src/moments';
import type { Moment, TripSummary } from '../db/trips';

export type TripEventRow = { id: number; t: number; kind: string; ms: number | null; score: number | null };

export type DriveMoment = {
  /** stable identity: 'bm-1' (matches the trip's bookmark moment), 'issue-<event id>', the shift moment id, 'gap-<event id>' */
  id: string;
  kind: 'bookmark' | 'issue' | 'shift' | 'gap';
  label: string;
  /** the recorded time to seek to (epoch ms, the trip's own clock) */
  t: number;
  /** optional window around it (the moment's own start/end), for zooming the chart */
  window?: [number, number];
};

/** A moment AI Coach pointed at, as the replay opens it. */
export const coachDriveMoment = (tripId: number, m: CoachMoment): DriveMoment =>
  ({ id: `coach-${tripId}-${m.at}`, kind: m.kind === 'shift' ? 'shift' : 'bookmark', label: m.label, t: m.at, window: [Math.min(m.from, m.at - 2000), Math.max(m.to, m.at + 2000)] });

/** Most recent finished trip that isn't the demo drive. listTrips() returns newest first, but don't rely on it. */
export function pickLastDrive(trips: TripSummary[]): TripSummary | null {
  let best: TripSummary | null = null;
  for (const t of trips) {
    if (t.endedAt == null || t.source === 'sim') continue;
    if (!best || t.startedAt > best.startedAt) best = t;
  }
  return best;
}

/** A pinned recap replaces its matching history row, but never escapes the selected filters. */
export function partitionTripHistory(visible: TripSummary[], all: TripSummary[]) {
  const latest = pickLastDrive(all);
  const recap = latest && visible.some((t) => t.id === latest.id) ? latest : null;
  return { recap, history: recap ? visible.filter((t) => t.id !== recap.id) : visible };
}

/** Plain capture labels from evidence the trip has. Empty list = nothing to flag. */
export function captureLabels(trip: TripSummary, events: TripEventRow[]): string[] {
  const out: string[] = [];
  if (trip.source === 'phone') out.push('Phone only · no OBD');
  else if (trip.source === 'watch') out.push('Watch solo');
  if (!trip.shape || trip.shape.length < 2) out.push('GPS unavailable');
  const drops = events.filter((e) => e.kind === 'obdDrop' || e.kind === 'obdLost').length;
  if (drops) out.push(`OBD gaps · ${drops}`);
  return out;
}

export function lastDriveMoments(trip: TripSummary, bookmarks: number[], events: TripEventRow[], max = 3): DriveMoment[] {
  const inTrip = (t: number) => t >= trip.startedAt - 1000 && (trip.endedAt == null || t <= trip.endedAt + 1000);
  const time = (t: number) => {
    const s = Math.max(0, Math.round((t - trip.startedAt) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const out: DriveMoment[] = [];
  const bmMoments = (trip.moments ?? []).filter((m) => m.category === 'bookmark');
  [...bookmarks].sort((a, b) => a - b).forEach((t, n) => {
    if (!inTrip(t)) return;
    const m = bmMoments.find((x) => x.id === `bm-${n + 1}`);
    out.push({ id: `bm-${n + 1}`, kind: 'bookmark', label: `Bookmark at ${time(t)}`, t, window: m ? [m.startTimeMs, m.endTimeMs] : undefined });
  });
  events.filter((e) => e.kind === 'diagMark' && inTrip(e.t)).sort((a, b) => a.t - b.t)
    .forEach((e) => out.push({ id: `issue-${e.id}`, kind: 'issue', label: `Marked issue at ${time(e.t)}`, t: e.t }));
  const shifts = (trip.moments ?? []).filter((m) => m.category === 'shift');
  const rank = (m: Moment) => (/ rough/.test(m.label) ? 0 : 1);
  [...shifts].sort((a, b) => rank(a) - rank(b) || a.startTimeMs - b.startTimeMs)
    .forEach((m) => out.push({ id: m.id, kind: 'shift', label: `Shift ${m.label.split(',')[0]} at ${time(m.startTimeMs)}`, t: Math.round((m.startTimeMs + m.endTimeMs) / 2), window: [m.startTimeMs, m.endTimeMs] }));
  events.filter((e) => (e.kind === 'obdDrop' || e.kind === 'obdLost') && inTrip(e.t)).sort((a, b) => a.t - b.t)
    .forEach((e) => out.push({ id: `gap-${e.id}`, kind: 'gap', label: `OBD link lost at ${time(e.t)}`, t: e.t }));
  return out.slice(0, max);
}

/** Index of the sample at or after t, or null when t is outside the recorded samples (never invents a sample). */
export function sampleIndexAt(times: number[], t: number, slackMs = 2000): number | null {
  if (!times.length || t < times[0] - slackMs || t > times[times.length - 1] + slackMs) return null;
  let lo = 0, hi = times.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < t) lo = m + 1; else hi = m; }
  // A moment in a recording hole must not silently jump to the next real reading.
  // Infinity is used only for window bounds, not for seeking to an event.
  if (Number.isFinite(slackMs) && lo > 0 && t > times[lo - 1] && t < times[lo] && times[lo] - times[lo - 1] > 2000) return null;
  return lo;
}
