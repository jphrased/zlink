import { mergeDebrief, WatchEvent } from '../ai/debriefMerger';
import * as SQLite from 'expo-sqlite';
import type { FreezeFrame } from '../obd/elm327';
import { Sample } from '../telemetry/types';
import { settings } from '../telemetry/settings';
import { captureVehicleSetup, type VehicleSetupSnapshot } from '../../packages/telemetry-core/src/domain/vehicle/setup';
import type { HabitCell } from '../telemetry/shiftCoach';
import { labeledToPull, pullMetrics } from '../telemetry/abtest';
import { tripBaseline } from '../telemetry/baseline';
import { findPulls } from '../telemetry/virtualDyno';
import { airPressure } from '../../packages/telemetry-core/src/crossCheck';
import { cleanRecorded, MAX_REAL_G } from '../../packages/telemetry-core/src/recorded';
import { analyzeTrip, buildMoments as analyzeMoments, bookmarkMoments, gripContext } from '../telemetry/tripAnalyzer';
import type { TripSummary, Moment, EngineerInsight, Weather, SaveGap } from '../telemetry/tripModels';
export { gripContext, crankMinimum } from '../telemetry/tripAnalyzer';

// Compatibility surface for existing screens and callers; domain records no longer live in persistence.
export type { ShiftLog, Health, TripEvent, TripSummary, FocusChannel, Moment, EngineerInsight, Weather, GripContext, SaveGap } from '../telemetry/tripModels';

/** Mod / fuel / setup change log. Stamped onto trend charts and used by the drift analyzer. */
export type ModEntry = {
  id: number; at: number;
  kind: 'mod' | 'fuel' | 'setup' | 'service';
  title: string; // "Heat exchanger", "Fill-up", "Tire pressures 34/36"
  octane?: '91' | '93' | 'E30' | 'E85' | string | null; // for fuel entries (label)
  aki?: number | null; // v0.8: octane (AKI) and ethanol % stored separately
  ethanol_pct?: number | null;
  notes?: string | null;
};

export type DynoRun = {
  id: number; tripId: number | null; at: number; gear: number; label: string | null;
  peakWhp: number; peakWhpRpm: number; peakTq: number; peakTqRpm: number;
  densityAltFt: number | null; corrected: boolean;
  curve: { rpm: number; whp: number; tq: number }[];
};

/**
 * Every write transaction, one at a time. Stopping a drive starts three at once (heart rate, shift habits, the last
 * samples), and two connections writing together fail at once with "database is locked": three of the five drives of
 * Dec 27-28 were left unfinished that way until the app was opened again. Don't start one inside another.
 */
let writing: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const p = writing.then(run);
  writing = p.catch(() => undefined);
  return p;
}
function writeTxn(d: SQLite.SQLiteDatabase, run: (txn: SQLite.SQLiteDatabase) => Promise<void>): Promise<void> {
  return inTurn(() => d.withExclusiveTransactionAsync(async (txn) => {
    await txn.execAsync('PRAGMA busy_timeout = 4000'); // its own connection: wait for a single write elsewhere, too
    await run(txn);
  }));
}

let dbp: Promise<SQLite.SQLiteDatabase> | null = null;
function db() {
  return (dbp ??= (async () => {
    const d = await SQLite.openDatabaseAsync('zlink.db');
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 4000;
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
    // Single writes take their turn too. They used to go straight in, and one that met a long transaction gave up after
    // 4 s: a drive of Jan 1 was "not finished: database is locked" until the retry.
    const write = d.runAsync.bind(d) as (...a: unknown[]) => Promise<SQLite.SQLiteRunResult>;
    d.runAsync = ((...a: unknown[]) => inTurn(() => write(...a))) as typeof d.runAsync;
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
  // v2 (ZLink v0.6): weather, structured insights, learned shift habits
  `
  ALTER TABLE trips ADD COLUMN weather_json TEXT;
  ALTER TABLE trips ADD COLUMN ai_insights TEXT;
  CREATE TABLE IF NOT EXISTS shift_habits (
    key TEXT PRIMARY KEY, gear INTEGER NOT NULL, thr_bucket INTEGER NOT NULL, grade_bucket INTEGER NOT NULL,
    n INTEGER NOT NULL, mean_rpm REAL NOT NULL, m2 REAL NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT);
  `,
  // v3: bookmarks dropped from the watch button during a drive
  `
  CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id INTEGER NOT NULL, t INTEGER NOT NULL, note TEXT
  );
  CREATE INDEX IF NOT EXISTS bookmarks_trip ON bookmarks(trip_id, t);
  `,
  // v4: watch / phone-only driver events (wrist shifts, phone-detected shifts, shifter rest, launches)
  `
  CREATE TABLE IF NOT EXISTS watch_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id INTEGER NOT NULL, t INTEGER NOT NULL, kind TEXT NOT NULL, ms REAL, score REAL
  );
  CREATE INDEX IF NOT EXISTS watch_events_trip ON watch_events(trip_id, t);
  `,
  // v5 (v0.7): diagnostic case history; confirm / dismiss tags on wrist-vs-OBD shift disagreements
  `
  CREATE TABLE IF NOT EXISTS dtc_cases (
    code TEXT PRIMARY KEY, status TEXT, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
    seen_count INTEGER NOT NULL DEFAULT 1, trip_ids TEXT, freeze TEXT, note TEXT, cleared_at INTEGER
  );
  ALTER TABLE watch_events ADD COLUMN review TEXT;
  `,
  // v6 (v0.8): trip start/end reasons, fuel octane + ethanol, service planner, labeled pulls,
  // discarded runs, factory-gauge sensor checks, emissions-readiness timeline
  `
  ALTER TABLE trips ADD COLUMN start_reason TEXT;
  ALTER TABLE trips ADD COLUMN end_reason TEXT;
  ALTER TABLE mods_log ADD COLUMN aki REAL;
  ALTER TABLE mods_log ADD COLUMN ethanol_pct REAL;
  CREATE TABLE IF NOT EXISTS service_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, odo_mi REAL, item TEXT NOT NULL, action TEXT NOT NULL,
    value REAL, oil_spec TEXT, oil_used TEXT, notes TEXT
  );
  CREATE INDEX IF NOT EXISTS service_item_at ON service_log(item, at);
  CREATE TABLE IF NOT EXISTS labeled_pulls (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id INTEGER, t0 INTEGER NOT NULL, t1 INTEGER NOT NULL, kind TEXT, run_name TEXT,
    label TEXT, mod_id INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS discarded_runs (trip_id INTEGER, t INTEGER NOT NULL, run_name TEXT);
  CREATE TABLE IF NOT EXISTS sensor_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, channel TEXT NOT NULL, zlink_value REAL, gauge_value REAL,
    unit TEXT, source TEXT, verdict TEXT, note TEXT
  );
  CREATE TABLE IF NOT EXISTS readiness_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, trip_id INTEGER, mil INTEGER, dtc_count INTEGER, monitors TEXT, note TEXT
  );
  `,
  // v7 (v0.9): Google Drive trip inbox. Every trip gets a stable UUID; the manifest remembers which revision of which
  // trip went to Drive (and its SHA-256), so nothing is uploaded twice and edits go up as a new revision of the same file.
  // Mode 22 captures are kept (raw bytes + reference PIDs) for ZLink Studio's Mode 22 Lab (synced only when opted in).
  `
  ALTER TABLE trips ADD COLUMN uuid TEXT;
  CREATE TABLE IF NOT EXISTS sync_manifest (
    trip_id INTEGER PRIMARY KEY, uuid TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, sha256 TEXT,
    uploaded_rev INTEGER, uploaded_sha TEXT, drive_file_id TEXT, status TEXT, error TEXT, queued_at INTEGER, uploaded_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS sync_docs (name TEXT PRIMARY KEY, sha256 TEXT, uploaded_sha TEXT, drive_file_id TEXT, queued_at INTEGER, uploaded_at INTEGER);
  CREATE TABLE IF NOT EXISTS hex_captures (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, trip_id INTEGER, header TEXT, did INTEGER, json TEXT NOT NULL);
  `,
  // v8: a reply pasted back from the owner's own Claude / Gemini app ("Paste Debrief"). Kept apart from the
  // in-app debrief so regenerating one never overwrites the other.
  `
  ALTER TABLE trips ADD COLUMN ai_chat TEXT;
  ALTER TABLE trips ADD COLUMN ai_chat_at INTEGER;
  `,
  // v9: drive black box (OBD failures, raw adapter snapshots, link events, driver "mark issue" presses), as JSON.
  // Channel health (rates, gaps, stalls, spikes) is not stored: it's recomputed from the samples when read.
  `
  ALTER TABLE trips ADD COLUMN diagnostics TEXT;
  `,
  // v10: preserve the configured analysis inputs of each newly recorded trip.
  `ALTER TABLE trips ADD COLUMN vehicle_setup_json TEXT;`,
  // v11: reliable batch identity and stable watch import identity (v10 remains intact).
  `
  CREATE TABLE IF NOT EXISTS frame_batches (trip_id INTEGER NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY(trip_id,seq));
  ALTER TABLE trips ADD COLUMN import_key TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS trips_import_key ON trips(import_key) WHERE import_key IS NOT NULL;
  ALTER TABLE trips ADD COLUMN drive_pending INTEGER;
  `,
  // v12: Engine Health log. stamp = what was captured during the drive (barometer, codes, tag); record = the analysed trip.
  // The learned baseline is one JSON row in app_meta ('engine_health'), rebuilt from the records when marked dirty.
  `
  CREATE TABLE IF NOT EXISTS engine_health_trips (trip_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, stamp TEXT, record TEXT);
  CREATE INDEX IF NOT EXISTS engine_health_at ON engine_health_trips(at);
  `,
  // v13: Driver DNA. One small record per drive (its clean shifts), worked out from the samples; the trip itself is not touched.
  `
  CREATE TABLE IF NOT EXISTS driver_dna_trips (trip_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, record TEXT NOT NULL);
  `,
  // v14: each drive's route as sparse points, to recognise a road driven before (telemetry/sameRoad.ts). Not in Drive sync, exports or AI texts.
  `
  CREATE TABLE IF NOT EXISTS road_tracks (trip_id INTEGER PRIMARY KEY, track TEXT NOT NULL);
  `,
  // v15: the two long drives of Jan 1 go to Drive once more, now with the small copy (driveSync.ts). 2 = send even if unchanged.
  `UPDATE trips SET drive_pending = 2 WHERE started_at >= 1798779600000 AND ended_at - started_at > 3600000 AND summary IS NOT NULL;`,
];

export type TripStartReason = 'manual_rec' | 'engine_start' | 'speed_threshold' | 'car_bt_connect' | 'watch_solo';
export type TripEndReason = 'manual_stop' | 'engine_off' | 'park_timeout' | 'bt_disconnect' | 'disconnect' | 'crash_recovery' | 'watch_solo';
export async function setTripReason(tripId: number, which: 'start' | 'end', reason: string) {
  await (await db()).runAsync(`UPDATE trips SET ${which === 'start' ? 'start_reason' : 'end_reason'} = ? WHERE id = ?`, reason, tripId);
}

export async function addWatchEvent(tripId: number, t: number, kind: string, ms: number | null = null, score: number | null = null) {
  const d = await db();
  await d.runAsync('INSERT INTO watch_events (trip_id, t, kind, ms, score) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM watch_events WHERE trip_id=? AND t=? AND kind=? AND ms IS ? AND score IS ?)', tripId, t, kind, ms, score, tripId, t, kind, ms, score);
}

export async function addBookmark(tripId: number, t: number) {
  const d = await db();
  await d.runAsync('INSERT INTO bookmarks (trip_id, t) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE trip_id=? AND t=?)', tripId, t, tripId, t);
}

/** Driver bookmark times for one trip, oldest first (the same order bookmarkMoments numbers them bm-1, bm-2…). */
export async function getBookmarks(tripId: number): Promise<number[]> {
  const rows = await (await db()).getAllAsync<{ t: number }>('SELECT t FROM bookmarks WHERE trip_id = ? ORDER BY t', tripId).catch(() => []);
  return rows.map((r) => r.t);
}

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
  // A watch-only import is historical; the phone's current setup is not proof of its setup at recording.
  const setup = mode === 'watch' ? null : JSON.stringify(captureVehicleSetup(settings()));
  const r = await (await db()).runAsync('INSERT INTO trips (started_at, mode, vehicle_setup_json) VALUES (?, ?, ?)', startedAt, mode, setup);
  return Number(r.lastInsertRowId);
}

export async function getVehicleSetupSnapshot(tripId: number): Promise<VehicleSetupSnapshot | null> {
  const row = await (await db()).getFirstAsync<{ vehicle_setup_json: string | null }>('SELECT vehicle_setup_json FROM trips WHERE id = ?', tripId);
  if (!row?.vehicle_setup_json) return null;
  try {
    const s = JSON.parse(row.vehicle_setup_json) as VehicleSetupSnapshot;
    if ((s.transmission !== 'MT' && s.transmission !== 'AT') || ![s.tireCircM, s.curbKg, s.driverKg, s.cdA, s.catHotC, s.blipMinKmh].every(Number.isFinite)) return null;
    return captureVehicleSetup(s);
  } catch { return null; }
}

async function insertFrames(d: SQLite.SQLiteDatabase, tripId: number, samples: Sample[]) {
  const st = await d.prepareAsync(
    'INSERT INTO telemetry_frames (trip_id,t,lat,lon,alt,heading,speed,rpm,throttle,boost,gear,glat,glon,intensity,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  );
  try {
    for (const s of samples) await st.executeAsync(tripId, s.t, s.lat, s.lon, s.alt, s.heading, s.speed, s.rpm, s.throttle, s.boost, s.gear, s.gLat, s.gLon, s.intensity, JSON.stringify(s.fresh ? { ...s.v, _f: s.fresh.join(',') } : s.v));
  } finally { await st.finalizeAsync(); }
}

export async function appendSamples(tripId: number, samples: Sample[], seq?: number) {
  if (!samples.length) return;
  const d = await db();
  await writeTxn(d, async txn => {
    if (seq != null && !(await txn.runAsync('INSERT OR IGNORE INTO frame_batches (trip_id,seq) VALUES (?,?)', tripId, seq)).changes) return;
    await insertFrames(txn, tripId, samples);
  });
}

export type ImportRecord = {
  key: string; startedAt: number; mode: string; startReason: string; endReason: string;
  samples: Sample[]; hr: { t: number; hr: number }[]; bookmarks: number[];
  events: { t: number; kind: string; ms?: number | null; score?: number | null }[];
};
export async function tripByImportKey(key: string) {
  return (await db()).getFirstAsync<{ id: number; summary: string | null }>('SELECT id, summary FROM trips WHERE import_key = ?', key);
}
/** One exclusive transaction owns the import; a stable unique key makes redelivery safe. */
export async function importRecording(r: ImportRecord): Promise<{ id: number; existed: boolean }> {
  const d = await db();
  let result: { id: number; existed: boolean } | null = null;
  await writeTxn(d, async txn => {
    const prev = await txn.getFirstAsync<{ id: number }>('SELECT id FROM trips WHERE import_key = ?', r.key);
    if (prev) { result = { id: prev.id, existed: true }; return; }
    const t = await txn.runAsync('INSERT INTO trips (started_at, mode, start_reason, end_reason, import_key) VALUES (?, ?, ?, ?, ?)', r.startedAt, r.mode, r.startReason, r.endReason, r.key);
    const id = Number(t.lastInsertRowId);
    await insertFrames(txn, id, r.samples);
    for (const h of r.hr) await txn.runAsync('INSERT INTO biometrics (trip_id,t,hr,source) VALUES (?,?,?,?)', id, h.t, h.hr, 'wear');
    for (const b of r.bookmarks) await txn.runAsync('INSERT INTO bookmarks (trip_id,t) VALUES (?,?)', id, b);
    for (const e of r.events) await txn.runAsync('INSERT INTO watch_events (trip_id,t,kind,ms,score) VALUES (?,?,?,?,?)', id, e.t, e.kind, e.ms ?? null, e.score ?? null);
    result = { id, existed: false };
  });
  if (!result) throw new Error('Import transaction did not produce a trip');
  return result;
}

export async function tripsPendingDrive(again = false) {
  const rows = await (await db()).getAllAsync<{id:number}>(`SELECT id FROM trips WHERE drive_pending ${again ? '= 2' : '>= 1'} AND summary IS NOT NULL ORDER BY started_at`);
  return rows.map(r => r.id);
}
export async function clearDrivePending(id: number) {
  await (await db()).runAsync('UPDATE trips SET drive_pending = NULL WHERE id = ?', id);
}

type Row = { t: number; lat: number | null; lon: number | null; alt: number | null; heading: number | null; speed: number; rpm: number; throttle: number; boost: number; gear: number | null; glat: number; glon: number; intensity: number; extra: string };
export async function getSamples(tripId: number): Promise<Sample[]> {
  const rows = await (await db()).getAllAsync<Row>('SELECT * FROM telemetry_frames WHERE trip_id = ? ORDER BY t', tripId);
  return cleanRecorded(rows.map((r) => {
    const v = JSON.parse(r.extra || '{}');
    // v0.9: which PIDs had a NEW reading at this sample (slow PIDs repeat between polls); older trips don't have it
    const f = v._f;
    if (f !== undefined) delete v._f;
    return {
      t: r.t, lat: r.lat, lon: r.lon, alt: r.alt, heading: r.heading, speed: r.speed, rpm: r.rpm, throttle: r.throttle, boost: r.boost,
      gear: r.gear, gLat: r.glat, gLon: r.glon, gTot: Math.hypot(r.glat, r.glon), intensity: r.intensity, v,
      ...(typeof f === 'string' ? { fresh: f ? f.split(',') : [] } : {}),
    };
  }));
}

/** Raised when the rules behind saved trip numbers change; trips below it are worked out again once (telemetry/recheckTrips.ts). */
export const NUMBERS_VERSION = 3;
/** The part of a summary that the 2026-12-25 rules change: G, shifts, wheel slip, knock and drag runs (1); speed rounding (2); cornering from a loose phone (3). */
const RECHECKED = ['distanceKm', 'maxSpeed', 'avgSpeed', 'maxG', 'maxLatG', 'maxBrakeG', 'maxAccelG', 'hardScore', 'events', 'shifts', 'corners', 'health', 'runs', 'moments'] as const;

/** Runs you discarded in Drag mode don't count. */
async function keptRuns(tripId: number, runs: TripSummary['runs']) {
  const disc = await (await db()).getAllAsync<{ t: number; run_name: string }>('SELECT t, run_name FROM discarded_runs WHERE trip_id = ?', tripId).catch(() => []);
  return runs.filter((r) => !disc.some((x) => Math.abs(x.t - r.t) < 1500 && x.run_name === r.kind));
}

/** Drives through the adapter whose saved numbers come from older rules, newest first. */
export async function tripsToRecheck(): Promise<number[]> {
  const rows = await (await db()).getAllAsync<{ id: number }>(`SELECT id FROM trips WHERE summary IS NOT NULL
    AND COALESCE(json_extract(summary, '$.source'), 'obd') = 'obd' AND COALESCE(json_extract(summary, '$.numbersV'), 0) < ${NUMBERS_VERSION} ORDER BY started_at DESC`);
  return rows.map((r) => r.id);
}

/** Drives whose saved peak G no car can pull (Dec 19: 4.99 g), whatever recorded them. The recording itself is cleaned when read. */
export async function tripsWithImpossibleG(): Promise<number[]> {
  const rows = await (await db()).getAllAsync<{ id: number }>(`SELECT id FROM trips WHERE summary IS NOT NULL
    AND COALESCE(json_extract(summary, '$.source'), 'obd') <> 'sim' AND json_extract(summary, '$.maxG') > ${MAX_REAL_G}`);
  return rows.map((r) => r.id);
}

/** Work out RECHECKED again from the recording. Everything else in the summary, and the recording itself, stays as it is. */
export async function recheckTrip(tripId: number): Promise<'changed' | 'same' | 'skipped'> {
  const d = await db();
  const row = await d.getFirstAsync<{ summary: string | null; mode: string | null; ended_at: number | null; short: number | null }>('SELECT summary, mode, ended_at, short FROM trips WHERE id = ?', tripId);
  if (!row?.summary) return 'skipped';
  const samples = await getSamples(tripId);
  if (samples.length < 10) return 'skipped';
  const was = JSON.parse(row.summary) as TripSummary, set = { ...settings(), ...(await getVehicleSetupSnapshot(tripId)) };
  const now = analyzeTrip(tripId, samples, row.mode ?? was.mode, set, row.ended_at ?? was.startedAt);
  now.runs = await keptRuns(tripId, now.runs);
  // moments also describe the pulls, which keep their weather-corrected numbers
  const next: TripSummary = { ...was, ...Object.fromEntries(RECHECKED.filter((k) => k !== 'moments').map((k) => [k, now[k]])) };
  next.moments = [...buildMoments(samples, next, set.catHotC), ...(was.moments ?? []).filter((m) => m.category === 'bookmark')];
  const changed = RECHECKED.some((k) => JSON.stringify(was[k]) !== JSON.stringify(next[k]));
  next.numbersV = NUMBERS_VERSION;
  // only over the summary that was read: a shift review or trip edit made meanwhile wins, and the trip is tried again next time
  const w = await d.runAsync(`UPDATE trips SET summary = ?${changed && !row.short ? ', drive_pending = 1' : ''} WHERE id = ? AND summary = ?`, JSON.stringify(next), tripId, row.summary);
  return w.changes ? (changed ? 'changed' : 'same') : 'skipped';
}

export async function finishTrip(tripId: number, endedAt: number, mode: string, source?: 'obd' | 'phone' | 'sim' | 'watch', extra: { restingV?: number | null; saveGaps?: SaveGap[] } = {}) {
  const d = await db();
  const existing = await d.getFirstAsync<{ summary: string | null }>('SELECT summary FROM trips WHERE id = ?', tripId);
  if (!existing) return null;
  // A retry must not duplicate dyno rows or discard labels earned after the first commit.
  if (existing.summary != null) return JSON.parse(existing.summary) as TripSummary;
  const samples = await getSamples(tripId);
  if (samples.length < 10) { await deleteTrip(tripId); return null; }
  const snapshot = await getVehicleSetupSnapshot(tripId);
  const analysisSettings = { ...settings(), ...snapshot };
  const summary = analyzeTrip(tripId, samples, mode, analysisSettings, endedAt);
  summary.source = source ?? (mode === 'watch' ? 'watch' : samples.some((x) => x.rpm > 0) ? 'obd' : 'phone');
  const w = await d.getFirstAsync<{ weather_json: string | null; start_reason: string | null; end_reason: string | null }>('SELECT weather_json, start_reason, end_reason FROM trips WHERE id = ?', tripId);
  summary.startReason = w?.start_reason ?? (mode === 'watch' ? 'watch_solo' : null);
  summary.endReason = w?.end_reason ?? (mode === 'watch' ? 'watch_solo' : 'crash_recovery');
  if (w?.weather_json) {
    summary.weather = JSON.parse(w.weather_json) as Weather;
    summary.densityAltFt = Math.round(summary.weather.densityAltFt);
    // the car's outside sensor soaks up engine heat and lags (Dec 24: 21 to 3 °C within one drive): the weather service wins
    if (Number.isFinite(summary.weather.tempC)) summary.ambientC = summary.weather.tempC;
    summary.grip = gripContext(summary.weather, summary.ambientC ?? null);
    // humidity-aware SAE correction for the dyno (the car's baro is preferred, the weather's temperature)
    const wx = summary.weather;
    const baros = samples.map((x) => airPressure(x.v)).filter((x): x is number => x != null).sort((p, q) => p - q);
    const baro = baros.length ? baros[baros.length >> 1] : wx.pressureHpa / 10;
    summary.pulls = findPulls(samples, analysisSettings, baro, summary.ambientC ?? wx.tempC, wx.dewC);
    summary.moments = buildMoments(samples, summary, analysisSettings.catHotC);
  }
  const bms = await d.getAllAsync<{ t: number }>('SELECT t FROM bookmarks WHERE trip_id = ? ORDER BY t', tripId).catch(() => []);
  if (bms.length) summary.moments = [...(summary.moments ?? []), ...bookmarkMoments(samples, bms.map((b) => b.t))];
  const evs = await d.getAllAsync<WatchEvent>('SELECT t, kind, ms, score FROM watch_events WHERE trip_id = ? ORDER BY t', tripId).catch(() => [] as WatchEvent[]);
  const hrRows = await d.getAllAsync<{ t: number; hr: number }>('SELECT t, hr FROM biometrics WHERE trip_id = ? ORDER BY t', tripId).catch(() => []);
  summary.merged = mergeDebrief(samples, summary, hrRows, bms.map((b) => b.t), evs);
  summary.pullAB = (summary.pulls ?? []).map((p) => pullMetrics(tripId, samples, p, summary.ambientC ?? null));
  // v0.8: pulls you saved from Drag mode ("Save as labeled pull") feed the A/B test with their label
  const lps = await d.getAllAsync<{ t0: number; t1: number; label: string }>('SELECT t0, t1, label FROM labeled_pulls WHERE trip_id = ?', tripId).catch(() => []);
  for (const lp of lps) {
    const hit = summary.pullAB.find((x) => x.t >= lp.t0 - 2000 && x.t <= lp.t1);
    if (hit) { hit.label = lp.label; continue; }
    const p = labeledToPull(samples, lp.t0, lp.t1);
    if (p) summary.pullAB.push({ ...pullMetrics(tripId, samples, p, summary.ambientC ?? null), label: lp.label });
  }
  // v0.8: runs you discarded in Drag mode don't count
  summary.runs = await keptRuns(tripId, summary.runs);
  summary.numbersV = NUMBERS_VERSION;
  if (extra.saveGaps?.length) summary.saveGaps = extra.saveGaps;
  if (extra.restingV != null) summary.restingV = extra.restingV;
  summary.chargeV = (() => { const v = samples.filter((x) => x.rpm > 1500 && x.speed > 5 && x.v.voltage != null).map((x) => x.v.voltage).sort((a, b) => a - b); return v.length ? Math.round(v[v.length >> 1] * 100) / 100 : null; })();
  summary.baseline = tripBaseline(samples, summary);
  const bio = await d.getAllAsync<{ hr: number }>('SELECT hr FROM biometrics WHERE trip_id = ?', tripId);
  if (bio.length) { summary.hrMax = Math.max(...bio.map((b) => b.hr)); summary.hrAvg = Math.round(bio.reduce((a, b) => a + b.hr, 0) / bio.length); }
  // Commit finalization and its dependent dyno rows together; a failed insert must not leave a closed trip behind.
  let result: TripSummary | null = summary;
  await writeTxn(d, async txn => {
    const updated = await txn.runAsync('UPDATE trips SET ended_at = ?, short = ?, summary = ?, density_altitude = ?, mode = ?, drive_pending = ? WHERE id = ? AND summary IS NULL', endedAt, summary.short ? 1 : 0, JSON.stringify(summary), summary.densityAltFt ?? null, mode, summary.short ? null : 1, tripId);
    if (!updated.changes) {
      const current = await txn.getFirstAsync<{ summary: string | null }>('SELECT summary FROM trips WHERE id = ?', tripId);
      result = current?.summary ? JSON.parse(current.summary) as TripSummary : null;
      return;
    }
    for (const p of summary.pulls ?? []) {
      await txn.runAsync(
        'INSERT INTO dyno_runs (trip_id, at, gear, peak_whp, peak_whp_rpm, peak_tq, peak_tq_rpm, density_altitude, corrected, curve) VALUES (?,?,?,?,?,?,?,?,?,?)',
        tripId, p.t, p.gear, p.peakWhp, p.peakWhpRpm, p.peakTq, p.peakTqRpm, summary.densityAltFt ?? null, p.corrected ? 1 : 0, JSON.stringify(p.curve),
      );
    }
  });
  return result;
}

// ---- v0.6 ----
export async function setTripWeather(tripId: number, w: Weather) {
  await (await db()).runAsync('UPDATE trips SET weather_json = ? WHERE id = ?', JSON.stringify(w), tripId);
}
export async function getInsights(tripId: number): Promise<{ insights: EngineerInsight[]; model: string } | null> {
  const r = await (await db()).getFirstAsync<{ ai_insights: string | null; ai_model: string | null }>('SELECT ai_insights, ai_model FROM trips WHERE id = ?', tripId);
  return r?.ai_insights ? { insights: JSON.parse(r.ai_insights), model: r.ai_model ?? '' } : null;
}
export async function setInsights(tripId: number, insights: EngineerInsight[], model: string) {
  await (await db()).runAsync('UPDATE trips SET ai_insights = ?, ai_model = ? WHERE id = ?', JSON.stringify(insights), model, tripId);
}
export async function loadHabits(): Promise<{ cells: HabitCell[]; trips: number }> {
  const d = await db();
  const rows = await d.getAllAsync<any>('SELECT * FROM shift_habits');
  const t = await d.getFirstAsync<{ value: string }>("SELECT value FROM app_meta WHERE key = 'habit_trips'");
  return {
    cells: rows.map((r) => ({ key: r.key, gear: r.gear, thr: r.thr_bucket, grade: r.grade_bucket, n: r.n, mean: r.mean_rpm, m2: r.m2, updatedAt: r.updated_at })),
    trips: t ? Number(t.value) : 0,
  };
}
export async function saveHabits(cells: HabitCell[], trips: number) {
  const d = await db();
  await writeTxn(d, async txn => {
    for (const c of cells) {
      await txn.runAsync('INSERT OR REPLACE INTO shift_habits (key, gear, thr_bucket, grade_bucket, n, mean_rpm, m2, updated_at) VALUES (?,?,?,?,?,?,?,?)', c.key, c.gear, c.thr, c.grade, c.n, c.mean, c.m2, c.updatedAt);
    }
    await txn.runAsync("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('habit_trips', ?)", String(trips));
  });
}

// ---- v0.5 tables ----
export async function getDebrief(tripId: number): Promise<{ text: string; model: string } | null> {
  const r = await (await db()).getFirstAsync<{ ai_debrief: string | null; ai_model: string | null }>('SELECT ai_debrief, ai_model FROM trips WHERE id = ?', tripId);
  return r?.ai_debrief ? { text: r.ai_debrief, model: r.ai_model ?? '' } : null;
}
export async function setDebrief(tripId: number, text: string, model: string) {
  await (await db()).runAsync('UPDATE trips SET ai_debrief = ?, ai_model = ? WHERE id = ?', text, model, tripId);
}
/** Reply pasted back from the owner's AI app. null clears it. */
export async function getPastedDebrief(tripId: number): Promise<{ text: string; at: number } | null> {
  const r = await (await db()).getFirstAsync<{ ai_chat: string | null; ai_chat_at: number | null }>('SELECT ai_chat, ai_chat_at FROM trips WHERE id = ?', tripId);
  return r?.ai_chat ? { text: r.ai_chat, at: r.ai_chat_at ?? 0 } : null;
}
export async function setPastedDebrief(tripId: number, text: string | null, at = Date.now()) {
  const t = text?.trim() || null;
  await (await db()).runAsync('UPDATE trips SET ai_chat = ?, ai_chat_at = ? WHERE id = ?', t, t ? at : null, tripId);
}
export async function addMod(m: Omit<ModEntry, 'id'>) {
  const r = await (await db()).runAsync('INSERT INTO mods_log (at, kind, title, octane, notes, aki, ethanol_pct) VALUES (?,?,?,?,?,?,?)', m.at, m.kind, m.title, m.octane ?? null, m.notes ?? null, m.aki ?? null, m.ethanol_pct ?? null);
  if (m.kind === 'mod') await healthDirty(); // may change which setup past trips belong to
  return Number(r.lastInsertRowId);
}
export async function listMods(): Promise<ModEntry[]> {
  return (await db()).getAllAsync<ModEntry>('SELECT * FROM mods_log ORDER BY at DESC');
}
export async function deleteMod(id: number) { await (await db()).runAsync('DELETE FROM mods_log WHERE id = ?', id); await healthDirty(); }
/** The learned Engine Health baseline no longer matches the trips or mods: rebuild it the next time it is used. */
export async function healthDirty() { await (await db()).runAsync("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('engine_health_dirty', '1')"); }
export async function appendBiometrics(tripId: number | null, rows: { t: number; hr: number }[], source = 'wear') {
  if (!rows.length) return;
  const d = await db();
  await writeTxn(d, async txn => {
    for (const r of rows) await txn.runAsync('INSERT INTO biometrics (trip_id, t, hr, source) VALUES (?,?,?,?)', tripId, r.t, r.hr, source);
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
  await d.runAsync('DELETE FROM frame_batches WHERE trip_id = ?', tripId);
  await d.runAsync('DELETE FROM telemetry_frames WHERE trip_id = ?', tripId);
  await d.runAsync('DELETE FROM trips WHERE id = ?', tripId);
  await d.runAsync('DELETE FROM driver_dna_trips WHERE trip_id = ?', tripId);
  await d.runAsync('DELETE FROM road_tracks WHERE trip_id = ?', tripId);
  const h = await d.runAsync('DELETE FROM engine_health_trips WHERE trip_id = ?', tripId);
  if (h.changes) await healthDirty();
}

/** Close any trip left open by a crash or the app being killed. */
export async function recoverOpenTrips(owned: () => number[] = () => []) {
  const rows = await (await db()).getAllAsync<{ id: number; mode: string | null }>('SELECT id, mode FROM trips WHERE summary IS NULL AND import_key IS NULL');
  for (const r of rows) { if (owned().includes(r.id)) continue; try { const last = await (await db()).getFirstAsync<{t:number|null}>('SELECT MAX(t) AS t FROM telemetry_frames WHERE trip_id = ?', r.id); await finishTrip(r.id, last?.t ?? Date.now(), r.mode ?? 'daily'); } catch { /* keep for next recovery */ } }
}

// Legacy facade: only here may defaults read current preferences or wall time.
export function summarize(id: number, s: Sample[], mode = 'daily', set: VehicleSetupSnapshot = settings()): TripSummary {
  return analyzeTrip(id, s, mode, set, Date.now());
}
export function buildMoments(s: Sample[], t: TripSummary, catHotC = settings().catHotC): Moment[] {
  return analyzeMoments(s, t, catHotC);
}

/** Driver / link events for one trip (wrist shifts, launches, adapter drop / reconnect markers). */
export async function getTripEvents(tripId: number): Promise<{ id: number; t: number; kind: string; ms: number | null; score: number | null }[]> {
  return (await db()).getAllAsync<{ id: number; t: number; kind: string; ms: number | null; score: number | null }>('SELECT id, t, kind, ms, score FROM watch_events WHERE trip_id = ? ORDER BY t', tripId).catch(() => []);
}

export type DtcCase = {
  code: string; status: 'stored' | 'pending' | 'permanent' | 'cleared'; firstSeen: number; lastSeen: number; seenCount: number;
  tripIds: number[]; freeze: FreezeFrame | null; note: string | null; clearedAt: number | null;
};

/**
 * Every scan: upsert each code (first/last seen, trips it showed up in, freeze frame); codes no longer reported become
 * "cleared", but only in the lists the car really answered this time (`answered`).
 */
export async function recordDtcScan(found: { code: string; status: 'stored' | 'pending' | 'permanent' }[], freeze: FreezeFrame | null, tripId: number | null, answered: string[] = ['stored', 'pending', 'permanent']) {
  const d = await db();
  const now = Date.now();
  const existing = await d.getAllAsync<{ code: string; trip_ids: string | null; status: string; seen_count: number }>('SELECT code, trip_ids, status, seen_count FROM dtc_cases');
  const byCode = new Map(existing.map((e) => [e.code, e]));
  for (const f of found) {
    const e = byCode.get(f.code);
    const ff = freeze && freeze.code === f.code ? JSON.stringify(freeze) : null;
    if (!e) {
      await d.runAsync('INSERT INTO dtc_cases (code, status, first_seen, last_seen, seen_count, trip_ids, freeze) VALUES (?,?,?,?,1,?,?)', f.code, f.status, now, now, JSON.stringify(tripId != null ? [tripId] : []), ff);
    } else {
      const trips: number[] = e.trip_ids ? JSON.parse(e.trip_ids) : [];
      if (tripId != null && !trips.includes(tripId)) trips.push(tripId);
      // a code that comes back after being cleared counts as a recurrence
      await d.runAsync('UPDATE dtc_cases SET status = ?, last_seen = ?, seen_count = ?, trip_ids = ?, freeze = COALESCE(?, freeze) WHERE code = ?',
        f.status, now, e.seen_count + (e.status === 'cleared' ? 1 : 0), JSON.stringify(trips), ff, f.code);
    }
  }
  const codes = new Set(found.map((f) => f.code));
  for (const e of existing) if (!codes.has(e.code) && answered.includes(e.status)) await d.runAsync("UPDATE dtc_cases SET status = 'cleared', cleared_at = ? WHERE code = ?", now, e.code);
}

export async function listDtcCases(): Promise<DtcCase[]> {
  const rows = await (await db()).getAllAsync<any>('SELECT * FROM dtc_cases ORDER BY last_seen DESC').catch(() => []);
  return rows.map((r) => ({ code: r.code, status: r.status, firstSeen: r.first_seen, lastSeen: r.last_seen, seenCount: r.seen_count, tripIds: r.trip_ids ? JSON.parse(r.trip_ids) : [], freeze: r.freeze ? JSON.parse(r.freeze) : null, note: r.note, clearedAt: r.cleared_at }));
}
export async function setDtcNote(code: string, note: string) { await (await db()).runAsync('UPDATE dtc_cases SET note = ? WHERE code = ?', note, code); }

/** For backup/restore: the open database, and a way to close it so the file can be replaced. */
export async function rawDb() { return db(); }
export async function closeDb() {
  if (!dbp) return;
  const d = await dbp.catch(() => null);
  dbp = null;
  await d?.closeAsync().catch(() => undefined);
}

/** Drive black box for one trip (the recorder part; see src/telemetry/blackBox.ts). */
export async function setTripDiagnostics(tripId: number, json: string) {
  await (await db()).runAsync('UPDATE trips SET diagnostics = ? WHERE id = ?', json, tripId);
}
export async function getTripDiagnosticsJson(tripId: number): Promise<string | null> {
  const r = await (await db()).getFirstAsync<{ diagnostics: string | null }>('SELECT diagnostics FROM trips WHERE id = ?', tripId).catch(() => null);
  return r?.diagnostics ?? null;
}
