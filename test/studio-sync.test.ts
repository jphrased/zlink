import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
/**
 * ZLink Studio sync + import pipeline (desktop/src/syncCore.ts, desktop/src/library.ts), run against a
 * fixture DERIVED from Jay's real trip 351ba681 (40 s around the 09:37 recording gap; GPS, heart rate,
 * Mode 22 and weather removed, checksum recomputed) plus a trimmed copy of its real -report.md.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleChecksum, parseTripBundle } from '@core/bundle';
import { classify, matchCompanion, reportPieces, summarize, emptyTally } from '../desktop/src/syncCore';
import { getLibrary, importFiles, processFiles, loadDemos, isDemo, type SourceFile } from '../desktop/src/library';
import { native } from '../desktop/src/platform';

const FX = join(__dirname, 'fixtures');
const bundleText = readFileSync(join(FX, 'studio-351ba681-derived.zlink-trip'), 'utf8');
const reportText = readFileSync(join(FX, 'studio-351ba681-report.md'), 'utf8');
const UUID = '351ba681-420f-4f2d-8e5b-fd7a7adfc780';
const NAME = '2026-12-13 1855 daily 351ba681';
const file = (name: string, text: string) => ({ name, read: async () => text });

describe('file names from the phone', () => {
  it('classifies the three companion files and ignores the rest', () => {
    expect(classify(`${NAME}.zlink-trip`)).toEqual({ kind: 'bundle', stem: NAME, shortId: '351ba681' });
    expect(classify(`${NAME}-report.md`)).toEqual({ kind: 'report', stem: NAME, shortId: '351ba681' });
    expect(classify(`${NAME}.csv`)).toEqual({ kind: 'csv', stem: NAME, shortId: '351ba681' });
    expect(classify(`${NAME} (1).zlink-trip`)?.stem).toBe(NAME); // Drive for Desktop name clash copy
    expect(classify('desktop.ini')).toBeNull();
    expect(classify('~$lock.csv')).toBeNull();
    expect(classify('notes.md')).toBeNull();
  });
  it('matches companions by bundle stem first, then by the unique short id', () => {
    const c = classify(`${NAME}-report.md`)!;
    expect(matchCompanion(c, new Map([[NAME, UUID]]), [])).toBe(UUID);
    expect(matchCompanion(c, new Map(), [UUID, 'aaaaaaaa-0000-4000-8000-000000000000'])).toBe(UUID);
    expect(matchCompanion(c, new Map(), [])).toBeNull(); // bundle not here yet: wait, don't make a trip
  });
  it('the real bundle format validates (application/json content, schema 1, diagnostics)', () => {
    const r = parseTripBundle(bundleText);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.bundle.tripUuid).toBe(UUID); expect(r.bundle.columns.lat).toBeUndefined(); expect(r.bundle.diagnostics).toBeTruthy(); }
  });
});

describe('sync outcome lines', () => {
  it('says what changed', () => {
    const t = emptyTally(); t.added = 1; t.reportsAttached = 1; t.csvsAttached = 1;
    expect(summarize(t)).toEqual({ text: '1 trip imported · Report attached · CSV available', tone: 'good' });
    expect(summarize(emptyTally()).text).toBe('Up to date');
    const e = emptyTally(); e.errors.push({ file: 'x.zlink-trip', error: 'Checksum mismatch (file damaged or partly synced)' });
    expect(summarize(e)).toEqual({ text: '1 file not imported: Checksum mismatch (file damaged or partly synced)', tone: 'bad' });
  });
});

describe('Engineer Report timestamps', () => {
  it('only in-trip mm:ss stamps are clickable', () => {
    const p = reportPieces('- `09:37` gap: No samples for 2.4 s', 1274);
    expect(p.filter((x) => x.seekS != null)).toEqual([{ text: '09:37', seekS: 577 }]);
    expect(reportPieces('- `-01:00` obdError: Connect failed', 1274).some((x) => x.seekS != null)).toBe(false);
    expect(reportPieces('19:16:13.377 > 012F', 1274).some((x) => x.seekS != null)).toBe(false); // wall clock
    expect(reportPieces('Started 6:55:16 PM · duration 21:14 · mode daily', 1274).some((x) => x.seekS != null)).toBe(false);
    expect(reportPieces('NO DATA @ 59:00', 1274).some((x) => x.seekS != null)).toBe(false); // past the end
    expect(reportPieces('at 1:02:03 in', 4000)).toContainEqual({ text: '1:02:03', seekS: 3723 });
  });
});

describe('one pipeline: import, sync, re-import → one trip', () => {
  it('imports bundle + report + csv as ONE trip with both companions', async () => {
    const r = await importFiles([file(`${NAME}.zlink-trip`, bundleText), file(`${NAME}-report.md`, reportText), file(`${NAME}.csv`, 't,speed\n')]);
    expect(r.text).toBe('1 trip imported · Report attached · CSV available');
    const lib = getLibrary();
    expect(lib.entries.filter((e) => e.bundle.tripUuid === UUID)).toHaveLength(1);
    expect(lib.companions[UUID].reportText).toBe(reportText);
    expect(lib.companions[UUID].csv?.name).toBe(`${NAME}.csv`);
    expect(lib.arrived?.id).toBe(UUID);
  });
  it('auto-sync, repeated Sync Now and a second manual import still give one trip', async () => {
    const src = (key: string, version: string): SourceFile[] => [
      { key: `${key}/b`, name: `${NAME}.zlink-trip`, version, origin: 'inbox', read: async () => bundleText },
      { key: `${key}/r`, name: `${NAME}-report.md`, version, origin: 'inbox', read: async () => reportText },
    ];
    for (const v of ['1', '1', '2']) { const t = emptyTally(); await processFiles(src('G:/My Drive/ZLink/trips', v), t); expect(t.added).toBe(0); expect(summarize(t).text).toBe('Up to date'); }
    const t2 = emptyTally(); await processFiles([{ key: 'drive:1EdZ', name: `${NAME}.zlink-trip`, version: 'md5', origin: 'drive', read: async () => bundleText }], t2);
    expect(summarize(t2).text).toBe('Up to date');
    await importFiles([file(`${NAME}.zlink-trip`, bundleText)]);
    expect(getLibrary().entries.filter((e) => e.bundle.tripUuid === UUID)).toHaveLength(1);
  });
  it('a damaged update keeps the last valid copy and does not block other files', async () => {
    const before = getLibrary().entries.find((e) => e.id === UUID)!.bundle;
    const broken = bundleText.replace('"revision":1', '"revision":2'); // checksum no longer matches
    const other = JSON.parse(bundleText); other.tripUuid = 'b2c3d4e5-0000-4000-8000-000000000001';
    delete other.checksum; other.checksum = { alg: 'sha256', value: bundleChecksum(other) };
    const t = emptyTally();
    await processFiles([
      { key: 'x/1', name: `${NAME}.zlink-trip`, version: 'v2', origin: 'inbox', read: async () => broken },
      { key: 'x/2', name: 'half-synced.zlink-trip', version: 'v1', origin: 'inbox', read: async () => bundleText.slice(0, 5000) },
      { key: 'x/3', name: '2026-12-14 0900 daily b2c3d4e5.zlink-trip', version: 'v1', origin: 'inbox', read: async () => JSON.stringify(other) },
    ], t);
    expect(t.errors.map((e) => e.file)).toEqual([`${NAME}.zlink-trip`, 'half-synced.zlink-trip']);
    expect(t.added).toBe(1);
    expect(getLibrary().entries.find((e) => e.id === UUID)!.bundle).toBe(before);
  });
  it('a companion that arrives before its bundle waits, then attaches on a later sync', async () => {
    const later = JSON.parse(bundleText); later.tripUuid = 'c0ffee12-0000-4000-8000-000000000002';
    delete later.checksum; later.checksum = { alg: 'sha256', value: bundleChecksum(later) };
    const n = '2026-12-15 1200 track c0ffee12';
    const t1 = emptyTally();
    await processFiles([{ key: 'y/r', name: `${n}-report.md`, version: '1', origin: 'inbox', read: async () => '# report' }], t1);
    expect(t1.waiting).toBe(1);
    expect(getLibrary().entries.some((e) => e.id === later.tripUuid)).toBe(false);
    const t2 = emptyTally();
    await processFiles([
      { key: 'y/b', name: `${n}.zlink-trip`, version: '1', origin: 'inbox', read: async () => JSON.stringify(later) },
      { key: 'y/r', name: `${n}-report.md`, version: '1', origin: 'inbox', read: async () => '# report' },
    ], t2);
    expect(summarize(t2).text).toBe('1 trip imported · Report attached');
    expect(getLibrary().companions[later.tripUuid].reportText).toBe('# report');
  });
  it('Try Demo adds sample trips that are labelled as demo', async () => {
    await loadDemos();
    const demos = getLibrary().entries.filter(isDemo);
    expect(demos.length).toBe(3);
    expect(getLibrary().entries.filter((e) => !isDemo(e)).map((e) => e.id)).toContain(UUID);
  });
});

describe('offline cache keeps the last good revision (351ba681 fixture)', () => {
  const rev = (n: number) => {
    const o = JSON.parse(bundleText); o.revision = n;
    delete o.checksum; o.checksum = { alg: 'sha256', value: bundleChecksum(o) };
    return JSON.stringify(o);
  };
  const disk = new Map<string, string>();
  let failPut: string | null = null;
  const orig = { put: native.cachePut, remove: native.cacheRemove };
  beforeAll(() => {
    native.cachePut = async (name, text) => { if (failPut && name.includes(failPut)) throw new Error('disk full'); disk.set(name, text); };
    native.cacheRemove = async (name) => { disk.delete(name); };
  });
  afterAll(() => { native.cachePut = orig.put; native.cacheRemove = orig.remove; });
  const sync = async (text: string, version: string) => {
    const t = emptyTally();
    await processFiles([{ key: 'cache-fx/trip', name: `${NAME}.zlink-trip`, version, origin: 'inbox', read: async () => text }], t);
    return t;
  };

  it('a failed save of a newer revision is reported and does not delete the previous cached copy', async () => {
    disk.clear();
    disk.set(`${UUID}.r1.zlink-trip`, bundleText); // revision 1 already cached from an earlier session
    const cur = getLibrary().entries.find((e) => e.id === UUID)!;
    expect(cur.bundle.revision).toBe(1);
    failPut = '.r2.';
    const t = await sync(rev(2), 'v2');
    expect(t.updated).toBe(0); // not reported as a successful update
    expect(t.cacheFailed).toEqual([{ file: `${NAME}.zlink-trip`, error: 'disk full' }]);
    const s = summarize(t);
    expect(s.tone).toBe('bad');
    expect(s.text).toMatch(/not saved offline: disk full \(previous copy kept\)/);
    expect(disk.has(`${UUID}.r1.zlink-trip`)).toBe(true); // last good offline copy survives
    expect(disk.has(`${UUID}.r2.zlink-trip`)).toBe(false);
    expect(getLibrary().problems.some((p) => p.file === `${NAME}.zlink-trip` && /Offline copy not saved/.test(p.error))).toBe(true);
    const e = getLibrary().entries.find((x) => x.id === UUID)!;
    expect(e.bundle.revision).toBe(2); // the newer data is still shown this session
    expect(e.unsaved?.supersedes).toEqual([`${UUID}.r1.zlink-trip`]);
  });

  it('the next sync retries the same file; once saved, the old revision is removed', async () => {
    failPut = null;
    const t = await sync(rev(2), 'v2'); // same version: not skipped as "seen", because the save failed
    expect(t.cacheFailed).toEqual([]);
    expect(t.updated).toBe(1);
    expect(disk.get(`${UUID}.r2.zlink-trip`)).toBe(rev(2));
    expect(disk.has(`${UUID}.r1.zlink-trip`)).toBe(false);
    expect(getLibrary().entries.find((x) => x.id === UUID)!.unsaved).toBeUndefined();
    expect(summarize(await sync(rev(2), 'v2')).text).toBe('Up to date');
  });

  it('two failures in a row still keep the original copy, and a later revision replaces both', async () => {
    failPut = '.r3.';
    await sync(rev(3), 'v3');
    failPut = '.r';
    await sync(rev(4), 'v4');
    expect(disk.has(`${UUID}.r2.zlink-trip`)).toBe(true);
    expect(getLibrary().entries.find((x) => x.id === UUID)!.unsaved?.supersedes).toEqual([`${UUID}.r2.zlink-trip`]);
    failPut = null;
    await sync(rev(4), 'v4');
    expect([...disk.keys()].filter((k) => k.startsWith(UUID))).toEqual([`${UUID}.r4.zlink-trip`]);
  });
});

