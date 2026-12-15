import { beforeEach, describe, expect, it, jest } from '@jest/globals';
/**
 * Studio keeps its last good offline copy (desktop/src/library.ts). Each case runs against a fake cache disk with the
 * same contract as the Tauri commands (cache_put = verified write + rename: a rejection means nothing new is on disk;
 * cache_list never lists .part temp files), then RESTARTS the library (fresh module, same disk and prefs) and checks
 * that the last good trip and its report still open.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleChecksum } from '@core/bundle';
import type { InboxFile } from '../desktop/src/platform';

const FX = join(__dirname, 'fixtures');
const bundleText = readFileSync(join(FX, 'studio-351ba681-derived.zlink-trip'), 'utf8');
const reportText = readFileSync(join(FX, 'studio-351ba681-report.md'), 'utf8');
const UUID = '351ba681-420f-4f2d-8e5b-fd7a7adfc780';
const NAME = '2026-12-13 1855 daily 351ba681';
const rev = (n: number, tweak = '') => {
  const o = JSON.parse(bundleText); o.revision = n; if (tweak) o.trip.notes = tweak;
  delete o.checksum; o.checksum = { alg: 'sha256', value: bundleChecksum(o) };
  return JSON.stringify(o);
};
const damaged = (t: string) => t.replace('"daily"', '"dai1y"'); // content changed, checksum not: fails validation

// ---- the "machine": disk + prefs survive restarts; the library module does not
const disk = new Map<string, string>();
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
let failPut: RegExp | null = null;
let unreadable: RegExp | null = null;
type Lib = typeof import('../desktop/src/library');

async function boot(): Promise<Lib> {
  let lib!: Lib;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { native } = require('../desktop/src/platform') as typeof import('../desktop/src/platform');
    native.cachePath = async () => '/fake/trip-cache';
    native.cacheList = async () => [...disk.keys()].filter((n) => n.endsWith('.zlink-trip')).map((name): InboxFile => ({ path: name, name, size: disk.get(name)!.length, modified_ms: 0, kind: 'bundle' }));
    native.cacheRead = async (name) => { if (unreadable?.test(name)) throw new Error('Access is denied. (os error 5)'); const t = disk.get(name); if (t == null) throw new Error('not found'); return t; };
    native.cachePut = async (name, text) => { if (failPut?.test(name)) throw new Error('disk full'); disk.set(name, text); };
    native.cacheRemove = async (name) => { disk.delete(name); };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    lib = require('../desktop/src/library');
  });
  await lib.startLibrary();
  return lib;
}
const sync = async (lib: Lib, text: string, version: string, name = `${NAME}.zlink-trip`, origin: 'inbox' | 'drive' = 'inbox') => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emptyTally } = require('../desktop/src/syncCore') as typeof import('../desktop/src/syncCore');
  const t = emptyTally();
  await lib.processFiles([{ key: `${origin}/${name}`, name, version, origin, read: async () => text }], t);
  return t;
};
const trip = (lib: Lib) => lib.getLibrary().entries.find((e) => e.id === UUID);
const report = (lib: Lib) => lib.getLibrary().companions[UUID]?.reportText;

/** Starting point for every case: revision 1 + its report imported and cached. */
async function seeded() {
  const lib = await boot();
  await sync(lib, rev(1), 'v1');
  await sync(lib, reportText, 'r1', `${NAME}-report.md`);
  expect(disk.has(`${UUID}.r1.zlink-trip`)).toBe(true);
  expect(disk.get(`${UUID}.report.md`)).toBe(reportText);
}
beforeEach(() => { disk.clear(); store.clear(); failPut = null; unreadable = null; });

describe('Studio offline copy survives failures and restarts', () => {
  it('failed cache write of a newer revision: shown as UNSAVED with the offline revision named, r1 opens after restart, Retry saves r2', async () => {
    await seeded();
    const lib = await boot();
    failPut = /\.r2\./;
    const t = await sync(lib, rev(2), 'v2');
    expect(t.cacheFailed.length).toBe(1);
    const e = trip(lib)!;
    expect(e.bundle.revision).toBe(2);
    expect(e.unsaved?.error).toBe('disk full');
    expect(lib.offlineRevision(e)).toBe(1);
    // restart without the source: the last good copy and its report open
    let again = await boot();
    expect(trip(again)!.bundle.revision).toBe(1);
    expect(trip(again)!.unsaved).toBeUndefined();
    expect(report(again)).toBe(reportText);
    // in a session that still has the newer copy, Retry saves it and only then removes r1
    failPut = null;
    expect(await lib.retryUnsaved()).toEqual({ saved: 1, failed: 0 });
    expect(disk.has(`${UUID}.r2.zlink-trip`)).toBe(true);
    expect(disk.has(`${UUID}.r1.zlink-trip`)).toBe(false);
    again = await boot();
    expect(trip(again)!.bundle.revision).toBe(2);
    expect(report(again)).toBe(reportText); // association kept across the revision update
  });

  it('malformed replacement never replaces the good copy, in memory or on disk', async () => {
    await seeded();
    const lib = await boot();
    const t = await sync(lib, damaged(rev(2)), 'v2');
    expect(t.errors.length).toBe(1);
    expect(trip(lib)!.bundle.revision).toBe(1);
    expect([...disk.keys()].sort()).toEqual([`${UUID}.r1.zlink-trip`, `${UUID}.report.md`]);
    const again = await boot();
    expect(trip(again)!.bundle.revision).toBe(1);
    expect(report(again)).toBe(reportText);
  });

  it('interrupted revision update (exit after saving r2, before removing r1): restart picks r2 and cleans r1', async () => {
    await seeded();
    disk.set(`${UUID}.r2.zlink-trip.part`, rev(2).slice(0, 100)); // a temp file from an even earlier crash: never listed
    disk.set(`${UUID}.r2.zlink-trip`, rev(2));
    const lib = await boot();
    expect(trip(lib)!.bundle.revision).toBe(2);
    expect(trip(lib)!.origin).toBe('cache');
    expect(disk.has(`${UUID}.r1.zlink-trip`)).toBe(false);
    expect(report(lib)).toBe(reportText);
  });

  it('interrupted with a damaged newer file: restart falls back to the newest VALID revision and says so', async () => {
    await seeded();
    disk.set(`${UUID}.r2.zlink-trip`, damaged(rev(2)));
    const lib = await boot();
    expect(trip(lib)!.bundle.revision).toBe(1);
    expect(lib.getLibrary().problems.some((p) => p.file === `${UUID}.r2.zlink-trip` && /damaged/.test(p.error))).toBe(true);
    expect(disk.has(`${UUID}.r1.zlink-trip`)).toBe(true); // never deleted in favour of a bad copy
    expect(report(lib)).toBe(reportText);
  });

  it('unreadable cache entry: the older readable copy opens and the problem is visible', async () => {
    await seeded();
    disk.set(`${UUID}.r2.zlink-trip`, rev(2));
    unreadable = /\.r2\./;
    const lib = await boot();
    expect(trip(lib)!.bundle.revision).toBe(1);
    expect(lib.getLibrary().problems.some((p) => /unreadable/.test(p.error))).toBe(true);
    expect(disk.has(`${UUID}.r2.zlink-trip`)).toBe(true); // kept: it may be readable next time
    expect(report(lib)).toBe(reportText);
  });

  it('duplicate arrivals from auto sync, Sync Now (Drive) and a manual import at once: one trip, one cached file', async () => {
    await seeded();
    const lib = await boot();
    const [a, b, c] = await Promise.all([
      sync(lib, rev(2), 'v2'),
      sync(lib, rev(2), 'd2', `${NAME}.zlink-trip`, 'drive'),
      lib.importFiles([{ name: `${NAME}.zlink-trip`, read: async () => rev(2) }]),
    ]);
    expect(a.updated + b.updated).toBe(1);
    expect(c.text).toBe('Up to date');
    expect(lib.getLibrary().entries.filter((e) => e.bundle.tripUuid === UUID)).toHaveLength(1);
    expect([...disk.keys()].filter((n) => n.endsWith('.zlink-trip'))).toEqual([`${UUID}.r2.zlink-trip`]);
    // an older revision arriving later and a same-revision conflict never replace the better copy
    await sync(lib, rev(1), 'v1-late', 'late copy.zlink-trip');
    await sync(lib, rev(2, 'edited elsewhere'), 'v2b', `${NAME} (1).zlink-trip`);
    expect(trip(lib)!.bundle.revision).toBe(2);
    expect(trip(lib)!.bundle.trip.notes).toBeNull();
    const again = await boot();
    expect(trip(again)!.bundle.revision).toBe(2);
    expect(again.getLibrary().entries.filter((e) => e.conflict)).toHaveLength(1); // the conflict copy is kept, flagged
  });

  it('report companion: arriving before the trip waits; a failed report save is flagged, retried, and opens offline', async () => {
    const lib = await boot();
    failPut = /report/;
    const t0 = await sync(lib, reportText, 'r1', `${NAME}-report.md`);
    expect(t0.waiting).toBe(1); // no trip yet: never makes a trip on its own
    await sync(lib, rev(1), 'v1');
    const t1 = await sync(lib, reportText, 'r1', `${NAME}-report.md`);
    expect(t1.cacheFailed.length).toBe(1);
    expect(report(lib)).toBe(reportText); // shown this session
    expect(lib.getLibrary().companions[UUID].reportUnsaved).toBe('disk full');
    let again = await boot();
    expect(report(again)).toBeUndefined(); // honestly not offline yet
    failPut = null;
    await sync(lib, reportText, 'r1', `${NAME}-report.md`); // next sync retries (it was not marked seen)
    expect(lib.getLibrary().companions[UUID].reportUnsaved).toBeUndefined();
    again = await boot();
    expect(report(again)).toBe(reportText);
  });
});
