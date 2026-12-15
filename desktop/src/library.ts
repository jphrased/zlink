/**
 * Studio's trip library and sync pipeline.
 *
 * Every bundle is validated (format, schema, columns, SHA-256) before it is shown or cached. One entry per trip
 * UUID (the id INSIDE the bundle, not the file name), so Sync Now, auto-sync, both sources and Import Trip File
 * all land on the same trip; the highest revision wins. The same revision with a different checksum is a
 * conflict: both are kept and flagged. A file that fails validation never replaces the last valid copy.
 *
 * Sources, all through the same `processFiles` pipeline:
 *  - the Google Drive for Desktop folder (…\My Drive\ZLink\trips, found automatically or typed in);
 *  - Studio's own Google Drive sign-in (My Drive/ZLink/trips resolved by name, or a saved folder id);
 *  - Import Trip File / drag-and-drop.
 * `-report.md` (Engineer Report) and `.csv` companions attach to their trip by name; they never make a trip.
 * Validated bundles and reports are cached in the app data folder, so trips open offline after a restart.
 */
import { useSyncExternalStore } from 'react';
import { BUNDLE_EXT, compareRevisions, parseTripBundle, type TripBundle } from '@core/bundle';
import { demoTrip, pullPair } from '@core/fixtures';
import { isTauri, native, prefs, type DriveStatus, type InboxFile, type Probe } from './platform';
import { classify, countResult, emptyTally, matchCompanion, summarize, type ImportResult, type SyncTally } from './syncCore';

export type Origin = 'demo' | 'inbox' | 'drive' | 'cache' | 'drop';
export type Entry = {
  id: string; // uuid, or uuid#checksum8 for a conflicting copy
  bundle: TripBundle;
  origin: Origin;
  file: string | null;
  sizeBytes: number;
  conflict: boolean;
  /**
   * Set while this copy is only in memory because writing its offline copy failed. `supersedes` = the older
   * cached files that stay on disk (the last good offline copy) until this one is saved and verified.
   */
  unsaved?: { error: string; supersedes: string[] };
};
export type Companion = {
  reportName?: string; reportText?: string; reportKey?: string;
  /** the report is shown but its offline copy could not be saved (retried on the next sync / Retry) */
  reportUnsaved?: string;
  csv?: { name: string; path?: string; driveId?: string };
};
export type Problem = { file: string; error: string; at: number };
export type LastSync = { at: number; where: string[]; text: string; tone: 'good' | 'info' | 'warn' | 'bad'; manual: boolean };
type State = {
  entries: Entry[]; problems: Problem[];
  inboxDir: string | null; probe: Probe | null;
  drive: DriveStatus | null; driveFolderId: string | null; driveFolders: { id: string; label: string }[];
  syncing: boolean; progress: string | null; lastSync: LastSync | null; lastChange: LastSync | null;
  companions: Record<string, Companion>;
  /** the newest trip that arrived from a source during this session (App opens it if idle) */
  arrived: { id: string; at: number } | null;
  started: boolean;
  cachePath: string;
};

type CompanionMeta = Record<string, Omit<Companion, 'reportText'>>;
let state: State = {
  entries: [], problems: [], inboxDir: prefs.get<string | null>('inboxDir', null), probe: null,
  drive: null, driveFolderId: prefs.get<string | null>('driveFolderId', null), driveFolders: [],
  syncing: false, progress: null, lastSync: prefs.get<LastSync | null>('lastSync', null), lastChange: prefs.get<LastSync | null>('lastChange', null),
  companions: prefs.get<CompanionMeta>('companions', {}), arrived: null, started: false, cachePath: '',
};
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useLibrary = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
export const getLibrary = () => state;

const cacheName = (b: TripBundle, conflict: boolean) => `${b.tripUuid}.r${b.revision}${conflict ? '.' + b.checksum.value.slice(0, 8) : ''}${BUNDLE_EXT}`;
const reportCacheName = (id: string) => `${id}.report.md`;
const sortEntries = (xs: Entry[]) => [...xs].sort((a, b) => b.bundle.trip.startedAt - a.bundle.trip.startedAt);
const problem = (file: string, error: string) => set({ problems: [{ file, error, at: Date.now() }, ...state.problems.filter((p) => p.file !== file)].slice(0, 30) });
const clearProblem = (file: string) => { if (state.problems.some((p) => p.file === file)) set({ problems: state.problems.filter((p) => p.file !== file) }); };

function setCompanion(id: string, c: Companion) {
  const companions = { ...state.companions, [id]: { ...state.companions[id], ...c } };
  set({ companions });
  const meta: CompanionMeta = {};
  for (const [k, v] of Object.entries(companions)) { const { reportText: _t, ...rest } = v; meta[k] = rest; }
  prefs.set('companions', meta);
}

const errText = (e: unknown) => String(e).replace(/^Error: /, '');

/** Text of entries whose offline copy failed, so Retry can save them without the source (kept in memory only). */
const unsavedText = new Map<string, string>();
/** "r1" etc.: which revision of this trip is safely on disk while a newer one is unsaved (null = none yet). */
export function offlineRevision(e: Entry): number | null {
  if (!e.unsaved) return e.origin === 'demo' ? null : e.bundle.revision;
  const revs = e.unsaved.supersedes.map((n) => /\.r(\d+)[.]/.exec(n)?.[1]).filter(Boolean).map(Number);
  return revs.length ? Math.max(...revs) : null;
}

/**
 * Every change to the library goes through one queue: automatic sync, Sync Now, manual import, Retry and the
 * startup cache load can overlap (a drop during a sync), and two writers racing on the same trip could otherwise
 * delete the copy the other just promoted.
 */
let ingestQ: Promise<unknown> = Promise.resolve();
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const r = ingestQ.then(fn);
  ingestQ = r.catch(() => undefined);
  return r;
}

/**
 * Writes one offline copy. `cache_put` writes a temp file, reads it back and compares, then renames it into
 * place, so a rejected promise means the new copy is NOT on disk. Returns the error text, or null when saved.
 */
async function saveOffline(name: string, text: string): Promise<string | null> {
  try { await native.cachePut(name, text); return null; } catch (e) { return errText(e) || 'write failed'; }
}

/**
 * Persist `entry`, then (only once that succeeded) remove the older cached files it replaces. If the write
 * fails the older files stay, so the last good revision still opens offline after a restart.
 */
async function persistEntry(entry: Entry, text: string, supersedes: string[]): Promise<string | null> {
  if (entry.origin === 'demo' || entry.origin === 'cache') return null;
  const error = await saveOffline(cacheName(entry.bundle, entry.conflict), text);
  if (error) {
    entry.unsaved = { error, supersedes };
    unsavedText.set(entry.id, text);
    return error;
  }
  delete entry.unsaved;
  unsavedText.delete(entry.id);
  for (const old of supersedes) native.cacheRemove(old).catch(() => undefined);
  return null;
}

export type IngestOutcome = { result: ImportResult; id: string | null; error?: string; cacheError?: string };

/**
 * Add one bundle's text. `cacheError` = it is shown but its offline copy could not be saved.
 * Validation (format, schema, checksum) happens before anything is promoted; an invalid file never replaces a copy.
 */
export function ingest(text: string, origin: Origin, file: string | null): Promise<IngestOutcome> {
  return queued(() => ingestNow(text, origin, file));
}
async function ingestNow(text: string, origin: Origin, file: string | null): Promise<IngestOutcome> {
  const r = parseTripBundle(text);
  if (!r.ok) {
    problem(file ?? '(dropped file)', r.error);
    return { result: 'invalid', id: null, error: r.error };
  }
  const b = r.bundle;
  if (file) clearProblem(file);
  const cur = state.entries.find((e) => e.id === b.tripUuid);
  const entry: Entry = { id: b.tripUuid, bundle: b, origin, file, sizeBytes: text.length, conflict: false };
  const done = (result: ImportResult, cacheError: string | null): IngestOutcome =>
    (cacheError ? { result, id: b.tripUuid, cacheError } : { result, id: b.tripUuid });
  if (!cur) {
    set({ entries: sortEntries([...state.entries, entry]), ...(origin !== 'demo' && origin !== 'cache' ? { arrived: { id: b.tripUuid, at: Date.now() } } : {}) });
    return done('added', await persistEntry(entry, text, []));
  }
  const cmp = compareRevisions(cur.bundle, b);
  if (cmp === 'newer' && origin === 'cache') {
    // Startup: two committed revisions on disk (an earlier session exited between saving the new one and removing
    // the old). The newer valid one wins; the older file is no longer needed.
    set({ entries: sortEntries(state.entries.map((e) => (e.id === b.tripUuid ? entry : e))) });
    if (cur.origin === 'cache' && cur.file) native.cacheRemove(cur.file).catch(() => undefined);
    return done('updated', null);
  }
  if (cmp === 'older' && origin === 'cache' && cur.origin === 'cache' && file) {
    native.cacheRemove(file).catch(() => undefined); // stale older revision left by an interrupted replacement
    return { result: 'older', id: b.tripUuid };
  }
  if (cmp === 'newer') {
    // Old cached files to drop once the new one is safely on disk: the current revision's file, plus anything
    // the current (unsaved) entry was itself still waiting to replace.
    const supersedes = cur.origin === 'demo' ? [] : [...new Set([...(cur.unsaved?.supersedes ?? []), ...(cur.unsaved ? [] : [cacheName(cur.bundle, false)])])];
    set({ entries: sortEntries(state.entries.map((e) => (e.id === b.tripUuid ? entry : e))) });
    return done('updated', await persistEntry(entry, text, supersedes));
  }
  if (cmp === 'older') return { result: 'older', id: b.tripUuid };
  if (cmp === 'same') {
    if (!cur.unsaved || origin === 'cache') return { result: 'unchanged', id: b.tripUuid };
    // Same revision again while its offline copy is still missing: retry the save.
    const error = await persistEntry(cur, text, cur.unsaved.supersedes);
    set({ entries: [...state.entries] });
    return done('updated', error);
  }
  const cid = `${b.tripUuid}#${b.checksum.value.slice(0, 8)}`;
  if (state.entries.some((e) => e.id === cid)) return { result: 'unchanged', id: b.tripUuid };
  const c: Entry = { ...entry, id: cid, conflict: true };
  set({ entries: sortEntries([...state.entries, c]) });
  return done('conflict', await persistEntry(c, text, []));
}

export function removeEntry(id: string) {
  const e = state.entries.find((x) => x.id === id);
  if (!e) return;
  set({ entries: state.entries.filter((x) => x.id !== id) });
  unsavedText.delete(id);
  if (e.origin !== 'demo') {
    for (const name of [cacheName(e.bundle, e.conflict), ...(e.unsaved?.supersedes ?? [])]) native.cacheRemove(name).catch(() => undefined);
  }
  seen.clear(); // so the next sync re-reads the folder and a removed trip that is still in Drive comes back
}

/** Try Demo: the simulated demo drive plus two comparable pull sessions (badged DEMO everywhere). */
export async function loadDemos(): Promise<string | null> {
  const [a, b] = pullPair();
  let first: string | null = null;
  for (const x of [demoTrip(), a, b]) { const r = await ingest(JSON.stringify(x), 'demo', null); first ??= r.id; }
  return first;
}
export const isDemo = (e: Entry) => e.origin === 'demo' || e.bundle.trip.source === 'sim';

// ---------------------------------------------------------------- the one import pipeline

/** A file from any source. `version` changes when the file does (so unchanged files aren't re-read). */
export type SourceFile = {
  key: string; name: string; version: string; origin: Origin;
  read: () => Promise<string>;
  csv?: { path?: string; driveId?: string };
};

/** Files already imported at this version (bundles) or attached (companions). */
const seen = new Map<string, string>();
/** bundle file stem → trip uuid, so companions match the exact bundle they were written with */
const stemToId = new Map<string, string>(Object.entries(prefs.get<Record<string, string>>('stems', {})));
const rememberStem = (stem: string, id: string) => { if (stemToId.get(stem) === id) return; stemToId.set(stem, id); prefs.set('stems', Object.fromEntries(stemToId)); };

/** Retry every offline copy that failed to save this session (trip bundles and reports). */
export async function retryUnsaved(): Promise<{ saved: number; failed: number }> {
  let saved = 0, failed = 0;
  for (const e of state.entries.filter((x) => x.unsaved)) {
    const text = unsavedText.get(e.id);
    if (!text) continue;
    const err = await queued(() => persistEntry(e, text, e.unsaved!.supersedes));
    if (err) failed++; else { saved++; if (e.file) clearProblem(e.file); }
  }
  for (const [id, c] of Object.entries(state.companions)) {
    if (!c.reportUnsaved || !c.reportText) continue;
    const err = await saveOffline(reportCacheName(id), c.reportText);
    setCompanion(id, { reportUnsaved: err ?? undefined });
    if (err) failed++; else { saved++; if (c.reportName) clearProblem(c.reportName); }
  }
  set({ entries: [...state.entries] });
  return { saved, failed };
}

export async function processFiles(files: SourceFile[], tally: SyncTally) {
  const items = files.map((f) => ({ f, c: classify(f.name) })).filter((x) => x.c);
  const bundles = items.filter((x) => x.c!.kind === 'bundle');
  let k = 0;
  for (const { f, c } of bundles) {
    k++;
    if (seen.get(f.key) === f.version) { tally.unchanged++; continue; }
    set({ progress: `Importing ${f.name} (${k}/${bundles.length})` });
    try {
      const r = await ingest(await f.read(), f.origin, f.name);
      if (r.result === 'invalid') { tally.errors.push({ file: f.name, error: r.error ?? 'invalid bundle' }); continue; }
      if (r.cacheError) {
        // Shown for this session, but NOT reported as a successful import: the offline copy failed. The file
        // stays unseen so the next sync retries the save; the previous cached revision is kept until then.
        tally.cacheFailed.push({ file: f.name, error: r.cacheError });
        problem(f.name, `Offline copy not saved (${r.cacheError}). The previous saved copy is kept; Studio retries on the next sync.`);
        if (r.id) rememberStem(c!.stem, r.id);
        continue;
      }
      countResult(tally, r.result);
      seen.set(f.key, f.version);
      if (r.id) rememberStem(c!.stem, r.id);
    } catch (e) {
      const error = errText(e);
      tally.errors.push({ file: f.name, error }); problem(f.name, error);
    }
  }
  const tripIds = state.entries.filter((e) => !e.conflict && e.origin !== 'demo').map((e) => e.id);
  for (const { f, c } of items.filter((x) => x.c!.kind !== 'bundle')) {
    const id = matchCompanion(c!, stemToId, tripIds);
    if (!id) { tally.waiting++; continue; } // kept for the next sync: the bundle may still be uploading
    const have = state.companions[id];
    if (c!.kind === 'csv') {
      const fresh = !have?.csv || have.csv.name !== f.name;
      setCompanion(id, { csv: { name: f.name, ...f.csv } });
      if (fresh) tally.csvsAttached++;
      continue;
    }
    if (seen.get(f.key) === f.version && have?.reportText) continue;
    try {
      set({ progress: `Reading ${f.name}` });
      const text = await f.read();
      const changed = have?.reportText !== text;
      // the report is attached for this session either way; its offline copy must be saved before it counts
      const saveErr = changed || have?.reportUnsaved ? await saveOffline(reportCacheName(id), text) : null;
      setCompanion(id, { reportName: f.name, reportText: text, reportKey: f.key, reportUnsaved: saveErr ?? undefined });
      if (saveErr) {
        tally.cacheFailed.push({ file: f.name, error: saveErr });
        problem(f.name, `Offline copy of the report not saved (${saveErr}). The previous saved report is kept; Studio retries on the next sync.`);
        continue; // not marked seen: retried next sync
      }
      if (changed) tally.reportsAttached++;
      seen.set(f.key, f.version);
      clearProblem(f.name);
    } catch (e) {
      const error = String(e).replace(/^Error: /, '');
      tally.errors.push({ file: f.name, error }); problem(f.name, error);
    }
  }
}

// ---------------------------------------------------------------- Sync Now / auto-sync

/** lastSync = the latest check; lastChange = the latest one that changed something or failed. */
function record(last: LastSync) {
  const change = last.text !== 'Up to date' ? last : state.lastChange;
  prefs.set('lastSync', last); prefs.set('lastChange', change);
  set({ lastSync: last, lastChange: change });
}

let running: Promise<LastSync> | null = null;
let lastDriveList = 0;
const DRIVE_AUTO_MS = 60_000;

/** One pass over every configured source. Manual (Sync Now) and automatic runs share this. */
export function syncNow(opts: { auto?: boolean } = {}): Promise<LastSync> {
  if (running) return running;
  running = (async () => {
    set({ syncing: true, progress: 'Checking…' });
    const tally = emptyTally();
    const where: string[] = [];
    try {
      if (isTauri()) {
        if (!state.inboxDir) {
          const probe = await native.inboxProbe().catch(() => null);
          set({ probe });
          if (probe?.found.length) { prefs.set('inboxDir', probe.found[0]); set({ inboxDir: probe.found[0] }); }
        }
        if (state.inboxDir) {
          const dir = state.inboxDir;
          where.push(dir);
          try {
            const files: InboxFile[] = await native.scanFolder(dir);
            clearProblem(dir);
            await processFiles(files.map((f) => ({
              key: f.path, name: f.name, version: `${f.modified_ms}:${f.size}`, origin: 'inbox' as Origin,
              read: () => (f.kind === 'report' ? native.readReport(f.path) : native.readBundle(f.path)),
              csv: { path: f.path },
            })), tally);
          } catch (e) {
            const error = String(e).replace(/^Error: /, '');
            tally.errors.push({ file: dir, error }); problem(dir, error);
          }
        }
        const drive = state.drive ?? await native.driveStatus().catch(() => null);
        if (drive && drive !== state.drive) set({ drive });
        if (drive?.connected && (!opts.auto || Date.now() - lastDriveList > DRIVE_AUTO_MS)) {
          set({ progress: 'Listing Google Drive…' });
          try {
            const l = await native.driveList(state.driveFolderId);
            lastDriveList = Date.now();
            const label = state.driveFolderId ? `folder ${state.driveFolderId}` : 'My Drive/ZLink/trips';
            where.push(`Google Drive${l.account ? ` (${l.account})` : ''} · ${label}`);
            set({ driveFolders: l.folders, drive: { ...drive, email: l.account ?? drive.email } });
            clearProblem('Google Drive');
            if (!l.folders.length) {
              const error = drive.scope === 'file'
                ? 'No ZLink/trips folder visible to Studio in this Google account. Check it is the same account as the phone, or reconnect with full read-only access.'
                : 'No My Drive/ZLink/trips folder in this Google account. Check it is the same account the phone syncs to.';
              tally.errors.push({ file: 'Google Drive', error }); problem('Google Drive', error);
            }
            await processFiles(l.files.map((f) => ({
              key: `drive:${f.id}`, name: f.name, version: f.md5 || `${f.modifiedTime}:${f.size}`, origin: 'drive' as Origin,
              read: () => native.driveDownload(f.id), csv: { driveId: f.id },
            })), tally);
          } catch (e) {
            const error = String(e).replace(/^Error: /, '');
            tally.errors.push({ file: 'Google Drive', error }); problem('Google Drive', error);
            if (/Connect Google Drive again/.test(error)) set({ drive: await native.driveStatus().catch(() => null) });
          }
        } else if (drive?.connected) where.push(`Google Drive${drive.email ? ` (${drive.email})` : ''} · checked ${Math.round((Date.now() - lastDriveList) / 1000)} s ago`);
      }
      const last: LastSync = { at: Date.now(), where, ...summarize(tally), manual: !opts.auto };
      if (!where.length && isTauri()) Object.assign(last, { text: 'No trips folder or Google account set up yet', tone: 'warn' });
      record(last);
      return last;
    } finally {
      set({ syncing: false, progress: null });
      running = null;
    }
  })();
  return running;
}

/** Import Trip File / drag-and-drop: the same validation, dedupe and companion rules as sync. */
export async function importFiles(files: { name: string; read: () => Promise<string> }[]): Promise<LastSync> {
  const tally = emptyTally();
  const unknown = files.filter((f) => !classify(f.name));
  for (const f of unknown) tally.errors.push({ file: f.name, error: 'not a .zlink-trip bundle, -report.md or .csv' });
  await processFiles(files.filter((f) => classify(f.name)).map((f, i) => ({ key: `drop:${Date.now()}:${i}`, name: f.name, version: '0', origin: 'drop' as Origin, read: f.read })), tally);
  set({ progress: null });
  const last: LastSync = { at: Date.now(), where: [`Imported ${files.length === 1 ? files[0].name : `${files.length} files`}`], ...summarize(tally), manual: true };
  record(last);
  return last;
}

export function setInboxDir(dir: string | null) {
  prefs.set('inboxDir', dir);
  set({ inboxDir: dir });
  syncNow();
}
export function setDriveFolderId(id: string | null) {
  prefs.set('driveFolderId', id);
  set({ driveFolderId: id });
  lastDriveList = 0;
  syncNow();
}
export async function refreshDrive() { set({ drive: await native.driveStatus().catch(() => null) }); }
export async function connectDrive(readonly: boolean) {
  const drive = await native.driveConnect(readonly);
  set({ drive });
  lastDriveList = 0;
  return syncNow();
}
export async function disconnectDrive() { await native.driveDisconnect(); set({ drive: await native.driveStatus().catch(() => null), driveFolders: [] }); }
export async function reprobe() { const probe = await native.inboxProbe().catch(() => null); set({ probe }); return probe; }

/** Startup: cached trips and reports first (offline), then the sources. Demos only on Try Demo. */
export async function startLibrary() {
  if (state.started) return;
  set({ started: true, cachePath: await native.cachePath() });
  // Deterministic restore: newest revision first, so for every trip the newest VALID committed copy wins and an
  // unreadable or damaged file (shown as a problem) falls back to the previous one. In-progress temp files (.part)
  // are never listed, so a replacement interrupted mid-write leaves the old revision as it was.
  const listed = await native.cacheList().catch(() => [] as InboxFile[]);
  const revOf = (n: string) => Number(/\.r(\d+)[.]/.exec(n)?.[1] ?? 0);
  for (const f of [...listed].sort((a, b) => revOf(b.name) - revOf(a.name) || a.name.localeCompare(b.name))) {
    let text: string;
    try { text = await native.cacheRead(f.name); } catch (e) { problem(f.name, `Offline copy unreadable (${errText(e)}); an older saved copy is used if there is one.`); continue; }
    const r = await ingest(text, 'cache', f.name);
    if (r.result === 'invalid') problem(f.name, `Offline copy damaged (${r.error}); an older saved copy is used if there is one.`);
  }
  for (const id of Object.keys(state.companions)) {
    if (!state.entries.some((e) => e.id === id)) continue;
    const text = await native.cacheRead(reportCacheName(id)).catch(() => null);
    if (text) set({ companions: { ...state.companions, [id]: { ...state.companions[id], reportText: text, reportUnsaved: undefined } } });
  }
  set({ drive: await native.driveStatus().catch(() => null), probe: await native.inboxProbe().catch(() => null) });
  if (isTauri()) await syncNow();
}
