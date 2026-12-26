/**
 * "You've driven this road before" on the phone. Each drive's route is kept as sparse points in its own table; the
 * matching runs here and only its results (times, speeds) are shown or given to the AI Coach. Trips are only read.
 */
import { ROAD_VERSION, roadTrack, sameRoad, type RoadDrive, type RoadTrack, type SameRoad } from '../../packages/telemetry-core/src/roads';
import { getSamples, rawDb } from '../db/trips';

/** Drives through the adapter only: demo, phone-only and watch trips never count. */
const REAL = "COALESCE(json_extract(t.summary, '$.source'), 'obd') = 'obd'";
/** Earlier drives looked through, newest first: keeps opening a trip quick however many there are. */
const LOOK_BACK = 40;

let busy = () => false;
/** Older drives are not read while one is being recorded. */
export const setRoadBusy = (f: () => boolean) => { busy = f; };
const breathe = () => new Promise((r) => setTimeout(r, 0));

async function track(tripId: number): Promise<RoadTrack | null> {
  const d = await rawDb();
  const row = await d.getFirstAsync<{ track: string }>('SELECT track FROM road_tracks WHERE trip_id = ?', tripId);
  const kept = row ? JSON.parse(row.track) as RoadTrack : null;
  if (kept?.v === ROAD_VERSION) return kept;
  if (busy()) return null;
  const t = roadTrack(await getSamples(tripId));
  // the trip may have been deleted while it was being read
  await d.runAsync('INSERT OR REPLACE INTO road_tracks (trip_id, track) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM trips WHERE id = ?)', tripId, JSON.stringify(t), tripId);
  return t;
}

let queue: Promise<unknown> = Promise.resolve();
/** For each of these drives that repeated a road, how it compares with the time before. Never throws. */
export function roadsOf(tripIds: number[]): Promise<SameRoad[]> {
  const next = queue.then(async () => {
    const d = await rawDb(), out: SameRoad[] = [], read = new Map<number, RoadTrack | null>();
    const get = async (id: number) => { if (!read.has(id)) { read.set(id, await track(id).catch(() => null)); await breathe(); } return read.get(id)!; };
    for (const id of tripIds) {
      const ids = await d.getAllAsync<{ id: number }>(
        `SELECT t.id FROM trips t WHERE t.summary IS NOT NULL AND ${REAL} AND t.started_at <= (SELECT started_at FROM trips WHERE id = ?) ORDER BY t.started_at DESC LIMIT ${LOOK_BACK + 1}`, id);
      if (!ids.some((r) => r.id === id)) continue;
      const own = await get(id);
      if (!own?.lat.length) continue;
      const drives: RoadDrive[] = [];
      for (const r of ids) { const t = r.id === id ? null : await get(r.id); if (t?.lat.length) drives.push({ id: r.id, track: t }); }
      const hit = await sameRoad({ id, track: own }, drives, breathe);
      if (hit) out.push(hit);
    }
    return out;
  }).catch(() => []);
  queue = next;
  return next;
}
