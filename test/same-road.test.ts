import { beforeEach, describe, expect, test } from '@jest/globals';
/**
 * The same road, driven again: what counts as the same road, what is compared, and that the route itself never reaches
 * an AI text. The roads here are made up.
 */
import { allDrivesChatPrompt, askContext, zTools } from '../src/ai/raceEngineer';
import { appendSamples, createTrip, deleteTrip, finishTrip, listTrips, rawDb } from '../src/db/trips';
import { roadsOf, setRoadBusy } from '../src/telemetry/sameRoad';
import type { Sample } from '../src/telemetry/types';
import { MIN_ROAD_M, roadLines, roadTrack, sameRoad, sharedStretch } from '../packages/telemetry-core/src/roads';

const LAT = 45.4321, LON = -100.1234, M = 1 / 111195, DAY = 86400000, T0 = Date.UTC(2026, 11, 26, 15);
type P = [east: number, north: number];
/** Drive the corner points at a steady speed, 5 samples and 1 GPS fix a second. `side` = metres to the right of the line. */
function drive(at: number, pts: P[], o: { kmh?: number; side?: number; boost?: number; stopAt?: number; stopSec?: number; lostFrom?: number; lostTo?: number } = {}): Sample[] {
  const kmh = o.kmh ?? 60, out: Sample[] = [];
  let t = at, km = 0, fix: P = pts[0], n = 0;
  const push = (speed: number, pos: P) => {
    if (n++ % 5 === 0) fix = pos;
    const lost = o.lostFrom != null && km >= o.lostFrom && km < o.lostTo!;
    out.push({ t, lat: lost ? null : LAT + fix[1] * M, lon: lost ? null : LON + (fix[0] * M) / Math.cos(LAT * Math.PI / 180), alt: 100, heading: 0, speed, rpm: 2500, throttle: 20, boost: o.boost ?? -20, gear: 4, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {} });
    t += 200;
  };
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, s = o.side ?? 0;
    for (let d = 0; d < len; d += kmh / 3.6 / 5) {
      const pos: P = [a[0] + ux * d + uy * s, a[1] + uy * d - ux * s];
      if (o.stopAt != null && km < o.stopAt && km + kmh / 18000 >= o.stopAt) for (let k = 0; k < (o.stopSec ?? 0) * 5; k++) push(0, pos);
      km += kmh / 18000;
      push(kmh, pos);
    }
  }
  return out;
}
const ROAD: P[] = [[0, 0], [2000, 0], [2000, 1500], [4000, 1500]]; // 5.5 km with two bends
const back = [...ROAD].reverse();
const T = (id: number, s: Sample[]) => ({ id, track: roadTrack(s) });
const shared = (a: Sample[], b: Sample[]) => { const s = sharedStretch(roadTrack(a), roadTrack(b)); return s ? (s.a1 - s.a0) * 25 : 0; };

describe('what counts as the same road', () => {
  test('the whole road again, in the next lane and at another speed', () => {
    expect(shared(drive(T0, ROAD), drive(T0, ROAD, { side: 8, kmh: 85 }))).toBeGreaterThan(5300);
  });
  test('not the way back, not the parallel street, not a crossing, not less than a mile', () => {
    expect(shared(drive(T0, ROAD), drive(T0, back))).toBe(0);
    expect(shared(drive(T0, ROAD), drive(T0, ROAD, { side: 60 }))).toBe(0);
    expect(shared(drive(T0, ROAD), drive(T0, [[1000, -2000], [1000, 2000]]))).toBe(0);
    expect(shared(drive(T0, ROAD), drive(T0, [[0, 0], [1200, 0], [1200, -3000]]))).toBe(0);
    expect(MIN_ROAD_M).toBe(1609);
  });
  test('a stretch ends where the GPS was gone: nothing is filled in', () => {
    const m = shared(drive(T0, ROAD), drive(T0, ROAD, { lostFrom: 2, lostTo: 2.6 }));
    expect(m).toBeGreaterThan(2700); expect(m).toBeLessThan(3000);
  });
  test('part of a longer drive counts, also after a detour', () => {
    expect(shared(drive(T0, [[0, -3000], [0, 0], ...ROAD.slice(1)]), drive(T0, ROAD))).toBeGreaterThan(5300);
  });
  test('a drive without GPS or without samples matches nothing', () => {
    expect(shared(drive(T0, ROAD), drive(T0, ROAD, { lostFrom: 0, lostTo: 99 }))).toBe(0);
    expect(roadTrack([]).lat).toEqual([]);
  });
});

describe('the comparison', () => {
  test('a red light does not count, speeds and boost are those of the stretch', async () => {
    const before = T(1, drive(T0, [[0, -4000], [0, 0]], { kmh: 140, boost: 90 }).concat(drive(T0 + 200000, ROAD, { kmh: 60, boost: 10 })));
    const r = (await sameRoad(T(2, drive(T0 + DAY, ROAD, { kmh: 60, boost: 55, stopAt: 3, stopSec: 90 })), [before]))!;
    expect(r.last.id).toBe(1); expect(r.runs).toBe(2);
    expect(Math.abs(r.now.movingSec - r.last.movingSec)).toBeLessThanOrEqual(3);
    expect([r.now.topKmh, r.last.topKmh, r.now.boostKpa, r.last.boostKpa]).toEqual([60, 60, 55, 10]);
  });
  test('against the newest earlier run, with the quickest of all; later drives and the drive itself are not "last time"', async () => {
    const all = [T(1, drive(T0, ROAD, { kmh: 80 })), T(2, drive(T0 + DAY, ROAD, { kmh: 50 })), T(3, drive(T0 + 2 * DAY, ROAD, { kmh: 60 })), T(4, drive(T0 + 3 * DAY, ROAD))];
    const r = (await sameRoad(all[2], all))!;
    expect([r.last.id, r.quickest.id, r.runs]).toEqual([2, 1, 3]);
    expect(await sameRoad(all[0], all)).toBeNull();
  });
  test('a newer drive that shares only a bit does not hide the full run before it', async () => {
    const r = (await sameRoad(T(3, drive(T0 + 2 * DAY, ROAD)), [T(1, drive(T0, ROAD)), T(2, drive(T0 + DAY, [[0, 0], [1900, 0], [1900, -3000]]))]))!;
    expect(r.last.id).toBe(1); expect(r.km).toBeGreaterThan(5.3);
  });
  test('an engine that was not read has no boost; one that made none shows 0', async () => {
    const quiet = drive(T0, ROAD).map((s) => ({ ...s, rpm: 0 }));
    const r = (await sameRoad(T(2, drive(T0 + DAY, ROAD)), [T(1, quiet)]))!;
    expect([r.now.boostKpa, r.last.boostKpa]).toEqual([0, null]);
    expect(roadLines([r], (x) => `#${x.id}`)).toMatch(/^#2 \d+ s moving, top 60 km\/h, peak boost 0 kPa \| the time before: #1 \d+ s moving, top 60 km\/h \| same 5\.\d km, 2 runs/);
  });
});

describe('phone', () => {
  const save = async (s: Sample[], source: 'obd' | 'sim' | 'phone' = 'obd') => { const id = await createTrip(s[0].t, 'daily'); await appendSamples(id, s); await finishTrip(id, s[s.length - 1].t, 'daily', source); return id; };
  const kept = async () => (await (await rawDb()).getAllAsync<{ trip_id: number }>('SELECT trip_id FROM road_tracks ORDER BY trip_id')).map((r) => r.trip_id);
  beforeEach(async () => { setRoadBusy(() => false); for (const t of ['trips', 'telemetry_frames', 'road_tracks']) await (await rawDb()).runAsync(`DELETE FROM ${t}`); });

  test('drives recorded before this existed are matched too; demo drives never are; a deleted drive is gone', async () => {
    const a = await save(drive(T0, ROAD)), sim = await save(drive(T0 + DAY, ROAD), 'sim'), b = await save(drive(T0 + 2 * DAY, ROAD));
    expect((await roadsOf([b])).map((r) => [r.last.id, r.runs])).toEqual([[a, 2]]);
    expect(await roadsOf([sim])).toEqual([]); expect(await kept()).toEqual([a, b]);
    await deleteTrip(a);
    expect(await roadsOf([b])).toEqual([]); expect(await kept()).toEqual([b]);
  });
  test('no older drives are read while recording', async () => {
    await save(drive(T0, ROAD)); const b = await save(drive(T0 + DAY, ROAD));
    setRoadBusy(() => true);
    expect(await roadsOf([b])).toEqual([]); expect(await kept()).toEqual([]);
  });
  test('Coach gets the result and the rule, never the route', async () => {
    const a = await save(drive(T0, ROAD)), b = await save(drive(T0 + DAY, ROAD, { kmh: 70 })), trips = await listTrips();
    const inTrip = await askContext(trips.find((t) => t.id === b)!, trips, null), all = await allDrivesChatPrompt(trips, []);
    expect(inTrip).toMatch(/## Same road, driven again[^\n]*\nTHIS DRIVE \d+ s moving/); expect(all).toMatch(/## Same road/); expect(all).toMatch(/Only the "Same road" lines/);
    expect(await askContext(trips.find((t) => t.id === a)!, trips, null)).not.toMatch(/## Same road/);
    for (const s of [inTrip, all]) { expect(s).not.toMatch(/45\.4|4543\d\d|100\.1|1001\d\d\d/); }
    const sql = zTools(async () => trips).find((t) => t.def.name === 'sql_select')!;
    for (const q of ['SELECT * FROM road_tracks', 'SELECT track AS x FROM "road_tracks"', 'SELECT substr(track, 1, 99) FROM ROAD_TRACKS']) await expect(sql.run({ sql: q })).rejects.toThrow(/Location/);
  });
});
