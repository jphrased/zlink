import { afterEach, beforeAll, describe, expect, test } from '@jest/globals';
/**
 * Watch-only (SOLO) trip import: idempotent by watch session id, atomic, retried at every step, and handed to Drive
 * through the same path as phone trips. Failures are injected at the SQLite boundary (test/mocks/expo-sqlite.js) and
 * at the transport (a fake inbox whose acknowledgement can fail), then each case is retried: the phone must end with
 * one trip, one set of associated records and one eligible upload.
 */
import * as fs from 'fs';
import { importSoloTrips, importTransfer, parseSolo, SoloInbox, soloHistory } from '../src/wear/soloImport';
import { finishTrip, importRecording, rawDb, tripByImportKey, tripsPendingDrive } from '../src/db/trips';
import { __setDriveNative, catchUpDrive } from '../src/sync/driveSync';
import { setSettings } from '../src/telemetry/settings';
import { parseTripBundle } from '../packages/telemetry-core/src/bundle';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { __faults } = require('expo-sqlite') as { __faults: { add: (f: object) => void; clear: () => void } };
afterEach(() => __faults.clear());

type Job = { key: string; localPath: string; revision: number };
const jobs: Job[] = [];
let enqueueFails = 0;
__setDriveNative({
  connect: async () => ({ connected: true }),
  enqueue: (j) => { if (enqueueFails > 0) { enqueueFails--; throw new Error('WorkManager unavailable'); } jobs.push(JSON.parse(j)); },
  syncNow: () => undefined,
  status: () => ({ connected: true, needsConsent: false, pending: jobs.length, state: 'ENQUEUED', attempts: 0, unmeteredOnly: true, lastError: null, lastResult: null, bytes: -1, total: -1 }),
  drainResults: () => '[]',
  disconnect: () => undefined,
});
beforeAll(() => setSettings({ drive: { enabled: true, auto: true, unmeteredOnly: true, gps: false, heartRate: false, mode22Raw: false, csv: false } }));

/** A finished watch trip as SoloTripStore writes it: meta, ~1 Hz GPS + HR, bookmark, wrist shift, 0-60, end. */
function soloFile(id: number, n = 90) {
  const L: object[] = [{ meta: 1, id, startedAt: id, source: 'watch', v: 1 }];
  for (let i = 0; i < n; i++) L.push({ t: id + i * 1000, lat: 37.3 + i * 1e-4, lon: -122 + i * 1e-4, alt: 30, kph: Math.min(100, i * 3), brg: 90, hr: 90 + (i % 20) });
  L.push({ t: id + 20_000, bm: 1 }, { t: id + 22_000, ws: 180, sm: 0.8 }, { t: id + 30_000, run: '0-60', sec: 5.1, rx: 420 }, { t: id + 31_000, rest: 1 });
  L.push({ end: id + n * 1000 });
  return L.map((x) => JSON.stringify(x)).join('\n') + '\n';
}
/** Fake phone inbox + watch: files by id, acknowledgements that can be made to fail. */
function inbox(files: Record<string, string>, ackFails = 0) {
  const acks: string[] = [];
  const box: SoloInbox & { files: Record<string, string>; acks: string[]; readFails: number } = {
    files, acks, readFails: 0,
    list: () => Object.keys(files).sort(),
    read: (id) => { if (box.readFails > 0) { box.readFails--; return null; } return files[id] ?? null; },
    ack: async (id) => { if (ackFails > 0) { ackFails--; return false; } acks.push(id); return true; },
    remove: (id) => { delete files[id]; },
  };
  return box;
}
const count = async (table: string, tripId: number) => (await (await rawDb()).getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE trip_id = ?`, tripId))!.n;
const tripsWithKey = async (key: string) => (await (await rawDb()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM trips WHERE import_key = ?', key))!.n;
const uploadsFor = async (tripId: number) => {
  const u = (await (await rawDb()).getFirstAsync<{ uuid: string }>('SELECT uuid FROM trips WHERE id = ?', tripId))?.uuid;
  return jobs.filter((j) => j.key === `trip:${u}`).length;
};
/** One trip, one set of records, one upload. */
async function expectOneCopy(sid: number) {
  expect(await tripsWithKey(`watch:${sid}`)).toBe(1);
  const t = (await tripByImportKey(`watch:${sid}`))!;
  expect(t.summary).not.toBeNull();
  expect(await count('telemetry_frames', t.id)).toBe(90);
  expect(await count('biometrics', t.id)).toBe(90);
  expect(await count('bookmarks', t.id)).toBe(1);
  expect(await count('watch_events', t.id)).toBe(3);
  expect(await uploadsFor(t.id)).toBe(1);
  expect(await tripsPendingDrive()).not.toContain(t.id);
  return t;
}

describe('validation and dispositions', () => {
  test('a transfer cut short (no end line) is not imported or acknowledged; the watch keeps its copy and resends', async () => {
    const full = soloFile(1_700_000_000_000);
    const box = inbox({ '1700000000000': full.slice(0, full.length / 2) });
    const r = await importTransfer('1700000000000', box);
    expect(r.disposition).toBe('incomplete');
    expect(box.acks).toEqual([]);
    expect(box.files['1700000000000']).toBeUndefined(); // the broken phone copy is dropped
    expect(await tripByImportKey('watch:1700000000000')).toBeNull();
  });
  test('too short: intentionally skipped and acknowledged; distinguishable from a failed read', async () => {
    const box = inbox({ '1700000100000': soloFile(1_700_000_100_000, 5) });
    expect((await importTransfer('1700000100000', box)).disposition).toBe('tooShort');
    expect(box.acks).toEqual(['1700000100000']);
    const box2 = inbox({ '1700000200000': soloFile(1_700_000_200_000) });
    box2.readFails = 1;
    expect((await importTransfer('1700000200000', box2)).disposition).toBe('readFailed');
    expect(box2.acks).toEqual([]);
    expect(box2.files['1700000200000']).toBeDefined(); // kept for the next pass (the old code acked and deleted here)
    expect((await soloHistory()).some((h) => h.id === '1700000100000' && h.disposition === 'tooShort')).toBe(true);
  });
  test('invalid (no session id anywhere) is not acknowledged', () => {
    const t = soloFile(1_700_000_300_000).split('\n').slice(1).join('\n');
    expect(parseSolo('abc', t).kind).toBe('invalid');
    expect(parseSolo('1700000300000', t).kind).toBe('ok'); // the file name is the same id when the meta line is missing
  });
});

describe('injected failures, then retry: one trip, one set of records, one upload', () => {
  const cases: [string, RegExp][] = [
    ['after the trip row is created', /INSERT INTO telemetry_frames/],
    ['after samples are written', /INSERT INTO biometrics/],
    ['during event import', /INSERT INTO watch_events/],
    ['while marking the import committed', /import_state = 'committed'/],
  ];
  cases.forEach(([name, match], k) => test(name, async () => {
    const sid = 1_701_000_000_000 + k * 10_000_000;
    const box = inbox({ [String(sid)]: soloFile(sid) });
    __faults.add({ match });
    const r1 = await importTransfer(String(sid), box);
    expect(r1.disposition).toBe('failed');
    expect(box.acks).toEqual([]);
    expect(await tripByImportKey(`watch:${sid}`)).toBeNull(); // rolled back completely, nothing partial
    expect(box.files[String(sid)]).toBeDefined();
    const r2 = (await importSoloTrips(box)).find((x) => x.id === String(sid))!;
    expect(r2.disposition).toBe('imported');
    expect(box.acks).toEqual([String(sid)]);
    expect(box.files[String(sid)]).toBeUndefined();
    await expectOneCopy(sid);
  }));

  test('summary fails after commit: the retry finishes the same trip', async () => {
    const sid = 1_702_000_000_000;
    const box = inbox({ [String(sid)]: soloFile(sid) });
    __faults.add({ match: /UPDATE trips SET ended_at/ });
    expect((await importTransfer(String(sid), box)).disposition).toBe('failed');
    expect((await tripByImportKey(`watch:${sid}`))?.summary).toBeNull();
    expect((await importTransfer(String(sid), box)).disposition).toBe('imported');
    await expectOneCopy(sid);
  });

  test('committed but the acknowledgement fails: the next delivery returns the existing trip and re-acknowledges', async () => {
    const sid = 1_703_000_000_000;
    const box = inbox({ [String(sid)]: soloFile(sid) }, 1);
    const r1 = await importTransfer(String(sid), box);
    expect(r1).toMatchObject({ disposition: 'imported', acked: false });
    expect(box.files[String(sid)]).toBeDefined(); // kept until acknowledged
    // the watch resends the same file (it never got the ack)
    box.files[String(sid)] = soloFile(sid);
    const r2 = await importTransfer(String(sid), box);
    expect(r2).toMatchObject({ disposition: 'duplicate', acked: true, tripId: r1.tripId });
    await expectOneCopy(sid);
  });

  test('committed but the app exits before the Drive enqueue: caught up at next start, uploaded once', async () => {
    const sid = 1_704_000_000_000;
    // the import steps the app completed before it died: commit + summary, no Drive hand-off, no ack
    const p = parseSolo(String(sid), soloFile(sid));
    if (p.kind !== 'ok') throw new Error('fixture');
    const { id } = await importRecording(p.rec);
    await finishTrip(id, p.endedAt, 'watch', 'watch');
    expect(await tripsPendingDrive()).toContain(id);
    expect(await uploadsFor(id)).toBe(0);
    await catchUpDrive(); // app start
    expect(await uploadsFor(id)).toBe(1);
    // then the watch resends (no ack was sent): no second trip, no second upload
    const box = inbox({ [String(sid)]: soloFile(sid) });
    expect((await importTransfer(String(sid), box)).disposition).toBe('duplicate');
    await catchUpDrive();
    await expectOneCopy(sid);
  });

  test('Drive enqueue itself fails: the trip keeps its pending flag and the catch-up uploads it once', async () => {
    const sid = 1_705_000_000_000;
    const box = inbox({ [String(sid)]: soloFile(sid) });
    enqueueFails = 1;
    const r = await importTransfer(String(sid), box);
    expect(r.disposition).toBe('imported');
    expect(await tripsPendingDrive()).toContain(r.tripId);
    await catchUpDrive();
    await expectOneCopy(sid);
  });

  test('the uploaded watch trip keeps its source and the privacy opt-ins (no GPS / heart rate by default)', async () => {
    const t = (await tripByImportKey('watch:1705000000000'))!;
    const u = (await (await rawDb()).getFirstAsync<{ uuid: string }>('SELECT uuid FROM trips WHERE id = ?', t.id))!.uuid;
    const j = jobs.find((x) => x.key === `trip:${u}`)!;
    const b = parseTripBundle(fs.readFileSync(j.localPath, 'utf8'));
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.bundle.trip.source).toBe('watch');
    expect(b.bundle.columns.lat).toBeUndefined();
    expect(b.bundle.columns['v.hr']).toBeUndefined();
  });

  test('two deliveries at once (a second arrives mid-pass) import it once and nothing is skipped', async () => {
    const a = 1_706_000_000_000, b = 1_706_100_000_000;
    const box = inbox({ [String(a)]: soloFile(a) });
    const p1 = importSoloTrips(box);
    box.files[String(b)] = soloFile(b);
    const p2 = importSoloTrips(box); // while the first pass runs
    await Promise.all([p1, p2]);
    await expectOneCopy(a);
    await expectOneCopy(b);
  });
});
