import * as SQLite from 'expo-sqlite';
import { Sample } from '../telemetry/types';
import { bestRuns, findRuns, RunResult } from '../telemetry/runs';
import { Corner, findCorners } from '../telemetry/corners';
import { ShiftTracker } from '../telemetry/derived';
import { settings } from '../telemetry/settings';
import { boostRetention, BoostRetention, densityAltitudeFt, findPulls, Pull, spoolRamp, SpoolRamp } from '../telemetry/virtualDyno';

export type ShiftLog = { idx: number; from: number; to: number; quality: 'smooth' | 'ok' | 'rough'; mismatchPct: number; slip: boolean; ms?: number };
export type Health = { knockEvents: number; maxKnock: number; minIcEff: number | null; heatSoakSec: number; maxWgdc: number | null; maxSlip: number | null };

export type TripEvent = { kind: 'topSpeed' | 'peakBoost' | 'hardBrake' | 'peakLateral' | 'hardPull'; label: string; idx: number; t: number; value: number };

export type TripSummary = {
  id: number;
  startedAt: number;
  endedAt: number | null;
  mode: string;
  distanceKm: number;
  maxSpeed: number;
  avgSpeed: number;
  maxRpm: number;
  maxBoost: number; // kPa
  maxG: number;
  maxLatG: number;
  maxBrakeG: number;
  maxAccelG: number;
  elevGainM: number;
  elevLossM: number;
  pctBoost: number; // % of time in positive boost
  pctWot: number; // % of time above 75% throttle
  maxOil: number | null;
  maxCoolant: number | null;
  maxCat: number | null; // charge-air / intake temp
  hardScore: number; // 0..100
  shape?: [number, number][]; // ~48 lat/lon points for the list silhouette
  short: boolean; // errand: < 0.5 mi or < 2 min
  samples: number;
  events: TripEvent[];
  runs: RunResult[];
  // added in v0.3 (older trips don't have them)
  shifts?: ShiftLog[];
  corners?: Corner[];
  health?: Health;
  // added in v0.5
  pulls?: Pull[]; // clean 3rd/4th-gear WOT pulls with WHP/torque curves
  boostRetention?: BoostRetention[]; // 2→3 and 3→4 upshifts
  spool?: SpoolRamp | null; // 1,800–2,800 rpm boost ramp (wastegate drift baseline)
  crankMinV?: number | null; // lowest battery voltage while cranking
  ambientC?: number | null;
  densityAltFt?: number | null;
  hrMax?: number | null; hrAvg?: number | null; // from the watch
};

/** Mod / fuel / setup change log. Stamped onto trend charts and used by the drift analyzer. */
export type ModEntry = {
  id: number; at: number;
  kind: 'mod' | 'fuel' | 'setup' | 'service';
  title: string; // "Heat exchanger", "Fill-up", "Tire pressures 34/36"
  octane?: '91' | '93' | 'E30' | 'E85' | string | null; // for fuel entries
  notes?: string | null;
};

export type DynoRun = {
  id: number; tripId: number | null; at: number; gear: number; label: string | null;
  peakWhp: number; peakWhpRpm: number; peakTq: number; peakTqRpm: number;
  densityAltFt: number | null; corrected: boolean;
  curve: { rpm: number; whp: number; tq: number }[];
};

let dbp: Promise<SQLite.SQLiteDatabase> | null = null;
function db() {
  return (dbp ??= (async () => {
    const d = await SQLite.openDatabaseAsync('zlink.db');
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS trips (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at INTEGER NOT NULL, ended_at INTEGER, mode TEXT, short INTEGER DEFAULT 0, summary TEXT
      );
      CREATE INDEX IF NOT EXISTS trips_started ON trips(started_at DESC);
      CREATE TABLE IF NOT EXISTS telemetry_frames (
        trip_id INTEGER NOT NULL, t INTEGER NOT NULL,
        lat REAL, lon REAL, alt REAL, heading REAL,
        speed REAL, rpm REAL, throttle REAL, boost REAL, gear INTEGER,
        glat REAL, glon REAL, intensity REAL,
        extra TEXT
      );
      CREATE INDEX IF NOT EXISTS frames_trip_t ON telemetry_frames(trip_id, t);
    `);
    await migrate(d);
    return d;
  })());
}

/**
 * Schema migrations, tracked with PRAGMA user_version. Each step runs once, in order.
 * v1 (ZLink v0.5): AI debrief cache, density altitude, mods log, watch biometrics, dyno runs.
 */
const MIGRATIONS: string[] = [
  `
  ALTER TABLE trips ADD COLUMN ai_debrief TEXT;
  ALTER TABLE trips ADD COLUMN ai_model TEXT;
  ALTER TABLE trips ADD COLUMN density_altitude REAL;
  CREATE TABLE IF NOT EXISTS mods_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, octane TEXT, notes TEXT
  );
  CREATE INDEX IF NOT EXISTS mods_at ON mods_log(at);
  CREATE TABLE IF NOT EXISTS biometrics (
    trip_id INTEGER, t INTEGER NOT NULL, hr INTEGER NOT NULL, source TEXT
  );
  CREATE INDEX IF NOT EXISTS bio_trip_t ON biometrics(trip_id, t);
  CREATE TABLE IF NOT EXISTS dyno_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER, at INTEGER NOT NULL, gear INTEGER, label TEXT,
    peak_whp REAL, peak_whp_rpm REAL, peak_tq REAL, peak_tq_rpm REAL,
    density_altitude REAL, corrected INTEGER DEFAULT 1, curve TEXT
  );
  `,
];

async function migrate(d: SQLite.SQLiteDatabase) {
  const row = await d.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let v = row?.user_version ?? 0;
  while (v < MIGRATIONS.length) {
    await d.withTransactionAsync(async () => {
      await d.execAsync(MIGRATIONS[v]);
      await d.execAsync(`PRAGMA user_version = ${v + 1}`);
    });
    v++;
  }
}

export async function createTrip(startedAt: number, mode: string): Promise<number> {
  const r = await (await db()).runAsync('INSERT INTO trips (started_at, mode) VALUES (?, ?)', startedAt, mode);
  return Number(r.lastInsertRowId);
}

export async function appendSamples(tripId: number, samples: Sample[]) {
  if (!samples.length) return;
  const d = await db();
  const st = await d.prepareAsync(
    'INSERT INTO telemetry_frames (trip_id,t,lat,lon,alt,heading,speed,rpm,throttle,boost,gear,glat,glon,intensity,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  );
  try {
    await d.withTransactionAsync(async () => {
      for (const s of samples) {
        await st.executeAsync(tripId, s.t, s.lat, s.lon, s.alt, s.heading, s.speed, s.rpm, s.throttle, s.boost, s.gear, s.gLat, s.gLon, s.intensity, JSON.stringify(s.v));
      }
    });
  } finally {
    await st.finalizeAsync();
  }
}

type Row = { t: number; lat: number | null; lon: number | null; alt: number | null; heading: number | null; speed: number; rpm: number; throttle: number; boost: number; gear: number | null; glat: number; glon: number; intensity: number; extra: string };
export async function getSamples(tripId: number): Promise<Sample[]> {
  const rows = await (await db()).getAllAsync<Row>('SELECT * FROM telemetry_frames WHERE trip_id = ? ORDER BY t', tripId);
  return rows.map((r) => ({
    t: r.t, lat: r.lat, lon: r.lon, alt: r.alt, heading: r.heading, speed: r.speed, rpm: r.rpm, throttle: r.throttle, boost: r.boost,
    gear: r.gear, gLat: r.glat, gLon: r.glon, gTot: Math.hypot(r.glat, r.glon), intensity: r.intensity, v: JSON.parse(r.extra || '{}'),
  }));
}

export async function finishTrip(tripId: number, endedAt: number, mode: string) {
  const samples = await getSamples(tripId);
  if (samples.length < 10) { await deleteTrip(tripId); return null; }
  const summary = summarize(tripId, samples, mode);
  const d = await db();
  const bio = await d.getAllAsync<{ hr: number }>('SELECT hr FROM biometrics WHERE trip_id = ?', tripId);
  if (bio.length) { summary.hrMax = Math.max(...bio.map((b) => b.hr)); summary.hrAvg = Math.round(bio.reduce((a, b) => a + b.hr, 0) / bio.length); }
  await d.runAsync('UPDATE trips SET ended_at = ?, short = ?, summary = ?, density_altitude = ? WHERE id = ?', endedAt, summary.short ? 1 : 0, JSON.stringify(summary), summary.densityAltFt ?? null, tripId);
  for (const p of summary.pulls ?? []) {
    await d.runAsync(
      'INSERT INTO dyno_runs (trip_id, at, gear, peak_whp, peak_whp_rpm, peak_tq, peak_tq_rpm, density_altitude, corrected, curve) VALUES (?,?,?,?,?,?,?,?,?,?)',
      tripId, p.t, p.gear, p.peakWhp, p.peakWhpRpm, p.peakTq, p.peakTqRpm, summary.densityAltFt ?? null, p.corrected ? 1 : 0, JSON.stringify(p.curve),
    );
  }
  return summary;
}

// ---- v0.5 tables ----
export async function getDebrief(tripId: number): Promise<{ text: string; model: string } | null> {
  const r = await (await db()).getFirstAsync<{ ai_debrief: string | null; ai_model: string | null }>('SELECT ai_debrief, ai_model FROM trips WHERE id = ?', tripId);
  return r?.ai_debrief ? { text: r.ai_debrief, model: r.ai_model ?? '' } : null;
}
export async function setDebrief(tripId: number, text: string, model: string) {
  await (await db()).runAsync('UPDATE trips SET ai_debrief = ?, ai_model = ? WHERE id = ?', text, model, tripId);
}
export async function addMod(m: Omit<ModEntry, 'id'>) {
  const r = await (await db()).runAsync('INSERT INTO mods_log (at, kind, title, octane, notes) VALUES (?,?,?,?,?)', m.at, m.kind, m.title, m.octane ?? null, m.notes ?? null);
  return Number(r.lastInsertRowId);
}
export async function listMods(): Promise<ModEntry[]> {
  return (await db()).getAllAsync<ModEntry>('SELECT * FROM mods_log ORDER BY at DESC');
}
export async function deleteMod(id: number) { await (await db()).runAsync('DELETE FROM mods_log WHERE id = ?', id); }
export async function appendBiometrics(tripId: number | null, rows: { t: number; hr: number }[], source = 'wear') {
  if (!rows.length) return;
  const d = await db();
  await d.withTransactionAsync(async () => {
    for (const r of rows) await d.runAsync('INSERT INTO biometrics (trip_id, t, hr, source) VALUES (?,?,?,?)', tripId, r.t, r.hr, source);
  });
}
export async function getBiometrics(tripId: number) {
  return (await db()).getAllAsync<{ t: number; hr: number }>('SELECT t, hr FROM biometrics WHERE trip_id = ? ORDER BY t', tripId);
}
export async function listDynoRuns(): Promise<DynoRun[]> {
  const rows = await (await db()).getAllAsync<any>('SELECT * FROM dyno_runs ORDER BY at DESC');
  return rows.map((r) => ({
    id: r.id, tripId: r.trip_id, at: r.at, gear: r.gear, label: r.label, peakWhp: r.peak_whp, peakWhpRpm: r.peak_whp_rpm,
    peakTq: r.peak_tq, peakTqRpm: r.peak_tq_rpm, densityAltFt: r.density_altitude, corrected: !!r.corrected, curve: JSON.parse(r.curve || '[]'),
  }));
}
export async function labelDynoRun(id: number, label: string) { await (await db()).runAsync('UPDATE dyno_runs SET label = ? WHERE id = ?', label, id); }
/** Read-only SQL for "Ask Your Z" tools. Only single SELECT statements are allowed. */
export async function selectRows(sql: string, params: (string | number)[] = []) {
  const q = sql.trim().replace(/;\s*$/, '');
  if (!/^select\b/i.test(q) || q.includes(';')) throw new Error('Only a single SELECT is allowed');
  return (await db()).getAllAsync<Record<string, unknown>>(q, ...params);
}

export async function listTrips(includeShort = true): Promise<TripSummary[]> {
  const rows = await (await db()).getAllAsync<{ summary: string }>(
    `SELECT summary FROM trips WHERE summary IS NOT NULL ${includeShort ? '' : 'AND short = 0'} ORDER BY started_at DESC`,
  );
  return rows.map((r) => JSON.parse(r.summary) as TripSummary);
}

export async function deleteTrip(tripId: number) {
  const d = await db();
  await d.runAsync('DELETE FROM telemetry_frames WHERE trip_id = ?', tripId);
  await d.runAsync('DELETE FROM trips WHERE id = ?', tripId);
}

/** Close any trip left open by a crash or the app being killed. */
export async function recoverOpenTrips() {
  const rows = await (await db()).getAllAsync<{ id: number; mode: string | null }>('SELECT id, mode FROM trips WHERE summary IS NULL');
  for (const r of rows) await finishTrip(r.id, Date.now(), r.mode ?? 'daily');
}

export function summarize(id: number, s: Sample[], mode = 'daily'): TripSummary {
  let dist = 0, boostT = 0, wotT = 0, totalT = 0, gain = 0, loss = 0;
  let altRef: number | null = null;
  let maxOil: number | null = null, maxCool: number | null = null, maxCat: number | null = null;
  const best = { speed: -1, boost: -1e9, brake: -1, lat: -1, pull: -1 };
  const at = { speed: 0, boost: 0, brake: 0, lat: 0, pull: 0 };
  let maxRpm = 0, maxG = 0;
  for (let i = 0; i < s.length; i++) {
    const x = s[i];
    if (i > 0) {
      const dt = (x.t - s[i - 1].t) / 1000;
      if (dt > 0 && dt < 5) {
        dist += (((x.speed + s[i - 1].speed) / 2) * dt) / 3600;
        totalT += dt;
        if (x.boost > 3) boostT += dt;
        if (x.throttle > 75) wotT += dt;
      }
    }
    if (x.alt != null) {
      // 3 m hysteresis so GPS altitude noise doesn't count as climbing
      if (altRef == null) altRef = x.alt;
      else if (x.alt - altRef > 3) { gain += x.alt - altRef; altRef = x.alt; }
      else if (altRef - x.alt > 3) { loss += altRef - x.alt; altRef = x.alt; }
    }
    if (x.v.oil != null) maxOil = Math.max(maxOil ?? -99, x.v.oil);
    if (x.v.coolant != null) maxCool = Math.max(maxCool ?? -99, x.v.coolant);
    if (x.v.iat != null) maxCat = Math.max(maxCat ?? -99, x.v.iat);
    maxRpm = Math.max(maxRpm, x.rpm);
    maxG = Math.max(maxG, x.gTot);
    if (x.speed > best.speed) { best.speed = x.speed; at.speed = i; }
    if (x.boost > best.boost) { best.boost = x.boost; at.boost = i; }
    if (-x.gLon > best.brake) { best.brake = -x.gLon; at.brake = i; }
    if (Math.abs(x.gLat) > best.lat) { best.lat = Math.abs(x.gLat); at.lat = i; }
    if (x.gLon > best.pull) { best.pull = x.gLon; at.pull = i; }
  }
  const start = s[0]?.t ?? Date.now(), end = s[s.length - 1]?.t ?? start;
  const hours = Math.max(1e-6, (end - start) / 3600000);
  // v0.5 extras
  const med = (k: string) => { const a = s.map((x) => x.v[k]).filter((x): x is number => x != null).sort((p, q) => p - q); return a.length ? a[a.length >> 1] : null; };
  const ambientC = med('ambient'), baro = med('baro');
  let crankMinV: number | null = null;
  for (const x of s) { if (x.rpm > 500) break; if (x.v.battery != null) crankMinV = Math.min(crankMinV ?? 99, x.v.battery); }
  const ev = (kind: TripEvent['kind'], label: string, idx: number, value: number): TripEvent => ({ kind, label, idx, t: s[idx]?.t ?? start, value });
  const events = s.length ? [
    ev('topSpeed', 'Top speed', at.speed, best.speed),
    ev('peakBoost', 'Peak boost', at.boost, best.boost),
    ev('hardBrake', 'Hardest braking', at.brake, best.brake),
    ev('peakLateral', 'Peak cornering', at.lat, best.lat),
    ev('hardPull', 'Hardest pull', at.pull, best.pull),
  ].sort((a, b) => a.idx - b.idx) : [];
  return {
    id, startedAt: start, endedAt: end, mode, distanceKm: dist, maxSpeed: Math.max(0, best.speed), avgSpeed: dist / hours, maxRpm,
    maxBoost: Math.max(0, best.boost), maxG, maxLatG: Math.max(0, best.lat), maxBrakeG: Math.max(0, best.brake), maxAccelG: Math.max(0, best.pull),
    elevGainM: gain, elevLossM: loss, pctBoost: totalT ? (boostT / totalT) * 100 : 0, pctWot: totalT ? (wotT / totalT) * 100 : 0,
    maxOil, maxCoolant: maxCool, maxCat,
    hardScore: pushScore(s),
    shape: routeShape(s),
    shifts: shiftLog(s, mode), corners: findCorners(s), health: health(s),
    pulls: findPulls(s, settings(), baro, ambientC), boostRetention: boostRetention(s), spool: spoolRamp(s), crankMinV, ambientC,
    densityAltFt: baro != null && ambientC != null ? Math.round(densityAltitudeFt(baro, ambientC)) : null,
    short: dist < 0.8047 || end - start < 120000, samples: s.length, events, runs: bestRuns(findRuns(s)),
  };
}

/** Push score 0..100: blends average intensity with the 90th percentile so short bursts still count. */
function pushScore(s: Sample[]) {
  if (!s.length) return 0;
  const v = s.map((x) => x.intensity || 0);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const p90 = [...v].sort((a, b) => a - b)[Math.floor(v.length * 0.9)] ?? 0;
  return Math.round(Math.min(1, 0.45 * mean + 0.75 * p90) * 100);
}

function routeShape(s: Sample[], n = 48): [number, number][] {
  const pts = s.filter((x) => x.lat != null && x.lon != null && (x.lat !== 0 || x.lon !== 0));
  if (pts.length < 2) return [];
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) { const x = pts[Math.floor((i / (n - 1)) * (pts.length - 1))]; out.push([+(x.lat ?? 0).toFixed(5), +(x.lon ?? 0).toFixed(5)]); }
  return out;
}

function shiftLog(s: Sample[], mode: string): ShiftLog[] {
  const tr = new ShiftTracker(), set = settings(), out: ShiftLog[] = [];
  s.forEach((x, idx) => {
    const e = tr.feed(x, set, mode);
    if (e) out.push({ idx, from: e.from, to: e.to, quality: e.quality, mismatchPct: Math.round(e.mismatchPct * 10) / 10, slip: e.slip, ms: e.durationMs });
  });
  return out;
}

function health(s: Sample[]): Health {
  let knockEvents = 0, maxKnock = 0, minIc: number | null = null, soak = 0, maxW: number | null = null, maxSlip: number | null = null, inKnock = false;
  const hot = settings().catHotC;
  for (let i = 0; i < s.length; i++) {
    const v = s[i].v, dt = i ? (s[i].t - s[i - 1].t) / 1000 : 0;
    const k = v.knockRet ?? 0;
    if (k >= 2 && !inKnock) knockEvents++;
    inKnock = k >= 2;
    maxKnock = Math.max(maxKnock, k);
    if (v.icEff != null && s[i].boost > 40) minIc = Math.min(minIc ?? 100, v.icEff);
    const cat = v.cact ?? v.iat;
    if (cat != null && cat > hot && dt < 5) soak += dt;
    if (v.wgdc != null) maxW = Math.max(maxW ?? 0, v.wgdc);
    if (v.slip != null && s[i].speed < 60) maxSlip = Math.max(maxSlip ?? 0, v.slip);
  }
  return { knockEvents, maxKnock, minIcEff: minIc, heatSoakSec: Math.round(soak), maxWgdc: maxW, maxSlip };
}
