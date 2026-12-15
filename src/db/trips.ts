import { mergeDebrief, UnifiedDebrief, WatchEvent } from '../ai/debriefMerger';
import * as SQLite from 'expo-sqlite';
import type { FreezeFrame } from '../obd/elm327';
import { Sample } from '../telemetry/types';
import { pushScore } from '../../packages/telemetry-core/src/summary';
import { bestRuns, findRuns, RunResult } from '../telemetry/runs';
import { Corner, findCorners } from '../telemetry/corners';
import { ShiftTracker } from '../telemetry/derived';
import { settings } from '../telemetry/settings';
import { chargeAirTemp, intakeAirTemp, recordedIatLocation, type IatLocation } from '../../packages/telemetry-core/src/chargeAir';
import type { HabitCell } from '../telemetry/shiftCoach';
import { labeledToPull, pullMetrics, PullAB } from '../telemetry/abtest';
import { tripBaseline, TripBaseline } from '../telemetry/baseline';
import { boostRetention, BoostRetention, densityAltitudeFt, findPulls, Pull, spoolRamp, SpoolRamp } from '../telemetry/virtualDyno';

export type ShiftLog = { idx: number; from: number; to: number; quality: 'smooth' | 'ok' | 'rough'; mismatchPct: number; slip: boolean; ms?: number; assist?: 'smode' | 'manual' | 'unknown' };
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
  maxCat: number | null; // charge-air temp (CAT slot, or PID 0F after the intercooler); null = no charge-air sensor
  maxIntake?: number | null; // intake air (PID 68, or PID 0F before the turbos / unknown location)
  /** where this recording's sensors sat (new trips); absent on older trips = unknown, never today's Garage setting */
  sensors?: { iatLocation: IatLocation };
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
  merged?: UnifiedDebrief; // TripDebriefMerger: OBD + phone + watch + bookmarks in one payload
  // added in v0.6
  moments?: Moment[]; // verifiable, time-stamped moments the race engineer can cite
  weather?: Weather | null; // Open-Meteo at trip start
  grip?: GripContext;
  // added in v0.7
  source?: 'obd' | 'phone' | 'sim' | 'watch'; // what recorded it (sim = demo drive)
  pullAB?: PullAB[]; // per-pull metrics for Setup A/B tests
  baseline?: TripBaseline; // per-trip inputs for My Z Baseline
  // added in v0.8
  startReason?: string | null; // manual_rec, engine_start, speed_threshold, car_bt_connect, watch_solo
  endReason?: string | null; // manual_stop, engine_off, park_timeout, bt_disconnect, disconnect, crash_recovery
  restingV?: number | null; // key-on, engine-off port voltage (parked check)
  chargeV?: number | null; // median engine-running voltage
  // added in v1.x (durable recording)
  saveGaps?: { from: number; to: number; samples: number }[]; // samples dropped during a storage failure (never invented)
};

export type FocusChannel = 'rpm' | 'boost' | 'speed' | 'throttle' | 'gLat' | 'cat' | 'oil';
/** A time window in the trip worth looking at. Insights cite moments by id; times come from here, never from the model. */
export type Moment = {
  id: string; // 'shift-3', 'br-1', 'corner-5', 'knock-1', 'soak-1', 'pull-2', 'ev-hardBrake'
  category: 'shift' | 'corner' | 'thermal' | 'boost' | 'knock' | 'bookmark';
  label: string; // factual, metric
  startTimeMs: number; endTimeMs: number; // epoch ms
  startIdx: number; endIdx: number;
  distKm: number; // distance into the trip
  focusChannels: FocusChannel[];
  value?: number;
};
/** Race-engineer insight (v0.6 schema). Rendered as a card with a "Show me this moment" pill. */
export interface EngineerInsight {
  id: string;
  category: 'shift' | 'corner' | 'thermal' | 'boost' | 'knock' | 'bookmark';
  summary: string;
  startTimeMs: number;
  endTimeMs: number;
  focusChannels: FocusChannel[];
  momentId?: string;
}
export type Weather = {
  fetchedAt: number; source: 'open-meteo';
  tempC: number; humidityPct: number; pressureHpa: number; // surface pressure
  windKmh: number; windDirDeg: number;
  precipMm: number; precip3hMm: number; weatherCode: number;
  surface: 'dry' | 'damp' | 'wet';
  dewC: number; densityAltFt: number;
};
export type GripContext = { lowGrip: boolean; reason: string | null };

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
  })().catch((e) => { dbp = null; throw e; })); // a failed open is retried by the next call, not cached forever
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
  // v10: durable recording + idempotent imports.
  //  - frame_batches: one row per sample batch the recorder wrote (trip, sequence). Written in the same transaction as the
  //    frames, so a retry after an ambiguous result (committed, but the call failed) is recognised and skipped.
  //  - import_key: stable identity of an imported recording (watch session id "watch:<id>"); unique, so a re-delivered
  //    transfer finds the trip it already became instead of importing it twice.
  //  - import_state: 'committed' once every row of an import is in (set inside the same transaction).
  //  - drive_pending: finalized but not yet handed to the Drive queue. Cleared after the enqueue, so a crash between the
  //    two is caught up at next start.
  //  - save_gaps: samples the recorder had to drop during a long storage failure (JSON [{from,to,samples}]).
  `
  CREATE TABLE IF NOT EXISTS frame_batches (trip_id INTEGER NOT NULL, seq INTEGER NOT NULL, n INTEGER NOT NULL, t0 INTEGER, t1 INTEGER, PRIMARY KEY (trip_id, seq));
  ALTER TABLE trips ADD COLUMN import_key TEXT;
  ALTER TABLE trips ADD COLUMN import_state TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS trips_import_key ON trips(import_key) WHERE import_key IS NOT NULL;
  ALTER TABLE trips ADD COLUMN drive_pending INTEGER;
  ALTER TABLE trips ADD COLUMN save_gaps TEXT;
  ALTER TABLE trips ADD COLUMN sensor_meta TEXT;
  `,
];

/**
 * Writes that must not interleave (each recording batch, imports, finalization) go through one queue.
 * expo-sqlite's withTransactionAsync is not exclusive: a second BEGIN on the same connection fails, and a plain
 * statement issued meanwhile would silently join (and roll back with) someone else's transaction.
 */
let writeQ: Promise<unknown> = Promise.resolve();
function serial<T>(fn: (d: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  const run = writeQ.then(async () => fn(await db()));
  writeQ = run.catch(() => undefined);
  return run;
}

export type TripStartReason = 'manual_rec' | 'engine_start' | 'speed_threshold' | 'car_bt_connect' | 'watch_solo';
export type TripEndReason = 'manual_stop' | 'engine_off' | 'park_timeout' | 'bt_disconnect' | 'disconnect' | 'crash_recovery' | 'watch_solo';
export async function setTripReason(tripId: number, which: 'start' | 'end', reason: string) {
  await serial((d) => d.runAsync(`UPDATE trips SET ${which === 'start' ? 'start_reason' : 'end_reason'} = ? WHERE id = ?`, reason, tripId));
}

/** Idempotent: the same (trip, time, kind) is stored once, so a retried write can't double an event. */
export async function addWatchEvent(tripId: number, t: number, kind: string, ms: number | null = null, score: number | null = null) {
  await serial((d) => d.runAsync(
    'INSERT INTO watch_events (trip_id, t, kind, ms, score) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM watch_events WHERE trip_id = ? AND t = ? AND kind = ?)',
    tripId, t, kind, ms, score, tripId, t, kind));
}

/** Idempotent per (trip, time): a retried bookmark is stored once. */
export async function addBookmark(tripId: number, t: number) {
  await serial((d) => d.runAsync('INSERT INTO bookmarks (trip_id, t) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE trip_id = ? AND t = ?)', tripId, t, tripId, t));
}

/** Bookmarks become trip moments ("Show me this moment" and the AI debrief can cite them). */
function bookmarkMoments(s: Sample[], times: number[]): Moment[] {
  if (!s.length) return [];
  let km = 0; const cum: number[] = [0];
  for (let i = 1; i < s.length; i++) { const dt = (s[i].t - s[i - 1].t) / 1000; km += dt > 0 && dt < 5 ? (((s[i].speed + s[i - 1].speed) / 2) * dt) / 3600 : 0; cum.push(km); }
  return times.map((t, n) => {
    let i = 0; while (i < s.length - 1 && s[i].t < t) i++;
    let a = i; while (a > 0 && t - s[a].t < 8000) a--;
    let b = i; while (b < s.length - 1 && s[b].t - t < 4000) b++;
    const x = s[i];
    return {
      id: `bm-${n + 1}`, category: 'bookmark' as const,
      label: `Driver bookmark: ${Math.round(x.speed)} km/h, ${Math.round(x.rpm)} rpm, gear ${x.gear ?? 'N'}, ${x.gTot.toFixed(2)} g`,
      startIdx: a, endIdx: b, startTimeMs: s[a].t, endTimeMs: s[b].t, distKm: Math.round(cum[i] * 100) / 100,
      focusChannels: ['speed', 'rpm', 'gLat', 'throttle'],
    };
  });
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

/** `sensors` = where this car's sensors sit right now (Garage), stored with the trip so it is never reinterpreted later. */
export async function createTrip(startedAt: number, mode: string, sensors: { iatLocation: IatLocation } | null = { iatLocation: settings().iatLocation }): Promise<number> {
  const r = await serial((d) => d.runAsync('INSERT INTO trips (started_at, mode, sensor_meta) VALUES (?, ?, ?)', startedAt, mode, sensors ? JSON.stringify(sensors) : null));
  return Number(r.lastInsertRowId);
}

const FRAME_SQL = 'INSERT INTO telemetry_frames (trip_id,t,lat,lon,alt,heading,speed,rpm,throttle,boost,gear,glat,glon,intensity,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
async function insertFrames(d: SQLite.SQLiteDatabase, tripId: number, samples: Sample[]) {
  const st = await d.prepareAsync(FRAME_SQL);
  try {
    for (const s of samples) {
      await st.executeAsync(tripId, s.t, s.lat, s.lon, s.alt, s.heading, s.speed, s.rpm, s.throttle, s.boost, s.gear, s.gLat, s.gLon, s.intensity, JSON.stringify(s.fresh ? { ...s.v, _f: s.fresh.join(',') } : s.v));
    }
  } finally {
    await st.finalizeAsync();
  }
}

/**
 * Append a batch of samples to a trip in one transaction. With `seq` (the recorder's batch number for this trip) the
 * write is idempotent: the batch id is stored in the same transaction, and a retry of a batch that already committed
 * returns 'duplicate' without writing the frames again.
 */
export async function appendSamples(tripId: number, samples: Sample[], seq?: number): Promise<'written' | 'duplicate' | 'empty'> {
  if (!samples.length) return 'empty';
  return serial(async (d) => {
    let dup = false;
    await d.withTransactionAsync(async () => {
      if (seq != null) {
        const r = await d.runAsync('INSERT OR IGNORE INTO frame_batches (trip_id, seq, n, t0, t1) VALUES (?, ?, ?, ?, ?)', tripId, seq, samples.length, samples[0].t, samples[samples.length - 1].t);
        if (!r.changes) { dup = true; return; }
      }
      await insertFrames(d, tripId, samples);
    });
    return dup ? 'duplicate' : 'written';
  });
}

type Row = { t: number; lat: number | null; lon: number | null; alt: number | null; heading: number | null; speed: number; rpm: number; throttle: number; boost: number; gear: number | null; glat: number; glon: number; intensity: number; extra: string };
export async function getSamples(tripId: number): Promise<Sample[]> {
  const rows = await (await db()).getAllAsync<Row>('SELECT * FROM telemetry_frames WHERE trip_id = ? ORDER BY t', tripId);
  return rows.map((r) => {
    const v = JSON.parse(r.extra || '{}');
    // v0.9: which PIDs had a NEW reading at this sample (slow PIDs repeat between polls); older trips don't have it
    const f = v._f;
    if (f !== undefined) delete v._f;
    return {
      t: r.t, lat: r.lat, lon: r.lon, alt: r.alt, heading: r.heading, speed: r.speed, rpm: r.rpm, throttle: r.throttle, boost: r.boost,
      gear: r.gear, gLat: r.glat, gLon: r.glon, gTot: Math.hypot(r.glat, r.glon), intensity: r.intensity, v,
      ...(typeof f === 'string' ? { fresh: f ? f.split(',') : [] } : {}),
    };
  });
}

/**
 * Crank minimum: lowest battery voltage from the samples before the engine first runs (rpm > 500)
 * until 3 s after. Blank when the trip's first sample already shows the engine running (the adapter
 * connected after start, so the crank was never seen) or the engine never started.
 */
export function crankMinimum(s: Sample[]): number | null {
  if (!s.length || s[0].rpm > 500) return null;
  const run = s.findIndex((x) => x.rpm > 500);
  if (run < 0) return null;
  let m: number | null = null;
  for (const x of s) {
    if (x.t > s[run].t + 3000) break;
    const v = x.v.voltage ?? x.v.battery;
    if (v != null) m = Math.min(m ?? 99, v);
  }
  return m;
}

/**
 * Finalize a trip: compute its summary from what is on disk and store it (with its dyno runs and the Drive hand-off
 * flag) in one transaction. Safe to call twice: an already finalized trip returns its stored summary, and a trip whose
 * finalization failed half-way still has summary NULL, so the next call (or crash recovery) redoes it.
 */
export async function finishTrip(tripId: number, endedAt: number, mode: string, source?: 'obd' | 'phone' | 'sim' | 'watch', extra: { restingV?: number | null; saveGaps?: SaveGap[] } = {}) {
  const done = await (await db()).getFirstAsync<{ summary: string | null; save_gaps: string | null; sensor_meta: string | null }>('SELECT summary, save_gaps, sensor_meta FROM trips WHERE id = ?', tripId);
  if (!done) return null; // deleted (too short) or never created
  if (done.summary) return JSON.parse(done.summary) as TripSummary;
  const samples = await getSamples(tripId);
  if (samples.length < 10) { await deleteTrip(tripId); return null; }
  const summary = summarize(tripId, samples, mode, recordedIatLocation({ sensors: done.sensor_meta ? JSON.parse(done.sensor_meta) : null }));
  summary.source = source ?? (mode === 'watch' ? 'watch' : samples.some((x) => x.rpm > 0) ? 'obd' : 'phone');
  const d = await db();
  const w = await d.getFirstAsync<{ weather_json: string | null; start_reason: string | null; end_reason: string | null }>('SELECT weather_json, start_reason, end_reason FROM trips WHERE id = ?', tripId);
  summary.startReason = w?.start_reason ?? (mode === 'watch' ? 'watch_solo' : null);
  summary.endReason = w?.end_reason ?? (mode === 'watch' ? 'watch_solo' : 'crash_recovery');
  if (w?.weather_json) {
    summary.weather = JSON.parse(w.weather_json) as Weather;
    summary.densityAltFt = Math.round(summary.weather.densityAltFt);
    summary.grip = gripContext(summary.weather, summary.ambientC ?? null);
    // humidity-aware SAE correction for the dyno (car baro/ambient preferred, weather fills gaps)
    const wx = summary.weather;
    const baros = samples.map((x) => x.v.baro).filter((x): x is number => x != null).sort((p, q) => p - q);
    const baro = baros.length ? baros[baros.length >> 1] : wx.pressureHpa / 10;
    summary.pulls = findPulls(samples, settings(), baro, summary.ambientC ?? wx.tempC, wx.dewC);
    summary.moments = buildMoments(samples, summary);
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
  const disc = await d.getAllAsync<{ t: number; run_name: string }>('SELECT t, run_name FROM discarded_runs WHERE trip_id = ?', tripId).catch(() => []);
  if (disc.length) summary.runs = summary.runs.filter((r) => !disc.some((x) => Math.abs(x.t - r.t) < 1500 && x.run_name === r.kind));
  if (extra.restingV != null) summary.restingV = extra.restingV;
  summary.chargeV = (() => { const v = samples.filter((x) => x.rpm > 1500 && x.speed > 5 && x.v.voltage != null).map((x) => x.v.voltage).sort((a, b) => a - b); return v.length ? Math.round(v[v.length >> 1] * 100) / 100 : null; })();
  summary.baseline = tripBaseline(samples, summary);
  const bio = await d.getAllAsync<{ hr: number }>('SELECT hr FROM biometrics WHERE trip_id = ?', tripId);
  if (bio.length) { summary.hrMax = Math.max(...bio.map((b) => b.hr)); summary.hrAvg = Math.round(bio.reduce((a, b) => a + b.hr, 0) / bio.length); }
  // samples the recorder had to drop during a storage failure: on the trip, so charts and reports show a gap, not a guess
  const gaps = [...(done.save_gaps ? (JSON.parse(done.save_gaps) as SaveGap[]) : []), ...(extra.saveGaps ?? [])];
  if (gaps.length) summary.saveGaps = gaps;
  // One transaction: summary, dyno runs and the Drive hand-off flag land together or not at all.
  // mode too: the summary, the trip list and the Drive file name must all say the same mode
  await serial((w) => w.withTransactionAsync(async () => {
    const cur = await w.getFirstAsync<{ summary: string | null }>('SELECT summary FROM trips WHERE id = ?', tripId);
    if (cur?.summary) return; // a concurrent finalize won the race
    await w.runAsync('UPDATE trips SET ended_at = ?, short = ?, summary = ?, density_altitude = ?, mode = ?, drive_pending = 1 WHERE id = ?', endedAt, summary.short ? 1 : 0, JSON.stringify(summary), summary.densityAltFt ?? null, mode, tripId);
    for (const p of summary.pulls ?? []) {
      await w.runAsync(
        'INSERT INTO dyno_runs (trip_id, at, gear, peak_whp, peak_whp_rpm, peak_tq, peak_tq_rpm, density_altitude, corrected, curve) VALUES (?,?,?,?,?,?,?,?,?,?)',
        tripId, p.t, p.gear, p.peakWhp, p.peakWhpRpm, p.peakTq, p.peakTqRpm, summary.densityAltFt ?? null, p.corrected ? 1 : 0, JSON.stringify(p.curve),
      );
    }
  }));
  const stored = await d.getFirstAsync<{ summary: string | null }>('SELECT summary FROM trips WHERE id = ?', tripId);
  return stored?.summary ? (JSON.parse(stored.summary) as TripSummary) : summary;
}

export type SaveGap = { from: number; to: number; samples: number };
/** Record samples the recorder dropped (bounded buffer during a long storage failure) so the trip accounts for them. */
export async function addSaveGap(tripId: number, gap: SaveGap) {
  await serial(async (d) => {
    const r = await d.getFirstAsync<{ save_gaps: string | null }>('SELECT save_gaps FROM trips WHERE id = ?', tripId);
    const list: SaveGap[] = r?.save_gaps ? JSON.parse(r.save_gaps) : [];
    list.push(gap);
    await d.runAsync('UPDATE trips SET save_gaps = ? WHERE id = ?', JSON.stringify(list), tripId);
  });
}

/** Finalized trips not yet handed to the Drive queue (a crash between the two, or a watch import). */
export async function tripsPendingDrive(): Promise<number[]> {
  const rows = await (await db()).getAllAsync<{ id: number }>('SELECT id FROM trips WHERE drive_pending = 1 AND summary IS NOT NULL ORDER BY started_at');
  return rows.map((r) => r.id);
}
export async function clearDrivePending(tripId: number) {
  await serial((d) => d.runAsync('UPDATE trips SET drive_pending = NULL WHERE id = ?', tripId));
}

/** Everything an imported recording brings, written in one transaction under its stable import key. */
export type ImportRecord = {
  key: string; startedAt: number; mode: string; startReason: string; endReason: string;
  samples: Sample[]; hr: { t: number; hr: number }[]; bookmarks: number[];
  events: { t: number; kind: string; ms?: number | null; score?: number | null }[];
};
/**
 * Import a recording (watch-only trip) atomically and idempotently. If the key was imported before, nothing is written
 * and the existing trip id comes back with existed = true (a re-delivered transfer after a lost acknowledgement).
 */
export async function importRecording(r: ImportRecord): Promise<{ id: number; existed: boolean }> {
  return serial(async (d) => {
    const prev = await d.getFirstAsync<{ id: number }>('SELECT id FROM trips WHERE import_key = ?', r.key);
    if (prev) return { id: prev.id, existed: true };
    let id = 0;
    await d.withTransactionAsync(async () => {
      const t = await d.runAsync('INSERT INTO trips (started_at, mode, start_reason, end_reason, import_key, import_state) VALUES (?, ?, ?, ?, ?, ?)', r.startedAt, r.mode, r.startReason, r.endReason, r.key, 'importing');
      id = Number(t.lastInsertRowId);
      await insertFrames(d, id, r.samples);
      for (const h of r.hr) await d.runAsync('INSERT INTO biometrics (trip_id, t, hr, source) VALUES (?,?,?,?)', id, h.t, h.hr, 'wear');
      for (const b of r.bookmarks) await d.runAsync('INSERT INTO bookmarks (trip_id, t) VALUES (?, ?)', id, b);
      for (const e of r.events) await d.runAsync('INSERT INTO watch_events (trip_id, t, kind, ms, score) VALUES (?, ?, ?, ?, ?)', id, e.t, e.kind, e.ms ?? null, e.score ?? null);
      await d.runAsync("UPDATE trips SET import_state = 'committed' WHERE id = ?", id);
    });
    return { id, existed: false };
  });
}
export async function tripByImportKey(key: string): Promise<{ id: number; summary: string | null } | null> {
  return (await db()).getFirstAsync<{ id: number; summary: string | null }>('SELECT id, summary FROM trips WHERE import_key = ?', key);
}

/** Wet, damp or cold pavement: lower G is the road, not timid driving. */
export function gripContext(w: Weather | null | undefined, ambientC: number | null): GripContext {
  const t = w?.tempC ?? ambientC;
  if (w?.surface === 'wet') return { lowGrip: true, reason: 'wet road' };
  if (w?.surface === 'damp') return { lowGrip: true, reason: 'damp road' };
  if (t != null && t < 10) return { lowGrip: true, reason: `cold pavement (${Math.round(t)}°C)` };
  return { lowGrip: false, reason: null };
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
  await serial((d) => d.withTransactionAsync(async () => {
    for (const c of cells) {
      await d.runAsync('INSERT OR REPLACE INTO shift_habits (key, gear, thr_bucket, grade_bucket, n, mean_rpm, m2, updated_at) VALUES (?,?,?,?,?,?,?,?)', c.key, c.gear, c.thr, c.grade, c.n, c.mean, c.m2, c.updatedAt);
    }
    await d.runAsync("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('habit_trips', ?)", String(trips));
  }));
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
  return Number(r.lastInsertRowId);
}
export async function listMods(): Promise<ModEntry[]> {
  return (await db()).getAllAsync<ModEntry>('SELECT * FROM mods_log ORDER BY at DESC');
}
export async function deleteMod(id: number) { await (await db()).runAsync('DELETE FROM mods_log WHERE id = ?', id); }
export async function appendBiometrics(tripId: number | null, rows: { t: number; hr: number }[], source = 'wear') {
  if (!rows.length) return;
  await serial((d) => d.withTransactionAsync(async () => {
    for (const r of rows) await d.runAsync('INSERT INTO biometrics (trip_id, t, hr, source) VALUES (?,?,?,?)', tripId, r.t, r.hr, source);
  }));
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
  await serial((d) => d.withTransactionAsync(async () => {
    for (const t of ['telemetry_frames', 'frame_batches', 'bookmarks', 'watch_events', 'biometrics']) await d.runAsync(`DELETE FROM ${t} WHERE trip_id = ?`, tripId);
    await d.runAsync('DELETE FROM trips WHERE id = ?', tripId);
  }));
}

/**
 * Close any trip left open by a crash, the app being killed or a failed finalization. `skip` = trips this process
 * still owns (recording now, or still flushing): those finalize themselves. One failure doesn't stop the rest;
 * the result lists what was finished and what is still open.
 */
export async function recoverOpenTrips(skip: number[] | (() => number[]) = []): Promise<{ finished: number[]; failed: number[] }> {
  const rows = await (await db()).getAllAsync<{ id: number; mode: string | null; ended_at: number | null; import_key: string | null }>('SELECT id, mode, ended_at, import_key FROM trips WHERE summary IS NULL');
  const out = { finished: [] as number[], failed: [] as number[] };
  for (const r of rows) {
    if ((typeof skip === 'function' ? skip() : skip).includes(r.id)) continue; // re-checked per trip: a trip may start meanwhile
    try {
      const last = await (await db()).getFirstAsync<{ t: number | null }>('SELECT MAX(t) AS t FROM telemetry_frames WHERE trip_id = ?', r.id);
      // end at the last sample on disk (not "now": a trip recovered the next morning didn't last all night)
      const end = r.ended_at ?? last?.t ?? Date.now();
      const s = await finishTrip(r.id, end, r.mode ?? 'daily', r.mode === 'watch' ? 'watch' : undefined);
      if (s) out.finished.push(r.id);
    } catch { out.failed.push(r.id); }
  }
  return out;
}

/** `loc` = where this recording's PID 0F sat (its own metadata; 'unknown' for trips that never recorded it). */
export function summarize(id: number, s: Sample[], mode = 'daily', loc: IatLocation = 'postIc'): TripSummary {
  let dist = 0, boostT = 0, wotT = 0, totalT = 0, gain = 0, loss = 0;
  let altRef: number | null = null;
  let maxOil: number | null = null, maxCool: number | null = null, maxCat: number | null = null, maxIntake: number | null = null;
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
    // charge air only from a charge-air sensor (CAT slot, or PID 0F after the intercooler); intake air kept apart
    // (the RZ34 answers PID 68, not 0F; a pre-turbo or unknown-location reading is never called charge air)
    const ca = chargeAirTemp(x.v, loc), it = intakeAirTemp(x.v, loc) ?? (loc === 'unknown' ? x.v.iat : undefined);
    if (ca != null) maxCat = Math.max(maxCat ?? -99, ca);
    if (it != null) maxIntake = Math.max(maxIntake ?? -99, it);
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
  const crankMinV = crankMinimum(s);
  const ev = (kind: TripEvent['kind'], label: string, idx: number, value: number): TripEvent => ({ kind, label, idx, t: s[idx]?.t ?? start, value });
  const events = s.length ? [
    ev('topSpeed', 'Top speed', at.speed, best.speed),
    ev('peakBoost', 'Peak boost', at.boost, best.boost),
    ev('hardBrake', 'Hardest braking', at.brake, best.brake),
    ev('peakLateral', 'Peak cornering', at.lat, best.lat),
    ev('hardPull', 'Hardest pull', at.pull, best.pull),
  ].sort((a, b) => a.idx - b.idx) : [];
  const out: TripSummary = {
    id, startedAt: start, endedAt: end, mode, distanceKm: dist, maxSpeed: Math.max(0, best.speed), avgSpeed: dist / hours, maxRpm,
    maxBoost: Math.max(0, best.boost), maxG, maxLatG: Math.max(0, best.lat), maxBrakeG: Math.max(0, best.brake), maxAccelG: Math.max(0, best.pull),
    elevGainM: gain, elevLossM: loss, pctBoost: totalT ? (boostT / totalT) * 100 : 0, pctWot: totalT ? (wotT / totalT) * 100 : 0,
    maxOil, maxCoolant: maxCool, maxCat, maxIntake, sensors: { iatLocation: loc },
    hardScore: pushScore(s),
    shape: routeShape(s),
    shifts: shiftLog(s, mode), corners: findCorners(s), health: health(s, loc),
    pulls: findPulls(s, settings(), baro, ambientC), boostRetention: boostRetention(s), spool: spoolRamp(s), crankMinV, ambientC,
    densityAltFt: baro != null && ambientC != null ? Math.round(densityAltitudeFt(baro, ambientC)) : null,
    grip: gripContext(null, ambientC),
    short: dist < 0.8047 || end - start < 120000, samples: s.length, events, runs: bestRuns(findRuns(s)),
  };
  out.moments = buildMoments(s, out);
  return out;
}

/** Time-stamped moments from the trip's own analysis (shifts, boost recovery, corners, knock, heat soak, pulls, peaks). */
export function buildMoments(s: Sample[], t: TripSummary): Moment[] {
  if (!s.length) return [];
  const cum: number[] = [0];
  for (let i = 1; i < s.length; i++) {
    const dt = (s[i].t - s[i - 1].t) / 1000;
    cum.push(cum[i - 1] + (dt > 0 && dt < 5 ? (((s[i].speed + s[i - 1].speed) / 2) * dt) / 3600 : 0));
  }
  const clamp = (i: number) => Math.max(0, Math.min(s.length - 1, i));
  const byTime = (i: number, ms: number) => { let j = i; const t0 = s[i].t; if (ms >= 0) { while (j < s.length - 1 && s[j].t - t0 < ms) j++; } else { while (j > 0 && t0 - s[j].t < -ms) j--; } return j; };
  const mk = (id: string, category: Moment['category'], label: string, a: number, b: number, focusChannels: FocusChannel[], value?: number): Moment => {
    a = clamp(a); b = clamp(Math.max(a, b));
    return { id, category, label, startIdx: a, endIdx: b, startTimeMs: s[a].t, endTimeMs: s[b].t, distKm: Math.round(cum[a] * 100) / 100, focusChannels, value };
  };
  const m: Moment[] = [];
  (t.shifts ?? []).forEach((x, k) => {
    if (x.quality === 'smooth') return;
    m.push(mk(`shift-${k}`, 'shift', `${x.from}→${x.to} ${x.quality}${x.slip ? ' (clutch slip)' : ''}, ${x.mismatchPct}% off rev-match`, byTime(x.idx, -1500), byTime(x.idx, 800), ['rpm', 'throttle', 'speed'], x.mismatchPct));
  });
  (t.boostRetention ?? []).forEach((x, k) => m.push(mk(`br-${k}`, 'boost', `${x.from}→${x.to} upshift: ${x.ms} ms to recover 90% boost, dipped ${Math.round(x.dipKpa)} kPa`, byTime(x.idx, -500), byTime(x.idx, x.ms + 500), ['boost', 'rpm', 'throttle'], x.ms)));
  (t.corners ?? []).forEach((c) => m.push(mk(`corner-${c.n}`, 'corner', `Bend ${c.n} (${c.dir}): entry ${Math.round(c.entryKmh)}, apex ${Math.round(c.apexKmh)}, exit ${Math.round(c.exitKmh)} km/h, ${c.apexG.toFixed(2)} g`, c.startIdx, c.endIdx, ['gLat', 'speed', 'throttle'], c.apexG)));
  // knock segments
  let k0 = -1, kn = 0, kmax = 0;
  for (let i = 0; i <= s.length; i++) {
    const on = i < s.length && (s[i].v.knockRet ?? 0) >= 2;
    if (on) { if (k0 < 0) { k0 = i; kmax = 0; } kmax = Math.max(kmax, s[i].v.knockRet); }
    else if (k0 >= 0) { m.push(mk(`knock-${kn++}`, 'knock', `Timing pulled ${kmax.toFixed(1)}° at ${Math.round(s[k0].rpm)} rpm, ${Math.round(s[k0].boost)} kPa boost`, byTime(k0, -2000), byTime(i - 1, 1500), ['rpm', 'boost', 'cat'], kmax)); k0 = -1; }
  }
  // longest heat-soak excursion
  const loc = recordedIatLocation(t);
  const ex = longestRun(s, (x) => (chargeAirTemp(x.v, loc) ?? -99) > settings().catHotC);
  if (ex && ex.ms > 5000) m.push(mk('soak-1', 'thermal', `Charge air above ${settings().catHotC}°C for ${Math.round(ex.ms / 1000)} s (peak ${Math.round(Math.max(...s.slice(ex.a, ex.b + 1).map((x) => chargeAirTemp(x.v, loc) ?? 0)))}°C)`, ex.a, ex.b, ['cat', 'boost', 'throttle'], ex.ms));
  (t.pulls ?? []).forEach((p, k) => m.push(mk(`pull-${k}`, 'boost', `${p.gear === 3 ? '3rd' : '4th'}-gear pull ${p.rpmFrom}–${p.rpmTo} rpm: ~${p.peakWhp} whp`, p.startIdx, p.endIdx, ['rpm', 'boost', 'throttle'], p.peakWhp)));
  t.events.filter((e) => e.kind === 'hardBrake' || e.kind === 'peakLateral').forEach((e) => m.push(mk(`ev-${e.kind}`, 'corner', `${e.label}: ${e.value.toFixed(2)} g`, byTime(e.idx, -2000), byTime(e.idx, 1500), e.kind === 'hardBrake' ? ['speed', 'throttle', 'rpm'] : ['gLat', 'speed', 'throttle'], e.value)));
  return m.slice(0, 60);
}

/** Longest gap-safe run where pred holds (intervals over 500 ms break the run). */
function longestRun(s: Sample[], pred: (x: Sample) => boolean): { a: number; b: number; ms: number } | null {
  let best: { a: number; b: number; ms: number } | null = null, a = -1, ms = 0;
  for (let i = 0; i < s.length; i++) {
    const dt = i ? s[i].t - s[i - 1].t : 0;
    if (pred(s[i]) && a >= 0 && dt <= 500) { ms += dt; }
    else if (pred(s[i])) { a = i; ms = 0; }
    else a = -1;
    if (a >= 0 && (!best || ms > best.ms)) best = { a, b: i, ms };
  }
  return best;
}

/** Push score 0..100: blends average intensity with the 90th percentile so short bursts still count. */
function routeShape(s: Sample[], n = 48): [number, number][] {
  const pts = s.filter((x) => x.lat != null && x.lon != null && (x.lat !== 0 || x.lon !== 0));
  if (pts.length < 2) return [];
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) { const x = pts[Math.floor((i / (n - 1)) * (pts.length - 1))]; out.push([+(x.lat ?? 0).toFixed(5), +(x.lon ?? 0).toFixed(5)]); }
  return out;
}

function shiftLog(s: Sample[], mode: string): ShiftLog[] {
  // replay never uses the live manual S-Mode override: only the car's own code labels a shift
  const tr = new ShiftTracker(), set = { ...settings(), smodeOverride: 'auto' as const }, out: ShiftLog[] = [];
  s.forEach((x, idx) => {
    const e = tr.feed(x, set, mode);
    if (e) out.push({ idx, from: e.from, to: e.to, quality: e.quality, mismatchPct: Math.round(e.mismatchPct * 10) / 10, slip: e.slip, ms: e.durationMs, assist: e.assist });
  });
  return out;
}

function health(s: Sample[], loc: IatLocation): Health {
  let knockEvents = 0, maxKnock = 0, minIc: number | null = null, soak = 0, maxW: number | null = null, maxSlip: number | null = null, inKnock = false;
  const hot = settings().catHotC;
  for (let i = 0; i < s.length; i++) {
    const v = s[i].v, dt = i ? (s[i].t - s[i - 1].t) / 1000 : 0;
    const k = v.knockRet ?? 0;
    if (k >= 2 && !inKnock) knockEvents++;
    inKnock = k >= 2;
    maxKnock = Math.max(maxKnock, k);
    if (v.icEff != null && s[i].boost > 40) minIc = Math.min(minIc ?? 100, v.icEff);
    const cat = chargeAirTemp(v, loc);
    if (cat != null && cat > hot && dt < 5) soak += dt;
    if (v.wgdc != null) maxW = Math.max(maxW ?? 0, v.wgdc);
    if (v.slip != null && s[i].speed < 60) maxSlip = Math.max(maxSlip ?? 0, v.slip);
  }
  return { knockEvents, maxKnock, minIcEff: minIc, heatSoakSec: Math.round(soak), maxWgdc: maxW, maxSlip };
}

/** Driver / link events for one trip (wrist shifts, launches, adapter drop / reconnect markers). */
export async function getTripEvents(tripId: number): Promise<{ id: number; t: number; kind: string; ms: number | null; score: number | null }[]> {
  return (await db()).getAllAsync<{ id: number; t: number; kind: string; ms: number | null; score: number | null }>('SELECT id, t, kind, ms, score FROM watch_events WHERE trip_id = ? ORDER BY t', tripId).catch(() => []);
}

export type DtcCase = {
  code: string; status: 'stored' | 'pending' | 'permanent' | 'cleared'; firstSeen: number; lastSeen: number; seenCount: number;
  tripIds: number[]; freeze: FreezeFrame | null; note: string | null; clearedAt: number | null;
};

/** Every scan: upsert each code (first/last seen, trips it showed up in, freeze frame); codes no longer reported become "cleared". */
export async function recordDtcScan(found: { code: string; status: 'stored' | 'pending' | 'permanent' }[], freeze: FreezeFrame | null, tripId: number | null) {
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
  for (const e of existing) if (!codes.has(e.code) && e.status !== 'cleared') await d.runAsync("UPDATE dtc_cases SET status = 'cleared', cleared_at = ? WHERE code = ?", now, e.code);
}

export async function listDtcCases(): Promise<DtcCase[]> {
  const rows = await (await db()).getAllAsync<any>('SELECT * FROM dtc_cases ORDER BY last_seen DESC').catch(() => []);
  return rows.map((r) => ({ code: r.code, status: r.status, firstSeen: r.first_seen, lastSeen: r.last_seen, seenCount: r.seen_count, tripIds: r.trip_ids ? JSON.parse(r.trip_ids) : [], freeze: r.freeze ? JSON.parse(r.freeze) : null, note: r.note, clearedAt: r.cleared_at }));
}
export async function setDtcNote(code: string, note: string) { await (await db()).runAsync('UPDATE dtc_cases SET note = ? WHERE code = ?', note, code); }

/** Confirm / dismiss a wrist-vs-OBD shift disagreement (used to tune the wrist thresholds). */
export async function setEventReview(id: number, review: 'confirmed' | 'dismissed' | null) { await (await db()).runAsync('UPDATE watch_events SET review = ? WHERE id = ?', review, id); }

/** For backup/restore: the open database, and a way to close it so the file can be replaced. */
export async function rawDb() { return db(); }
export async function closeDb() {
  if (!dbp) return;
  await writeQ; // let queued writes finish before the file is swapped
  const d = await dbp.catch(() => null);
  dbp = null;
  await d?.closeAsync().catch(() => undefined);
}

/** Confirm / dismiss a wrist-vs-OBD shift disagreement. Stored as a watch_events row "review:<kind>" (ms 1 = real shift, 0 = not). */
export async function reviewShift(tripId: number, t: number, kind: 'wristOnly' | 'obdOnly', review: 'confirmed' | 'dismissed') {
  const d = await db();
  await d.runAsync('DELETE FROM watch_events WHERE trip_id = ? AND t = ? AND kind = ?', tripId, t, 'review:' + kind);
  await d.runAsync('INSERT INTO watch_events (trip_id, t, kind, ms, review) VALUES (?, ?, ?, ?, ?)', tripId, t, 'review:' + kind, review === 'confirmed' ? 1 : 0, review);
}

/** Raw Mode 22 capture (bytes + reference PIDs), kept for ZLink Studio's Mode 22 Lab. */
export async function saveHexCapture(cap: { header: string; did: number }, tripId: number | null = null) {
  await (await db()).runAsync('INSERT INTO hex_captures (at, trip_id, header, did, json) VALUES (?, ?, ?, ?, ?)', Date.now(), tripId, cap.header, cap.did, JSON.stringify(cap));
}
export async function listHexCaptures(since = 0): Promise<import('../../packages/telemetry-core/src/mode22').HexCapture[]> {
  const rows = await (await db()).getAllAsync<{ json: string }>('SELECT json FROM hex_captures WHERE at >= ? ORDER BY at', since).catch(() => []);
  return rows.map((r) => JSON.parse(r.json));
}

/** Drive black box for one trip (the recorder part; see src/telemetry/blackBox.ts). */
export async function setTripDiagnostics(tripId: number, json: string) {
  await (await db()).runAsync('UPDATE trips SET diagnostics = ? WHERE id = ?', json, tripId);
}
export async function getTripDiagnosticsJson(tripId: number): Promise<string | null> {
  const r = await (await db()).getFirstAsync<{ diagnostics: string | null }>('SELECT diagnostics FROM trips WHERE id = ?', tripId).catch(() => null);
  return r?.diagnostics ?? null;
}
