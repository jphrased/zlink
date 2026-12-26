/**
 * Driver DNA on the phone: reads each finished drive once, keeps a small record of its clean shifts, and adds them up
 * for the card in Live > Showroom. Trips are only read, never changed. The rules live in telemetry-core domain/driver.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { analyzeDriveDna, DNA_VERSION, type DriveDna, type RevMatchBy } from '../../packages/telemetry-core/src/domain/driver/shifts';
import { getSamples, rawDb, type TripSummary } from '../db/trips';
import { settings } from './settings';

export type DnaView = {
  /** newest first; null until read from the database */
  drives: (DriveDna & { tripId: number })[] | null;
  backfill: { done: number; of: number } | null;
};
let view: DnaView = { drives: null, backfill: null };
const subs = new Set<() => void>();
const publish = (p: Partial<DnaView>) => { view = { ...view, ...p }; subs.forEach((f) => f()); };

/** Drives through the adapter only: demo, phone-only and watch trips never count. */
const REAL = "COALESCE(json_extract(t.summary, '$.source'), 'obd') = 'obd'";

const stored = async (tripId: number): Promise<DriveDna | null> => {
  const r = await (await rawDb()).getFirstAsync<{ record: string }>('SELECT record FROM driver_dna_trips WHERE trip_id = ?', tripId);
  const rec = r ? JSON.parse(r.record) as DriveDna : null;
  return rec?.v === DNA_VERSION ? rec : null;
};

/** Read one finished drive and keep its record. Null when it isn't a drive through the adapter or has no samples left. */
async function read(tripId: number): Promise<DriveDna | null> {
  const d = await rawDb();
  if (!(await d.getFirstAsync(`SELECT t.id FROM trips t WHERE t.id = ? AND t.summary IS NOT NULL AND ${REAL}`, tripId))) return null;
  const samples = await getSamples(tripId);
  if (!samples.length) return null;
  const rec = analyzeDriveDna(samples);
  // the trip may have been deleted while it was being read
  await d.runAsync('INSERT OR REPLACE INTO driver_dna_trips (trip_id, at, record) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM trips WHERE id = ?)', tripId, rec.at, JSON.stringify(rec), tripId);
  return rec;
}

export async function refreshDna() {
  const rows = await (await rawDb()).getAllAsync<{ trip_id: number; record: string }>('SELECT trip_id, record FROM driver_dna_trips ORDER BY at DESC');
  publish({ drives: rows.map((r) => ({ ...JSON.parse(r.record) as DriveDna, tripId: r.trip_id })).filter((r) => r.v === DNA_VERSION) });
}

/** A drive just ended. Never throws: this must not get in the way of saving or uploading the trip. */
export async function processDna(tripId: number): Promise<void> {
  try { if ((await stored(tripId)) ?? (await read(tripId))) await refreshDna(); } catch { /* picked up by the next backfill */ }
}

let busy = () => false;
export const setDnaBusy = (f: () => boolean) => { busy = f; };
/** trips that can't be read (no samples left): not tried again until the app restarts */
const skipped = new Set<number>();
let filling: Promise<void> | null = null;
/** Read earlier drives that have no record yet, oldest first. Pauses while connected to the car, off with the setting. */
export function backfillDna(): Promise<void> {
  if (filling || busy() || !settings().driverDna) return filling ?? Promise.resolve();
  filling = (async () => {
    const rows = await (await rawDb()).getAllAsync<{ id: number }>(
      `SELECT t.id FROM trips t LEFT JOIN driver_dna_trips d ON d.trip_id = t.id AND json_extract(d.record, '$.v') = ${DNA_VERSION}
       WHERE t.summary IS NOT NULL AND d.trip_id IS NULL AND ${REAL} ORDER BY t.started_at`);
    const ids = rows.map((r) => r.id).filter((id) => !skipped.has(id));
    let done = 0;
    for (const id of ids) {
      if (busy() || !settings().driverDna) break;
      publish({ backfill: { done: done++, of: ids.length } });
      if (!(await read(id).catch(() => null))) skipped.add(id);
      await new Promise((r) => setTimeout(r, 30)); // let the screens breathe between drives
    }
    if (done) await refreshDna();
  })().catch(() => undefined).finally(() => { filling = null; publish({ backfill: null }); });
  return filling;
}

export function useDna(): DnaView {
  const v = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => view);
  useEffect(() => { void refreshDna().then(backfillDna).catch(() => undefined); }, []);
  return v;
}

/** Clean upshifts per drive, for the AI Coach's comparison. A drive that hasn't been read yet is simply absent. */
export async function upshiftsByTrip(): Promise<Map<number, DriveDna['shifts']>> {
  const rows = await (await rawDb()).getAllAsync<{ trip_id: number; record: string }>('SELECT trip_id, record FROM driver_dna_trips').catch(() => []);
  return new Map(rows.map((r) => [r.trip_id, JSON.parse(r.record) as DriveDna] as const).filter(([, d]) => d.v === DNA_VERSION).map(([id, d]) => [id, d.shifts.filter((x) => x.to === x.from + 1)]));
}

/**
 * For the AI texts: who matched the revs on this drive and on the drives it is compared with. The drive itself is read
 * now if it has no record yet; the others count as unknown until they have been.
 */
export async function withRevMatch(t: TripSummary, recent: TripSummary[] = []): Promise<[TripSummary, TripSummary[]]> {
  const known = new Map<number, RevMatchBy>();
  let own: RevMatchBy = 'unknown';
  try {
    const rows = await (await rawDb()).getAllAsync<{ trip_id: number; by: RevMatchBy }>(`SELECT trip_id, json_extract(record, '$.revMatchBy') AS by FROM driver_dna_trips WHERE json_extract(record, '$.v') = ${DNA_VERSION}`);
    for (const r of rows) known.set(r.trip_id, r.by);
    // a demo drive is judged the same way, but nothing is stored for it
    own = known.get(t.id) ?? (await read(t.id))?.revMatchBy ?? (t.shifts?.length ? analyzeDriveDna(await getSamples(t.id)).revMatchBy : 'unknown');
  } catch { /* unknown: no critique */ }
  return [{ ...t, revMatchBy: own }, recent.map((r) => ({ ...r, revMatchBy: known.get(r.id) ?? 'unknown' }))];
}
