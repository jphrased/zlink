/**
 * Imports watch-only (solo) trips into the phone's trip history: GPS speed, route, altitude,
 * heart rate, bookmarks and 0–60 runs recorded by the watch while the phone was out of range.
 * G-forces are estimated from GPS (dv/dt and speed × turn rate); there is no engine data.
 *
 * Safe to retry at every step. The watch session id (meta line `id`, also the file name) is the import identity,
 * stored on the trip as import_key "watch:<id>" (unique). Per transfer:
 *   1. read + validate the whole file (meta line first, {"end":..} last: the watch only sends finished trips, so a
 *      missing end line means the transfer was cut short)
 *   2. trip, samples, heart rate, bookmarks and watch events commit in ONE transaction (importRecording); a failure
 *      anywhere rolls all of it back
 *   3. finishTrip (summary; idempotent) also flags the trip for Drive in the same transaction
 *   4. Drive hand-off through the same path as phone trips (privacy opt-ins and dedup in driveSync.queueTrip)
 *   5. acknowledge to the watch, and only then delete the phone's inbox copy
 * A re-delivered transfer (ack lost, app killed after commit) finds its trip by import_key, finishes whatever step
 * was missing and acknowledges again. A trip committed but never handed to Drive is caught up at app start
 * (drive_pending, catchUpDrive).
 */
import { dwellEvents } from '../ai/debriefMerger';
import type { Sample } from '../telemetry/types';
import { intensityOf } from '../telemetry/types';
import { finishTrip, importRecording, ImportRecord, rawDb, tripByImportKey } from '../db/trips';
import { onTripFinished } from '../sync/driveSync';
import { ackSoloTrip, deleteSoloInbox, readSoloTrip, soloInbox } from './watchBridge';

type Line = { t: number; lat?: number; lon?: number; alt?: number; kph?: number; brg?: number; hr?: number; bm?: 1; run?: string; sec?: number; end?: number; meta?: 1; id?: number | string; startedAt?: number; ws?: number; sm?: number; rest?: 1; dw?: number[]; rx?: number; rpm?: number };

/**
 * What happened to one transfer:
 *  - imported:   new trip committed (ack sent if `acked`)
 *  - duplicate:  this watch session was already imported; nothing written, acknowledgement retried
 *  - tooShort:   complete but under 10 GPS points; intentionally skipped and acknowledged
 *  - incomplete: transfer cut short (no end line); phone copy retained, NOT acknowledged, so the watch sends it again
 *  - invalid:    complete but unusable (no session id / unreadable lines); retained and NOT acknowledged, the watch keeps it
 *  - readFailed: the inbox file couldn't be read; kept for the next pass
 *  - failed:     the database rejected the import; nothing partial was kept, inbox copy kept for the next pass
 */
export type SoloDisposition = 'imported' | 'duplicate' | 'tooShort' | 'incomplete' | 'invalid' | 'readFailed' | 'failed';
export type SoloResult = { id: string; disposition: SoloDisposition; tripId?: number; acked?: boolean; detail?: string };

/** The phone's solo inbox (native files + Data Layer ack). Tests pass a fake. */
export type SoloInbox = { list(): string[]; read(id: string): string | null; ack(id: string): Promise<boolean>; remove(id: string): void };
const nativeInbox: SoloInbox = { list: soloInbox, read: readSoloTrip, ack: ackSoloTrip, remove: deleteSoloInbox };

let running: Promise<SoloResult[]> | null = null;
let again = false;
/** Import everything in the inbox. A call while a pass is running schedules one more pass (nothing is skipped). */
export function importSoloTrips(inbox: SoloInbox = nativeInbox): Promise<SoloResult[]> {
  if (running) { again = true; return running; }
  running = (async () => {
    const out: SoloResult[] = [];
    try {
      do { again = false; for (const id of inbox.list()) out.push(await importTransfer(id, inbox)); } while (again);
    } finally { running = null; }
    return out;
  })();
  return running;
}
/** Imported trips for the Trips list badge: number of trips that landed in the last pass. */
export const importedCount = (r: SoloResult[]) => r.filter((x) => x.disposition === 'imported').length;

export async function importTransfer(id: string, inbox: SoloInbox = nativeInbox): Promise<SoloResult> {
  let text: string | null = null;
  try { text = inbox.read(id); } catch { text = null; }
  if (text == null) return note({ id, disposition: 'readFailed' });
  const p = parseSolo(id, text);
  if (p.kind !== 'ok') {
    if (p.kind !== 'tooShort') { return note({ id, disposition: p.kind, detail: p.detail }); }
    const acked = await inbox.ack(id);
    if (acked) inbox.remove(id);
    return note({ id, disposition: 'tooShort', acked, detail: p.detail });
  }
  let tripId: number, existed: boolean, short = false;
  try {
    const prev = await tripByImportKey(p.rec.key);
    // "duplicate" only if it was already complete; a commit whose summary never landed is finished now ("imported")
    if (prev) { tripId = prev.id; existed = prev.summary != null; } else ({ id: tripId, existed } = await importRecording(p.rec));
    // summary (idempotent: resumes a trip whose commit landed but whose summary didn't)
    const summary = await finishTrip(tripId, p.endedAt, 'watch', 'watch');
    if (!summary) throw Error('Watch trip was not finalized');
    short = summary.short;
  } catch (e) {
    return note({ id, disposition: 'failed', detail: e instanceof Error ? e.message : String(e) });
  }
  if (!short) await onTripFinished(tripId); // Drive: same eligibility + dedup as phone trips; the flag stays set if this fails
  const acked = await inbox.ack(id);
  if (acked) inbox.remove(id); // otherwise kept: the next pass (or the watch's resend) re-acks without importing again
  return note({ id, disposition: existed ? 'duplicate' : 'imported', tripId, acked });
}

/** Last disposition per transfer, for Garage → Watch and the tests (app_meta "solo:<id>"). */
async function note(r: SoloResult): Promise<SoloResult> {
  await rawDb().then(d => d.runAsync('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', `solo:${r.id}`, JSON.stringify({ ...r, at: Date.now() }))).catch(() => undefined);
  return r;
}
export async function soloHistory(): Promise<(SoloResult & { at: number })[]> {
  const rows = await (await rawDb()).getAllAsync<{ value: string }>("SELECT value FROM app_meta WHERE key LIKE 'solo:%'").catch(() => [] as { value: string }[]);
  return rows.map((r) => JSON.parse(r.value)).sort((a, b) => b.at - a.at);
}

type Parsed =
  | { kind: 'ok'; rec: ImportRecord; endedAt: number }
  | { kind: 'tooShort' | 'incomplete' | 'invalid'; detail: string };

/** Validate a transfer and turn it into one importable record (no database access). */
export function parseSolo(fileId: string, text: string): Parsed {
  const raw = text.split('\n').filter((l) => l.trim());
  if (!raw.length) return { kind: 'incomplete', detail: 'empty transfer' };
  const lines: Line[] = [];
  let bad = 0;
  for (const l of raw) { try { const x = JSON.parse(l); if (!x || typeof x !== 'object' || Array.isArray(x)) { bad++; continue; } lines.push(x); } catch { bad++; } }
  const last = lines[lines.length - 1];
  let lastRaw: unknown = null;
  try { lastRaw = JSON.parse(raw[raw.length - 1]); } catch { lastRaw = null; }
  if (!lastRaw || !Number.isFinite(last?.end)) return { kind: 'incomplete', detail: 'no end line (transfer cut short)' };
  const meta = lines.find((x) => x.meta);
  const sid = meta?.id != null ? String(meta.id) : /^\d+$/.test(fileId) ? fileId : null;
  if (!sid || (/^\d+$/.test(fileId) && sid !== fileId)) return { kind: 'invalid', detail: 'no watch session id' };
  if (bad > 0) return { kind: 'invalid', detail: `${bad} of ${raw.length} lines unreadable` };
  const pts = lines.filter((x) => Number.isFinite(x.kph) && Number.isFinite(x.t) && x.t > 0);
  if (pts.some((x, i) => (i > 0 && x.t <= pts[i - 1].t) || x.kph! < 0) || (pts.length > 0 && last.end! < pts[pts.length - 1].t)) return { kind: 'invalid', detail: 'invalid sample chronology' };
  if (pts.length < 10) return { kind: 'tooShort', detail: `${pts.length} GPS points` };
  const samples: Sample[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[i - 1];
    const dt = q ? (p.t - q.t) / 1000 : 1;
    const gLon = q && dt > 0 && dt < 5 ? ((p.kph! - q.kph!) / 3.6) / dt / 9.81 : 0;
    let dBrg = q && p.brg != null && q.brg != null ? p.brg - q.brg : 0;
    if (dBrg > 180) dBrg -= 360; if (dBrg < -180) dBrg += 360;
    const yaw = dt > 0 && dt < 5 ? (dBrg * Math.PI) / 180 / dt : 0;
    const gLat = p.kph! > 10 ? ((p.kph! / 3.6) * yaw) / 9.81 : 0;
    const s: Sample = {
      t: p.t, lat: p.lat ?? null, lon: p.lon ?? null, alt: p.alt ?? null, heading: p.brg ?? null,
      speed: p.kph!, rpm: p.rpm ?? 0, throttle: 0, boost: 0, gear: null,
      gLat: clampG(gLat), gLon: clampG(gLon), gTot: Math.hypot(clampG(gLat), clampG(gLon)), intensity: 0,
      v: p.hr != null ? { hr: p.hr, watchSolo: 1 } : { watchSolo: 1 },
    };
    s.intensity = intensityOf(s);
    samples.push(s);
  }
  const events: ImportRecord['events'] = [];
  // right-wrist kinematics recorded on the watch: shift throws, shifter-rest nudges, launches
  for (const w of lines.filter((x) => x.ws != null)) events.push({ t: w.t, kind: 'wristShift', ms: w.ws!, score: w.sm ?? null });
  for (const r of lines.filter((x) => x.rest)) events.push({ t: r.t, kind: 'shifterRest' });
  for (const d of lines.filter((x) => Array.isArray(x.dw))) for (const e of dwellEvents(d.t, { shifter: d.dw![0], wheel: d.dw![1], other: d.dw![2] })) events.push({ t: e.t, kind: e.kind, ms: e.ms });
  for (const r of lines.filter((x) => x.run === '0-60')) events.push({ t: r.t, kind: 'launch', ms: r.rx ?? null, score: r.sec ?? null });
  return {
    kind: 'ok',
    endedAt: last.end ?? samples[samples.length - 1].t,
    rec: {
      key: `watch:${sid}`, startedAt: samples[0].t, mode: 'watch', startReason: 'watch_solo', endReason: 'watch_solo', samples,
      hr: pts.filter((x) => x.hr != null).map((x) => ({ t: x.t, hr: Math.round(x.hr!) })),
      bookmarks: lines.filter((x) => x.bm).map((b) => b.t),
      events,
    },
  };
}

const clampG = (g: number) => Math.max(-1.6, Math.min(1.6, g));
