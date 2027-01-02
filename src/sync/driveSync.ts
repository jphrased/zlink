/**
 * Google Drive trip inbox (phone → Drive → ZLink Studio). One way: the phone stays the source of truth for
 * trips, mod tags and service logs; Studio only reads.
 *
 *   My Drive / ZLink / trips        <date> <mode> <uuid8>.zlink-trip   (+ optional .csv)
 *                    / baseline     my-z-baseline.json, mode22-channels.json, pedal-scans.json
 *                    / maintenance  service-log.json
 *
 * Every trip has a stable UUID. The bundle (telemetry-core) carries a revision and a SHA-256; the sync manifest
 * remembers what went up, so an unchanged trip is never uploaded again and an edited one (mod tags, notes, a new
 * debrief) goes up as revision N+1 of the SAME Drive file. The native side (modules/zlink-drive) uploads with
 * WorkManager: unmetered networks only by default, pre-generated Drive file ids and resumable sessions, so an
 * interrupted upload resumes instead of creating a duplicate.
 * Privacy: precise GPS and heart rate are separate opt-ins, all off by default.
 */
import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { buildTripBundle, BundleEvent, BUNDLE_EXT, canonicalJson, TripBundle, uuidV4 } from '../../packages/telemetry-core/src/bundle';
import { cueLabel, cueReport } from '../../packages/telemetry-core/src/shiftCues';
import { sha256 } from '../../packages/telemetry-core/src/sha256';
import { getDebrief, getInsights, getSamples, getTripDiagnosticsJson, getTripEvents, getVehicleSetupSnapshot, listMods, listTrips, rawDb, TripSummary, clearDrivePending, tripsPendingDrive } from '../db/trips';
import { listService } from '../db/garage';
import { buildProfile } from '../telemetry/baseline';
import { customChannels, scanReports } from '../telemetry/custom';
import { DRIVE_DEFAULTS, DriveSyncSettings, setSettings, settings } from '../telemetry/settings';
import { csvText } from '../db/export';
import { blackBox, tripDiagnostics } from '../telemetry/blackBox';
import { healthForBundle } from '../telemetry/healthLog';
import { tripReportMarkdown } from '../../packages/telemetry-core/src/diagnostics';

export type DriveNativeStatus = {
  connected: boolean; needsConsent: boolean; pending: number; state: string; attempts: number; unmeteredOnly: boolean;
  lastError: string | null; lastResult: string | null; bytes: number; total: number;
};
type NativeDrive = {
  connect(): Promise<{ connected: boolean }>;
  enqueue(jobJson: string, unmeteredOnly: boolean): void;
  syncNow(unmeteredOnly: boolean): void;
  status(): DriveNativeStatus;
  drainResults(): string;
  disconnect(): void;
};
let native: NativeDrive | null = requireOptionalNativeModule<NativeDrive>('ZLinkDrive');
/** tests swap in a fake uploader */
export function __setDriveNative(n: NativeDrive | null) { native = n; }

/**
 * Version written into trips recorded before the black box stored the recording app (keeps their checksums, so
 * Sync Now doesn't re-upload them). Newer trips carry the real "version (build N)" from diagnostics.app.
 */
export const APP_VERSION = '0.9.0';
const cfg = (): DriveSyncSettings => ({ ...DRIVE_DEFAULTS, ...(settings().drive ?? {}) });

type ManifestRow = { trip_id: number; uuid: string; revision: number; sha256: string | null; uploaded_rev: number | null; uploaded_sha: string | null; drive_file_id: string | null; status: string | null; error: string | null; queued_at: number | null; uploaded_at: number | null };

function outbox(): Directory {
  const d = new Directory(Paths.document, 'zlink-sync');
  try { (d as any).create?.({ intermediates: true, idempotent: true }); } catch {}
  return d;
}
function writeFile(name: string, text: string): File {
  const f = new File(outbox(), name);
  if (f.exists) f.delete();
  f.create();
  f.write(text);
  return f;
}
const pathOf = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));
const stamp = (t: number) => { const d = new Date(t); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`; };

/** Stable UUID for a trip (created once, kept in trips.uuid and the manifest). */
export async function tripUuid(tripId: number): Promise<string> {
  const d = await rawDb();
  const row = await d.getFirstAsync<{ uuid: string | null }>('SELECT uuid FROM trips WHERE id = ?', tripId);
  if (row?.uuid) return row.uuid;
  const u = uuidV4();
  await d.runAsync('UPDATE trips SET uuid = ? WHERE id = ?', u, tripId);
  return u;
}
export async function manifest(tripId: number): Promise<ManifestRow | null> {
  return (await rawDb()).getFirstAsync<ManifestRow>('SELECT * FROM sync_manifest WHERE trip_id = ?', tripId);
}

/** The bundle for one trip, as it would be uploaded now (revision given by the caller). */
export async function exportTripBundle(tripId: number, revision: number, include = { gps: cfg().gps, heartRate: cfg().heartRate }, exportedAt = Date.now()): Promise<TripBundle | null> {
  const d = await rawDb();
  const row = await d.getFirstAsync<{ summary: string | null; started_at: number; ended_at: number | null; mode: string | null; weather_json: string | null }>(
    'SELECT summary, started_at, ended_at, mode, weather_json FROM trips WHERE id = ?', tripId);
  if (!row?.summary) return null;
  const summary = JSON.parse(row.summary) as TripSummary;
  const samples = await getSamples(tripId);
  const snapshot = await getVehicleSetupSnapshot(tripId);
  const set = snapshot ?? settings();
  const mods = (await listMods()).filter((m) => m.at <= row.started_at);
  const setupTags = mods.filter((m) => m.kind === 'mod' || m.kind === 'setup').slice(0, 12).map((m) => m.title);
  const events: BundleEvent[] = [];
  for (const e of await getTripEvents(tripId)) {
    const sl = /^sl:(\w+):(\d)(\d)$/.exec(e.kind);
    if (sl) events.push({ t: e.t, kind: 'shiftLight', label: `${sl[2]}→${sl[3]} ${sl[1]}${e.ms != null ? ` · ${e.ms} ms cue→lock` : ''}${e.score ? ' · over-rev' : ''}`, value: e.ms, to: Number(sl[3]) });
    else if (e.kind.startsWith('cue:')) events.push({ t: e.t, kind: e.kind, label: cueLabel(e.kind) ?? e.kind, value: null });
    else events.push({ t: e.t, kind: e.kind, value: e.ms });
  }
  const bms = await d.getAllAsync<{ t: number }>('SELECT t FROM bookmarks WHERE trip_id = ? ORDER BY t', tripId).catch(() => []);
  for (const b of bms) events.push({ t: b.t, kind: 'bookmark', label: 'Bookmark' });
  for (const sh of summary.shifts ?? []) { const x = samples[sh.idx]; if (x) events.push({ t: x.t, kind: 'shift', label: `${sh.from}→${sh.to} ${sh.quality}`, value: sh.from, to: sh.to }); }
  for (const b of summary.boostRetention ?? []) events.push({ t: b.t, kind: 'boostRecovery', label: `${b.from}→${b.to} boost back in ${b.ms} ms`, value: b.ms, to: b.to });
  events.sort((a, b) => a.t - b.t);
  const [deb, ins] = await Promise.all([getDebrief(tripId), getInsights(tripId)]);
  // height above sea level narrows down where the drive began, so it goes with the GPS opt-in
  const weather = row.weather_json ? JSON.parse(row.weather_json) : null;
  if (!include.gps) for (const w of [weather, summary.weather]) if (w) delete w.elevationM;
  // Engine Health: only for drives recorded (or edited) with it, so older uploads keep their checksum
  const health = await healthForBundle(tripId, include.gps);
  if (health) (summary as TripSummary & { engineHealth?: unknown }).engineHealth = health;
  // drive black box: only on trips that recorded one (older trips keep their checksum; Studio derives gaps itself)
  const diagnostics = (await getTripDiagnosticsJson(tripId)) ? await tripDiagnostics(tripId, samples) : null;
  const appVersion = diagnostics?.app ?? APP_VERSION;
  return buildTripBundle({
    tripUuid: await tripUuid(tripId), revision, exportedAt, app: { version: appVersion, platform: 'android' },
    car: { model: '2025 Nissan Z (RZ34)', transmission: set.transmission, tireCircM: set.tireCircM, curbKg: set.curbKg, driverKg: set.driverKg, cdA: set.cdA, setupStatus: snapshot ? 'recorded' : 'unknown' },
    trip: { startedAt: row.started_at, endedAt: row.ended_at, mode: row.mode ?? summary.mode, source: summary.source ?? null, title: null, setupTags, notes: null },
    samples, summary: summary as unknown as Record<string, unknown>, events,
    ai: deb || ins ? { debrief: deb?.text ?? null, insights: ins?.insights ?? [], model: deb?.model ?? ins?.model ?? null } : null,
    weather, include, diagnostics,
  });
}

/** Bytes: about 35 minutes of driving. */
export const GZIP_OVER = 9_000_000;

/**
 * Queue one trip for Drive. Skips it if this exact content is already up; an edited trip becomes the next
 * revision. Returns what happened (for the UI and tests).
 */
export async function queueTrip(tripId: number): Promise<'queued' | 'unchanged' | 'missing' | 'off'> {
  if (!native) return 'off';
  const c = cfg();
  const d = await rawDb();
  const m = await manifest(tripId);
  const base = m?.uploaded_rev ?? 0;
  let rev = Math.max(1, base);
  let b = await exportTripBundle(tripId, rev);
  if (!b) return 'missing';
  const same = !!m?.uploaded_sha && m.uploaded_sha === b.checksum.value;
  if (same && !(await tripsPendingDrive(true)).includes(tripId)) return 'unchanged';
  if (m?.uploaded_rev && !same) { rev = m.uploaded_rev + 1; b = (await exportTripBundle(tripId, rev))!; } // content changed since it went up
  if (m?.sha256 === b.checksum.value && m.status === 'queued') return 'queued'; // already waiting
  const name = `${stamp(b.trip.startedAt)} ${b.trip.mode} ${b.tripUuid.slice(0, 8)}${BUNDLE_EXT}`;
  const f = writeFile(`${b.tripUuid}${BUNDLE_EXT}`, JSON.stringify(b));
  // gzipName: a drive over GZIP_OVER also gets a zipped copy (a ninth of the size). Claude's Drive access stops at 10 MB a file
  native.enqueue(JSON.stringify({
    gzipName: name.replace(BUNDLE_EXT, '.json.gz'), gzipOver: GZIP_OVER,
    key: `trip:${b.tripUuid}`, localPath: pathOf(f.uri), name, folder: 'trips', mime: 'application/json', revision: rev, sha256: b.checksum.value,
    description: `ZLink trip ${b.tripUuid} revision ${rev}`, appProperties: { zlinkTrip: b.tripUuid, revision: String(rev), sha256: b.checksum.value, schema: String(b.schema) },
  }), c.unmeteredOnly);
  // <trip>-report.md next to the bundle: trip header + "Diagnostics & Data Gaps", ready to paste into Claude / Gemini
  const diag = b.diagnostics ?? (await tripDiagnostics(tripId));
  if (diag) {
    const s = b.summary as Partial<TripSummary>;
    const md = tripReportMarkdown({ id: b.tripUuid.slice(0, 8), startedAt: b.trip.startedAt, endedAt: b.trip.endedAt, mode: b.trip.mode, source: b.trip.source, distanceKm: s.distanceKm ?? null, maxRpm: s.maxRpm ?? null, maxBoostKpa: s.maxBoost ?? null, maxOilC: s.maxOil ?? null, maxCoolantC: s.maxCoolant ?? null, pushScore: s.hardScore ?? null, appVersion: diag.app ?? b.app.version }, diag) + cueReport(b.events, b.trip.startedAt);
    const rf = writeFile(`${b.tripUuid}-report.md`, md);
    native.enqueue(JSON.stringify({ key: `report:${b.tripUuid}`, localPath: pathOf(rf.uri), name: name.replace(BUNDLE_EXT, '-report.md'), folder: 'trips', mime: 'text/markdown', revision: rev, sha256: `report-${b.checksum.value}`, appProperties: { zlinkTrip: b.tripUuid, zlinkReport: '1' } }), c.unmeteredOnly);
  }
  if (c.csv) {
    const csv = writeFile(`${b.tripUuid}.csv`, csvText(await getSamples(tripId), { gps: c.gps, heartRate: c.heartRate }));
    native.enqueue(JSON.stringify({ key: `csv:${b.tripUuid}`, localPath: pathOf(csv.uri), name: name.replace(BUNDLE_EXT, '.csv'), folder: 'trips', mime: 'text/csv', revision: rev, sha256: `csv-${b.checksum.value}`, appProperties: { zlinkTrip: b.tripUuid } }), c.unmeteredOnly);
  }
  await d.runAsync(
    `INSERT INTO sync_manifest (trip_id, uuid, revision, sha256, status, queued_at) VALUES (?, ?, ?, ?, 'queued', ?)
     ON CONFLICT(trip_id) DO UPDATE SET revision = excluded.revision, sha256 = excluded.sha256, status = 'queued', error = NULL, queued_at = excluded.queued_at`,
    tripId, b.tripUuid, rev, b.checksum.value, Date.now());
  return 'queued';
}

/** My Z Baseline, discovered Mode 22 channels and the service log: overwritten in place when they change. */
export async function queueDocs(): Promise<string[]> {
  if (!native) return [];
  const c = cfg();
  const [trips, mods, service] = await Promise.all([listTrips(false), listMods(), listService()]);
  const docs: { key: string; folder: string; file: string; body: unknown }[] = [
    { key: 'baseline', folder: 'baseline', file: 'my-z-baseline.json', body: { kind: 'zlink-baseline', profile: buildProfile(trips, mods), mods } },
    { key: 'mode22', folder: 'baseline', file: 'mode22-channels.json', body: { kind: 'zlink-mode22-channels', channels: customChannels() } },
    ...(Object.keys(scanReports()).length ? [{ key: 'scans', folder: 'baseline', file: 'pedal-scans.json', body: { kind: 'zlink-pedal-scans', scans: scanReports() } }] : []),
    { key: 'maintenance', folder: 'maintenance', file: 'service-log.json', body: { kind: 'zlink-service-log', schedule: settings().serviceSchedule, entries: service, fuel: mods.filter((m) => m.kind === 'fuel') } },
  ];
  const d = await rawDb();
  const queued: string[] = [];
  for (const doc of docs) {
    const text = canonicalJson(doc.body);
    const sha = sha256(text);
    const row = await d.getFirstAsync<{ uploaded_sha: string | null; sha256: string | null }>('SELECT uploaded_sha, sha256 FROM sync_docs WHERE name = ?', doc.key);
    if (row?.uploaded_sha === sha || row?.sha256 === sha) continue;
    const f = writeFile(doc.file, JSON.stringify({ ...(doc.body as object), exportedAt: Date.now(), sha256: sha }, null, 1));
    native.enqueue(JSON.stringify({ key: `doc:${doc.key}`, localPath: pathOf(f.uri), name: doc.file, folder: doc.folder, mime: 'application/json', revision: 0, sha256: sha, appProperties: { zlinkDoc: doc.key, sha256: sha } }), c.unmeteredOnly);
    await d.runAsync(`INSERT INTO sync_docs (name, sha256, queued_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET sha256 = excluded.sha256, queued_at = excluded.queued_at`, doc.key, sha, Date.now());
    queued.push(doc.key);
  }
  return queued;
}

/** Apply what the uploader finished since last time (marks trips/docs as up, with their Drive file ids). */
export async function applyResults(): Promise<number> {
  if (!native) return 0;
  let arr: { key: string; revision?: number; sha256?: string; fileId?: string; status: string; error?: string; stack?: string; attempt?: number; at: number }[] = [];
  try { arr = JSON.parse(native.drainResults() || '[]'); } catch {}
  const d = await rawDb();
  for (const r of arr) {
    // drive black box: DriveSyncWorker retries and failures (they land in the trip being recorded, or the next one)
    if (r.status !== 'uploaded') {
      const what = r.key === '*' ? 'Drive sync' : `Drive upload ${r.key.replace(/:(.{8}).*/, ':$1')}`;
      blackBox.event(r.status === 'retry' ? 'syncRetry' : 'syncError', `${what}: ${r.status}${r.attempt != null ? ` (attempt ${r.attempt})` : ''}${r.error ? `: ${r.error}` : ''}`, r.at || Date.now());
      if (r.stack) blackBox.exception('DriveSyncWorker (Kotlin)', { name: 'DriveSyncWorker', message: r.error ?? r.status, stack: r.stack }, r.at || Date.now());
      if (r.key === '*') continue;
    }
    if (r.key.startsWith('trip:')) {
      const uuid = r.key.slice(5);
      if (r.status === 'uploaded') await d.runAsync(`UPDATE sync_manifest SET uploaded_rev = ?, uploaded_sha = ?, drive_file_id = ?, status = CASE WHEN sha256 = ? THEN 'synced' ELSE status END, error = NULL, uploaded_at = ? WHERE uuid = ?`, r.revision ?? 1, r.sha256 ?? null, r.fileId ?? null, r.sha256 ?? '', r.at, uuid);
      else await d.runAsync(`UPDATE sync_manifest SET status = 'error', error = ? WHERE uuid = ?`, r.error ?? r.status, uuid);
    } else if (r.key.startsWith('doc:') && r.status === 'uploaded') {
      await d.runAsync('UPDATE sync_docs SET uploaded_sha = ?, drive_file_id = ?, uploaded_at = ? WHERE name = ?', r.sha256 ?? null, r.fileId ?? null, r.at, r.key.slice(4));
    }
  }
  return arr.length;
}

/** Called by the engine when a trip is finalized. */
const finalizingDrive = new Map<number, Promise<'queued' | 'unchanged' | 'missing' | 'off' | 'error'>>();
export function onTripFinished(tripId: number) {
  const existing = finalizingDrive.get(tripId);
  if (existing) return existing;
  const p = (async (): Promise<'queued' | 'unchanged' | 'missing' | 'off' | 'error'> => {
    try {
      const c = cfg();
      if (!native || !c.enabled || !c.auto) { await clearDrivePending(tripId); return 'off'; }
      await applyResults();
      const r = await queueTrip(tripId);
      if (r !== 'off') await clearDrivePending(tripId);
      await queueDocs().catch(() => undefined);
      return r;
    } catch { return 'error'; }
  })();
  finalizingDrive.set(tripId,p);
  void p.finally(() => finalizingDrive.delete(tripId));
  return p;
}
export async function catchUpDrive() {
  for (const id of await tripsPendingDrive()) await onTripFinished(id);
}

/** Garage → Sync Now: queue every finished trip not yet up (or edited since), plus the docs, and start right away. */
export async function syncNow(): Promise<{ queued: number; unchanged: number }> {
  if (!native) return { queued: 0, unchanged: 0 };
  await applyResults();
  let queued = 0, unchanged = 0;
  for (const t of await listTrips(false)) {
    const r = await queueTrip(t.id);
    if (r === 'queued') queued++; else if (r === 'unchanged') unchanged++;
  }
  queued += (await queueDocs()).length;
  native.syncNow(cfg().unmeteredOnly);
  return { queued, unchanged };
}

export type SyncBadge = { tone: 'off' | 'ok' | 'pending' | 'error' | 'consent'; label: string; detail: string; synced: number; waiting: number };

/** Status badge for Garage → Cloud & Backup. */
export async function syncStatus(): Promise<SyncBadge> {
  const c = cfg();
  if (!native) return { tone: 'off', label: 'NOT AVAILABLE', detail: 'This build has no Drive uploader.', synced: 0, waiting: 0 };
  await applyResults();
  const n = native.status();
  const d = await rawDb();
  const rows = await d.getAllAsync<{ status: string | null; n: number }>('SELECT status, COUNT(*) AS n FROM sync_manifest GROUP BY status');
  const count = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
  const synced = count('synced'), waiting = count('queued'), errors = count('error');
  if (!c.enabled) return { tone: 'off', label: 'OFF', detail: 'Connect Google Drive to send trips to ZLink Studio.', synced, waiting };
  if (n.needsConsent) return { tone: 'consent', label: 'RECONNECT', detail: 'Google needs you to approve Drive access again.', synced, waiting };
  if (errors && !n.pending) return { tone: 'error', label: `${errors} FAILED`, detail: n.lastError ?? 'Some uploads failed; Sync Now retries.', synced, waiting };
  if (n.pending || waiting) {
    const pct = n.total > 0 && n.bytes >= 0 ? ` · ${Math.round((n.bytes / n.total) * 100)}%` : '';
    const why = n.state === 'ENQUEUED' && n.unmeteredOnly ? 'waiting for Wi-Fi' : n.state === 'RUNNING' ? `uploading${pct}` : n.state.toLowerCase();
    return { tone: 'pending', label: `${Math.max(n.pending, waiting)} WAITING`, detail: why, synced, waiting };
  }
  return { tone: 'ok', label: 'UP TO DATE', detail: `${synced} trip${synced === 1 ? '' : 's'} in Drive`, synced, waiting };
}

export async function connectDrive(): Promise<{ ok: boolean; error?: string }> {
  if (!native) return { ok: false, error: 'This build has no Drive uploader.' };
  try {
    const r = await native.connect();
    if (r.connected) setSettings({ drive: { ...cfg(), enabled: true } });
    return { ok: r.connected };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
}

/** Stop syncing and forget Drive ids on the phone. Files already in Drive stay (delete them in Drive if you want). */
export async function disconnectDrive() {
  native?.disconnect();
  setSettings({ drive: { ...cfg(), enabled: false } });
  const d = await rawDb();
  await d.runAsync('DELETE FROM sync_manifest');
  await d.runAsync('DELETE FROM sync_docs');
}

export function setDriveOption(p: Partial<DriveSyncSettings>) {
  const next = { ...cfg(), ...p };
  setSettings({ drive: next });
  if (native && next.enabled && p.unmeteredOnly !== undefined) native.syncNow(next.unmeteredOnly); // apply the new network rule to waiting uploads
}
