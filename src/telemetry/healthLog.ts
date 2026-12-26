/**
 * Engine Health on the phone: stamps each drive, analyses it when it ends, keeps the learned baseline. All of it runs
 * in the background; the only screen is the card in Garage. The rules live in telemetry-core domain/health.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { cToF } from '../../packages/telemetry-core/src/domain/health/limits';
import { analyzeTripHealth, HEALTH_VERSION, type TripHealth, type TripStamp } from '../../packages/telemetry-core/src/domain/health/analyze';
import { applyTrip, emptyHealthState, HEALTH_STATE_VERSION, replayHealth, resolveModTag, type HealthState, type Verdict } from '../../packages/telemetry-core/src/domain/health/evaluate';
import { getSamples, getVehicleSetupSnapshot, healthDirty, listMods, rawDb, type TripSummary } from '../db/trips';
import { setSettings, settings } from './settings';

type Row = { trip_id: number; at: number; stamp: string | null; record: string | null };
export type HealthView = {
  state: HealthState | null;
  /** newest first */
  trips: { record: TripHealth; verdict: Verdict | null; stamp: TripStamp | null }[];
  /** older drives still being read in, for the progress line */
  backfill: { done: number; of: number } | null;
};

// ---- one job at a time: a trip ending, a tag edit and the backfill all rewrite the same baseline ----
let chain: Promise<unknown> = Promise.resolve();
const serial = <T,>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => undefined); return p; };

let view: HealthView = { state: null, trips: [], backfill: null };
const subs = new Set<() => void>();
const publish = (p: Partial<HealthView>) => { view = { ...view, ...p }; subs.forEach((f) => f()); };

// ---- during the drive ----
/** Merge something captured during a drive into its stamp (creates the row, which marks the trip as recorded with this feature). */
export const stampHealth = (tripId: number, at: number, patch: Partial<TripStamp>) => serial(async () => {
  const d = await rawDb();
  const old = await d.getFirstAsync<{ stamp: string | null }>('SELECT stamp FROM engine_health_trips WHERE trip_id = ?', tripId);
  const prev: TripStamp = old?.stamp ? JSON.parse(old.stamp) : {};
  if (patch.dtc && prev.dtc) { // several scans in one drive: keep every code seen
    const active = [...new Set([...prev.dtc.active, ...patch.dtc.active])];
    patch = { ...patch, dtc: { active, pending: [...new Set([...prev.dtc.pending, ...patch.dtc.pending])].filter((c) => !active.includes(c)) } };
  }
  await d.runAsync('INSERT INTO engine_health_trips (trip_id, at, stamp) VALUES (?, ?, ?) ON CONFLICT(trip_id) DO UPDATE SET stamp = excluded.stamp', tripId, at, JSON.stringify({ ...prev, ...patch }));
});

// ---- after the drive ----
async function tagFor(at: number, stamp: TripStamp | null, mods?: Awaited<ReturnType<typeof listMods>>) {
  return stamp?.mod_tag?.trim() || resolveModTag(at, settings().healthTags ?? [], mods ?? (await listMods()));
}

/** Analyse one finished trip and store its record. Null when it isn't a drive through the adapter. */
async function analyze(tripId: number): Promise<TripHealth | null> {
  const d = await rawDb();
  const row = await d.getFirstAsync<{ summary: string | null; started_at: number }>('SELECT summary, started_at FROM trips WHERE id = ?', tripId);
  const sum = row?.summary ? JSON.parse(row.summary) as TripSummary : null;
  if (!row || !sum || (sum.source ?? 'obd') !== 'obd') return null;
  const h = await d.getFirstAsync<{ stamp: string | null }>('SELECT stamp FROM engine_health_trips WHERE trip_id = ?', tripId);
  const stamp: TripStamp | null = h?.stamp ? JSON.parse(h.stamp) : null;
  const samples = await getSamples(tripId);
  if (!samples.length) return null;
  const setup = await getVehicleSetupSnapshot(tripId);
  const rec = analyzeTripHealth(samples, {
    trip_id: tripId, source: 'obd', short: sum.short === true, weather: sum.weather ?? null, stamp, mod_tag: await tagFor(row.started_at, stamp),
    iatLocation: setup?.iatLocation, coolantLimitF: cToF(settings().coolantHotC), oilPressureVerified: settings().verifiedSensors.includes('oilPress'),
  });
  await d.runAsync('INSERT INTO engine_health_trips (trip_id, at, record) VALUES (?, ?, ?) ON CONFLICT(trip_id) DO UPDATE SET at = excluded.at, record = excluded.record', tripId, rec.at, JSON.stringify(rec));
  return rec;
}

async function loadState(): Promise<HealthState | null> {
  const d = await rawDb();
  const rows = await d.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM app_meta WHERE key IN ('engine_health', 'engine_health_dirty')");
  if (rows.some((r) => r.key === 'engine_health_dirty')) return null;
  const raw = rows.find((r) => r.key === 'engine_health');
  const s = raw ? JSON.parse(raw.value) as HealthState : null;
  return s?.v === HEALTH_STATE_VERSION ? s : null;
}
async function saveState(s: HealthState) {
  await (await rawDb()).runAsync("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('engine_health', ?)", JSON.stringify(s));
}
async function records(): Promise<{ rec: TripHealth; stamp: TripStamp | null }[]> {
  const rows = await (await rawDb()).getAllAsync<Row>('SELECT * FROM engine_health_trips WHERE record IS NOT NULL ORDER BY at');
  return rows.map((r) => ({ rec: JSON.parse(r.record!) as TripHealth, stamp: r.stamp ? JSON.parse(r.stamp) as TripStamp : null })).filter((x) => x.rec.v === HEALTH_VERSION);
}

/** Re-learn from the stored records (they are a few KB each; the raw samples aren't needed). */
async function rebuild(): Promise<HealthState> {
  const d = await rawDb();
  // cleared before reading, so a trip deleted while this runs marks it dirty again; without a stored state it is rebuilt anyway
  await d.runAsync("DELETE FROM app_meta WHERE key IN ('engine_health', 'engine_health_dirty')");
  const mods = await listMods(), all = await records();
  for (const x of all) {
    const tag = await tagFor(x.rec.at, x.stamp, mods);
    if (tag === x.rec.mod_tag) continue;
    x.rec.mod_tag = tag;
    await d.runAsync('UPDATE engine_health_trips SET record = ? WHERE trip_id = ?', JSON.stringify(x.rec), Number(x.rec.trip_id));
  }
  const { state } = replayHealth(all.map((x) => x.rec));
  await saveState(state);
  return state;
}

/** A drive just ended. Never throws: health must not get in the way of saving or uploading the trip. */
export const processTrip = (tripId: number): Promise<Verdict | null> => serial(async () => {
  try {
    const rec = await analyze(tripId);
    if (!rec) return null;
    const cur = await loadState();
    // in order and nothing changed: one step. Anything else: re-learn from the records.
    const state = cur && rec.at > cur.last_at ? applyTrip(cur, rec).state : await rebuild();
    if (cur && rec.at > cur.last_at) await saveState(state);
    publish({ state, trips: subs.size ? await tripList() : view.trips });
    return state.latest;
  } catch { return null; }
});

const todo = async () => {
  const rows = await (await rawDb()).getAllAsync<{ id: number; record: string | null }>(
    `SELECT t.id, substr(h.record, 1, 12) AS record FROM trips t LEFT JOIN engine_health_trips h ON h.trip_id = t.id
     WHERE t.summary IS NOT NULL AND COALESCE(json_extract(t.summary, '$.source'), 'obd') = 'obd' ORDER BY t.started_at`);
  return rows.filter((r) => !r.record?.startsWith(`{"v":${HEALTH_VERSION},`) && !skipped.has(r.id)).map((r) => r.id);
};
/** trips that can't be analysed (no samples left): not tried again until the app restarts */
const skipped = new Set<number>();

/**
 * Read drives that have no record yet (recorded before this feature, or cut off by a crash), oldest first, so
 * learning starts from what the phone already has. Pauses while connected: reading a long drive takes a second or two.
 */
let busy = () => false;
export const setHealthBusy = (f: () => boolean) => { busy = f; };
let filling: Promise<void> | null = null;
export function backfill(): Promise<void> {
  if (filling || busy()) return filling ?? Promise.resolve();
  filling = (async () => {
    const ids = await serial(todo);
    let n = 0;
    for (const id of ids) {
      if (busy()) break;
      publish({ backfill: { done: n, of: ids.length } });
      const ok = await serial(() => analyze(id)).catch(() => null);
      if (ok) { n++; await serial(healthDirty); } else skipped.add(id);
      await new Promise((r) => setTimeout(r, 30)); // let the screens breathe between trips
    }
    publish({ backfill: null });
    if (n) await refresh(view.trips.length > 0);
  })().catch(() => publish({ backfill: null })).finally(() => { filling = null; });
  return filling;
}

async function tripList(): Promise<HealthView['trips']> {
  const all = await records();
  const { verdicts } = replayHealth(all.map((x) => x.rec));
  const byId = new Map(verdicts.map((v) => [String(v.trip_id), v]));
  return all.map((x) => ({ record: x.rec, stamp: x.stamp, verdict: byId.get(String(x.rec.trip_id)) ?? null })).reverse();
}
/** Load what the Garage card shows, re-learning first if trips, mods or tags changed. */
export const refresh = (withTrips = false) => serial(async () => {
  const state = (await loadState()) ?? (await rebuild());
  publish({ state, ...(withTrips ? { trips: await tripList() } : {}) });
});

// ---- edits from the drawer ----
/** Name the setup from now on (also the way to undo a tag that a logged mod set). */
export async function setCurrentTag(tag: string, at = Date.now()) {
  const t = tag.trim().slice(0, 60);
  if (!t) return;
  setSettings({ healthTags: [...(settings().healthTags ?? []), { tag: t, at }].slice(-50) });
  await refresh(true);
}
export const currentTag = async () => tagFor(Date.now(), null);
/** Correct one trip: its setup, or the gas station it ran on. Empty text = back to automatic. */
export async function editTrip(tripId: number, at: number, p: { mod_tag?: string; fuel_station_tag?: string }) {
  const clean = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v?.trim().slice(0, 60) || null])) as Partial<TripStamp>;
  await stampHealth(tripId, at, clean);
  await serial(async () => {
    if ('fuel_station_tag' in clean) {
      const d = await rawDb(), r = await d.getFirstAsync<{ record: string | null }>('SELECT record FROM engine_health_trips WHERE trip_id = ?', tripId);
      if (r?.record) { const rec = JSON.parse(r.record) as TripHealth; rec.conditions.fuel_station_tag = clean.fuel_station_tag ?? null; await d.runAsync('UPDATE engine_health_trips SET record = ? WHERE trip_id = ?', JSON.stringify(rec), tripId); }
    }
    await healthDirty();
  });
  await refresh(true);
}

/** What goes to Studio with a trip. Elevation, density altitude and grade hint at the place, so they need the GPS opt-in. */
export async function healthForBundle(tripId: number, gps: boolean): Promise<TripHealth | null> {
  const r = await (await rawDb()).getFirstAsync<{ stamp: string | null; record: string | null }>('SELECT stamp, record FROM engine_health_trips WHERE trip_id = ?', tripId).catch(() => null);
  if (!r?.stamp || !r.record) return null;
  const rec = JSON.parse(r.record) as TripHealth;
  if (!gps) rec.conditions = { ...rec.conditions, elevation_ft: null };
  return rec;
}

export function useHealth(withTrips: boolean): HealthView {
  const v = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => view);
  useEffect(() => { void refresh(withTrips).then(backfill).catch(() => undefined); }, [withTrips]);
  return v;
}
/** Seconds boost took to build on the last drive with a comparable pull (boostBuild.ts); null until there is one. */
export function useBoostBuild(): number | null {
  useEffect(() => { if (!view.state) void refresh().catch(() => undefined); }, []);
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => view.state?.boost_build?.sec ?? null);
}
