import * as SQLite from 'expo-sqlite';
import { Sample } from '../telemetry/types';

export type TripSummary = {
  id: number;
  startedAt: number;
  endedAt: number | null;
  distanceKm: number;
  maxSpeed: number;
  avgSpeed: number;
  maxRpm: number;
  maxBoost: number; // kPa
  maxG: number;
  maxLatG: number;
  maxBrakeG: number;
  maxAccelG: number;
  hardScore: number; // 0..100
  samples: number;
};

let dbp: Promise<SQLite.SQLiteDatabase> | null = null;
function db() {
  return (dbp ??= (async () => {
    const d = await SQLite.openDatabaseAsync('zlink.db');
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS trips (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at INTEGER NOT NULL, ended_at INTEGER, summary TEXT
      );
      CREATE TABLE IF NOT EXISTS samples (
        trip_id INTEGER NOT NULL, t INTEGER NOT NULL, data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS samples_trip ON samples(trip_id, t);
    `);
    return d;
  })());
}

export async function createTrip(startedAt: number): Promise<number> {
  const r = await (await db()).runAsync('INSERT INTO trips (started_at) VALUES (?)', startedAt);
  return Number(r.lastInsertRowId);
}

export async function appendSamples(tripId: number, samples: Sample[]) {
  if (!samples.length) return;
  const d = await db();
  await d.withTransactionAsync(async () => {
    for (const s of samples) await d.runAsync('INSERT INTO samples (trip_id, t, data) VALUES (?, ?, ?)', tripId, s.t, JSON.stringify(s));
  });
}

export async function finishTrip(tripId: number, endedAt: number) {
  const samples = await getSamples(tripId);
  const summary = summarize(tripId, samples);
  const d = await db();
  if (summary.distanceKm < 0.05 && samples.length < 20) {
    await deleteTrip(tripId); // ignore accidental tiny trips
    return null;
  }
  await d.runAsync('UPDATE trips SET ended_at = ?, summary = ? WHERE id = ?', endedAt, JSON.stringify(summary), tripId);
  return summary;
}

export async function listTrips(): Promise<TripSummary[]> {
  const rows = await (await db()).getAllAsync<{ id: number; started_at: number; ended_at: number | null; summary: string | null }>(
    'SELECT * FROM trips WHERE summary IS NOT NULL ORDER BY started_at DESC',
  );
  return rows.map((r) => JSON.parse(r.summary!) as TripSummary);
}

export async function getSamples(tripId: number): Promise<Sample[]> {
  const rows = await (await db()).getAllAsync<{ data: string }>('SELECT data FROM samples WHERE trip_id = ? ORDER BY t', tripId);
  return rows.map((r) => JSON.parse(r.data));
}

export async function deleteTrip(tripId: number) {
  const d = await db();
  await d.runAsync('DELETE FROM samples WHERE trip_id = ?', tripId);
  await d.runAsync('DELETE FROM trips WHERE id = ?', tripId);
}

/** Close any trip left open by a crash or the app being killed. */
export async function recoverOpenTrips() {
  const rows = await (await db()).getAllAsync<{ id: number }>('SELECT id FROM trips WHERE summary IS NULL');
  for (const r of rows) {
    const s = await getSamples(r.id);
    await finishTrip(r.id, s.length ? s[s.length - 1].t : Date.now());
  }
}

export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function summarize(id: number, s: Sample[]): TripSummary {
  let dist = 0, maxSpeed = 0, maxRpm = 0, maxBoost = -100, maxG = 0, maxLat = 0, maxBrake = 0, maxAccel = 0, intensitySum = 0;
  for (let i = 0; i < s.length; i++) {
    const x = s[i];
    if (i > 0) dist += ((x.speed + s[i - 1].speed) / 2) * ((x.t - s[i - 1].t) / 3600000); // from car speed: works without GPS
    maxSpeed = Math.max(maxSpeed, x.speed);
    maxRpm = Math.max(maxRpm, x.rpm);
    maxBoost = Math.max(maxBoost, x.boost);
    maxG = Math.max(maxG, x.gTot);
    maxLat = Math.max(maxLat, Math.abs(x.gLat));
    maxBrake = Math.max(maxBrake, -x.gLon);
    maxAccel = Math.max(maxAccel, x.gLon);
    intensitySum += x.intensity * x.intensity;
  }
  const start = s[0]?.t ?? Date.now(), end = s[s.length - 1]?.t ?? start;
  const hours = Math.max(1e-6, (end - start) / 3600000);
  return {
    id, startedAt: start, endedAt: end, distanceKm: dist, maxSpeed, avgSpeed: dist / hours, maxRpm,
    maxBoost: Math.max(0, maxBoost), maxG, maxLatG: maxLat, maxBrakeG: maxBrake, maxAccelG: maxAccel,
    hardScore: s.length ? Math.round(Math.sqrt(intensitySum / s.length) * 100) : 0, samples: s.length,
  };
}
