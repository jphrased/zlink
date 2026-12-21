/**
 * Drive black box, phone side: one DiagRecorder (telemetry-core/diagnostics.ts) for the life of the app.
 * The engine feeds it (adapter wire tap, link events, marks, exceptions); each finished trip takes the slice
 * since the previous trip ended, so connect-time problems land in the first trip of a session.
 *
 * Stored per trip in trips.diagnostics (recorder part only); channel health is recomputed from the samples
 * whenever the log is read, so a crash-recovered trip still gets rates, gaps, stalls and spikes.
 */
import { buildDiagnostics, DIAG_SCHEMA, DiagnosticsLog, DiagRecorder, tripReportMarkdown } from '../../packages/telemetry-core/src/diagnostics';
import { getSamples, getTripDiagnosticsJson, listTrips, setTripDiagnostics } from '../db/trips';

export const blackBox = new DiagRecorder();

type Part = Omit<DiagnosticsLog, 'channels' | 'recordingGaps'>;
const empty = (startedAt: number, endedAt: number | null): Part => ({ schema: DIAG_SCHEMA, startedAt, endedAt, adapter: null, pollHz: null, commands: [], unsupported: [], events: [], marks: [], exceptions: [], hex: [], dropped: 0 });

/** Save what the recorder has for the trip in progress (every 30 s while recording, and right after a mark). */
export async function flushTripDiagnostics(tripId: number, startedAt: number, endedAt: number | null = null) {
  await setTripDiagnostics(tripId, JSON.stringify(blackBox.slice(startedAt, endedAt))).catch(() => undefined);
}

/** Trip finished: save its final slice and start the next trip's log fresh. */
export async function finishTripDiagnostics(tripId: number, startedAt: number, endedAt: number) {
  await flushTripDiagnostics(tripId, startedAt, endedAt);
  blackBox.rollover(endedAt);
}

/** Full diagnostics for a trip: stored recorder part (if any) + channel health from its samples. */
export async function tripDiagnostics(tripId: number, samples?: Parameters<typeof buildDiagnostics>[1]): Promise<DiagnosticsLog | null> {
  const s = samples ?? (await getSamples(tripId));
  const json = await getTripDiagnosticsJson(tripId);
  let part: Part | null = null;
  try { part = json ? JSON.parse(json) : null; } catch { part = null; }
  if (!part && !s.length) return null;
  return buildDiagnostics(part ?? empty(s[0]?.t ?? 0, s[s.length - 1]?.t ?? null), s);
}

/** The copyable / uploadable `<trip>-report.md` for one trip. */
export async function tripReport(tripId: number, appVersion?: string): Promise<string | null> {
  const d = await tripDiagnostics(tripId);
  if (!d) return null;
  const t = (await listTrips(true)).find((x) => x.id === tripId);
  return tripReportMarkdown({
    id: tripId, startedAt: t?.startedAt ?? d.startedAt, endedAt: t?.endedAt ?? d.endedAt, mode: t?.mode ?? '?', source: t?.source ?? null,
    distanceKm: t?.distanceKm ?? null, maxRpm: t?.maxRpm ?? null, maxBoostKpa: t?.maxBoost ?? null, maxOilC: t?.maxOil ?? null, maxCoolantC: t?.maxCoolant ?? null,
    pushScore: t?.hardScore ?? null, appVersion: d.app ?? appVersion,
  }, d);
}
