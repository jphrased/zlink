/**
 * Studio's trip library: every bundle is validated (format, schema, columns, SHA-256) before it is shown or
 * cached. One entry per trip UUID; the highest revision wins. The same revision with a different checksum is
 * a conflict: both are kept and the newer copy is flagged so nothing is silently overwritten.
 */
import { useSyncExternalStore } from 'react';
import { BUNDLE_EXT, compareRevisions, parseTripBundle, type TripBundle } from '@core/bundle';
import { demoTrip, pullPair } from '@core/fixtures';
import { native, prefs, type InboxFile } from './platform';

export type Origin = 'demo' | 'inbox' | 'cache' | 'drop';
export type Entry = {
  id: string; // uuid, or uuid#checksum8 for a conflicting copy
  bundle: TripBundle;
  origin: Origin;
  file: string | null;
  sizeBytes: number;
  conflict: boolean;
};
export type Problem = { file: string; error: string; at: number };
type State = { entries: Entry[]; problems: Problem[]; inboxDir: string | null; lastScan: number | null; scanning: boolean; cachePath: string };

let state: State = { entries: [], problems: [], inboxDir: prefs.get<string | null>('inboxDir', null), lastScan: null, scanning: false, cachePath: '' };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useLibrary = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
export const getLibrary = () => state;

const cacheName = (b: TripBundle, conflict: boolean) => `${b.tripUuid}.r${b.revision}${conflict ? '.' + b.checksum.value.slice(0, 8) : ''}${BUNDLE_EXT}`;
const sortEntries = (xs: Entry[]) => [...xs].sort((a, b) => b.bundle.trip.startedAt - a.bundle.trip.startedAt);

/** Add one file's text. Returns what happened, for the inbox status line. */
export async function ingest(text: string, origin: Origin, file: string | null): Promise<'added' | 'updated' | 'unchanged' | 'older' | 'conflict' | 'invalid'> {
  const r = parseTripBundle(text);
  if (!r.ok) {
    set({ problems: [{ file: file ?? '(dropped)', error: r.error, at: Date.now() }, ...state.problems.filter((p) => p.file !== file)].slice(0, 30) });
    return 'invalid';
  }
  const b = r.bundle;
  if (file) set({ problems: state.problems.filter((p) => p.file !== file) });
  const cur = state.entries.find((e) => e.id === b.tripUuid);
  const entry: Entry = { id: b.tripUuid, bundle: b, origin, file, sizeBytes: text.length, conflict: false };
  const persist = (e: Entry) => (origin === 'demo' || origin === 'cache' ? Promise.resolve() : native.cachePut(cacheName(e.bundle, e.conflict), text).catch(() => undefined));
  if (!cur) { set({ entries: sortEntries([...state.entries, entry]) }); await persist(entry); return 'added'; }
  const cmp = compareRevisions(cur.bundle, b);
  if (cmp === 'newer') {
    set({ entries: sortEntries(state.entries.map((e) => (e.id === b.tripUuid ? entry : e))) });
    await persist(entry);
    if (cur.origin !== 'demo') native.cacheRemove(cacheName(cur.bundle, false)).catch(() => undefined);
    return 'updated';
  }
  if (cmp === 'older') return 'older';
  if (cmp === 'same') return 'unchanged';
  const cid = `${b.tripUuid}#${b.checksum.value.slice(0, 8)}`;
  if (state.entries.some((e) => e.id === cid)) return 'unchanged';
  const c: Entry = { ...entry, id: cid, conflict: true };
  set({ entries: sortEntries([...state.entries, c]) });
  await persist(c);
  return 'conflict';
}

export function removeEntry(id: string) {
  const e = state.entries.find((x) => x.id === id);
  if (!e) return;
  set({ entries: state.entries.filter((x) => x.id !== id) });
  if (e.origin !== 'demo') native.cacheRemove(cacheName(e.bundle, e.conflict)).catch(() => undefined);
}

let demoLoaded = false;
/** The demo drive plus the two comparable pull sessions (all simulated; badged as such). */
export async function loadDemos() {
  if (demoLoaded) return;
  demoLoaded = true;
  await new Promise((r) => setTimeout(r, 0));
  const [a, b] = pullPair();
  for (const x of [demoTrip(), a, b]) await ingest(JSON.stringify(x), 'demo', null);
}

const seen = new Map<string, number>();
/** One pass over the Drive folder: read new or changed files (a half-synced file fails its checksum and is retried next pass). */
export async function scanInbox() {
  const dir = state.inboxDir;
  if (!dir || state.scanning) return;
  set({ scanning: true });
  try {
    const files: InboxFile[] = await native.scanFolder(dir);
    for (const f of files) {
      if (seen.get(f.path) === f.modified_ms + f.size) continue;
      try {
        const res = await ingest(await native.readBundle(f.path), 'inbox', f.name);
        if (res !== 'invalid') seen.set(f.path, f.modified_ms + f.size);
      } catch (e) {
        set({ problems: [{ file: f.name, error: String(e), at: Date.now() }, ...state.problems.filter((p) => p.file !== f.name)].slice(0, 30) });
      }
    }
    set({ lastScan: Date.now() });
  } catch (e) {
    set({ problems: [{ file: dir, error: `Can't read the inbox folder: ${e}`, at: Date.now() }, ...state.problems.filter((p) => p.file !== dir)].slice(0, 30), lastScan: Date.now() });
  } finally { set({ scanning: false }); }
}

export function setInboxDir(dir: string | null) {
  prefs.set('inboxDir', dir);
  seen.clear();
  set({ inboxDir: dir, problems: [] });
  scanInbox();
}

/** Startup: cached trips first (offline), then find the Drive folder, then demos if there is nothing at all. */
export async function startLibrary() {
  set({ cachePath: await native.cachePath() });
  for (const f of await native.cacheList().catch(() => [] as InboxFile[])) {
    try { await ingest(await native.cacheRead(f.name), 'cache', f.name); } catch { /* unreadable cache file: skip */ }
  }
  if (!state.inboxDir) {
    const c = await native.inboxCandidates().catch(() => []);
    if (c.length) setInboxDir(c[0]);
  } else scanInbox();
  if (!state.entries.length || !prefs.get('demosSeen', false)) { prefs.set('demosSeen', true); await loadDemos(); }
}
