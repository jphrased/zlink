import { expect, test } from '@jest/globals';
import { appendSamples, createTrip, finishTrip, listDynoRuns, rawDb, recheckTrip, tripsToRecheck, tripsWithImpossibleG } from '../src/db/trips';
import { fixImpossibleG, recheckTrips, RECHECK_WAIT_MS, setRecheckBusy } from '../src/telemetry/recheckTrips';
import { pullSession } from '../src/telemetry/simScript';
import * as sqlite from 'expo-sqlite';

const { __faults } = sqlite as unknown as { __faults: { add(f: object): void; clear(): void } };

test('retrying finalization preserves already persisted dyno identities and labels', async () => {
  const samples = pullSession({}, 2).samples;
  const id = await createTrip(samples[0].t, 'drag');
  await appendSamples(id, samples);
  const end = samples.at(-1)!.t;
  const first = await finishTrip(id, end, 'drag', 'obd');
  expect(first?.pulls?.length).toBeGreaterThan(0);
  const before = (await listDynoRuns()).filter(p => p.tripId === id);
  expect(before.length).toBeGreaterThan(0);
  await (await rawDb()).runAsync('UPDATE dyno_runs SET label = ? WHERE id = ?', 'baseline', before[0].id);
  await finishTrip(id, end, 'drag', 'obd');
  const after = (await listDynoRuns()).filter(p => p.tripId === id);
  expect(after.map(p => p.id)).toEqual(before.map(p => p.id));
  expect(after.find(p => p.id === before[0].id)?.label).toBe('baseline');
});

test('a failed dyno insert rolls back the trip finalization and allows retry', async () => {
  const samples = pullSession({}, 2).samples;
  const id = await createTrip(samples[0].t, 'drag');
  await appendSamples(id, samples);
  const db = await rawDb();
  await db.execAsync("CREATE TRIGGER reject_dyno BEFORE INSERT ON dyno_runs BEGIN SELECT RAISE(ABORT, 'simulated insert error'); END;");
  try {
    await expect(finishTrip(id, samples.at(-1)!.t, 'drag', 'obd')).rejects.toThrow('simulated insert error');
    const row = await db.getFirstAsync<{ summary: string | null }>('SELECT summary FROM trips WHERE id = ?', id);
    expect(row?.summary).toBeNull();
    expect((await listDynoRuns()).filter(p => p.tripId === id)).toHaveLength(0);
  } finally { await db.execAsync('DROP TRIGGER reject_dyno'); }
  expect(await finishTrip(id, samples.at(-1)!.t, 'drag', 'obd')).not.toBeNull();
});

test('saved numbers from older rules are worked out again once; the rest of the trip stays', async () => {
  const samples = pullSession({}, 2).samples.map((x, i) => (i === 60 ? { ...x, gLat: 4.9, gTot: 4.9 } : x));
  samples.forEach((x) => { x.v = { ...x.v, knockRet: 5 }; delete (x.v as Record<string, number>).knock; });
  const id = await createTrip(samples[0].t, 'drag');
  await appendSamples(id, samples);
  const right = (await finishTrip(id, samples.at(-1)!.t, 'drag', 'obd'))!;
  expect(right.maxG).toBeLessThan(1.5);
  expect(await tripsToRecheck()).not.toContain(id);
  // as an older build saved it
  const { numbersV: _, ...old } = right;
  const saved = { ...old, maxG: 4.9, maxLatG: 4.9, health: { ...right.health!, knockMeasured: undefined, knockEvents: 7 }, restingV: 12.4, moments: [...(right.moments ?? []), { id: 'bm-1', category: 'bookmark' }] };
  const db = await rawDb();
  await db.runAsync('UPDATE trips SET summary = ?, short = 0, drive_pending = NULL WHERE id = ?', JSON.stringify(saved), id);
  expect(await tripsToRecheck()).toContain(id);
  expect(await recheckTrip(id)).toBe('changed');
  const row = (await db.getFirstAsync<{ summary: string; drive_pending: number }>('SELECT summary, drive_pending FROM trips WHERE id = ?', id))!;
  const now = JSON.parse(row.summary);
  expect(now).toMatchObject({ maxG: right.maxG, restingV: 12.4, pulls: JSON.parse(JSON.stringify(right.pulls)), health: { knockMeasured: false, knockEvents: 0 } });
  expect(now.moments.at(-1)).toMatchObject({ id: 'bm-1' });
  expect(row.drive_pending).toBe(1); // goes to Studio again
  expect(await tripsToRecheck()).not.toContain(id);
  expect(await recheckTrip(id)).toBe('same');
});

test('an impossible peak G is corrected before the Trips screen lists it, also on a drive without the adapter', async () => {
  const samples = pullSession({}, 2).samples;
  const id = await createTrip(samples[0].t, 'daily');
  await appendSamples(id, samples);
  const right = (await finishTrip(id, samples.at(-1)!.t, 'daily', 'phone'))!;
  const db = await rawDb();
  await db.runAsync('UPDATE trips SET summary = ? WHERE id = ?', JSON.stringify({ ...right, maxG: 4.99, maxLatG: 4.99 }), id);
  expect(await tripsToRecheck()).not.toContain(id);
  expect(await tripsWithImpossibleG()).toContain(id);
  await fixImpossibleG();
  expect(await tripsWithImpossibleG()).not.toContain(id);
  expect(JSON.parse((await db.getFirstAsync<{ summary: string }>('SELECT summary FROM trips WHERE id = ?', id))!.summary).maxG).toBe(right.maxG);
});

test('connected to the car, correcting saved numbers waits instead of giving up until the next start', async () => {
  const samples = pullSession({}, 2).samples;
  const id = await createTrip(samples[0].t, 'daily');
  await appendSamples(id, samples);
  const { numbersV: _, ...old } = (await finishTrip(id, samples.at(-1)!.t, 'daily', 'obd'))!;
  const db = await rawDb();
  await db.runAsync('UPDATE trips SET summary = ? WHERE id = ?', JSON.stringify(old), id);
  const real = global.setTimeout; let connected = true; const waits: number[] = [];
  global.setTimeout = ((f: () => void, ms: number) => { waits.push(ms); if (ms === RECHECK_WAIT_MS) connected = false; return real(f, 0); }) as unknown as typeof setTimeout;
  setRecheckBusy(() => connected);
  try { await recheckTrips(); } finally { global.setTimeout = real; setRecheckBusy(() => false); }
  expect(waits).toContain(RECHECK_WAIT_MS);
  expect(await tripsToRecheck()).not.toContain(id);
});

test('a single write that meets a long transaction waits its turn (Jan 1: "database is locked")', async () => {
  const samples = pullSession({}, 2).samples, d = await rawDb();
  const id = await createTrip(samples[0].t, 'drag');
  const other = await createTrip(samples[0].t + 1, 'drag');
  let release = () => {};
  __faults.add({ match: /INSERT INTO telemetry_frames/, hold: new Promise<void>((r) => { release = r; }) });
  const saving = appendSamples(id, samples, 1);
  await new Promise((r) => setTimeout(r, 20)); // the transaction is open and has written its batch number
  const single = d.runAsync('UPDATE trips SET mode = ? WHERE id = ?', 'daily', other);
  single.catch(() => undefined);
  await new Promise((r) => setTimeout(r, 20));
  release();
  await Promise.all([saving, single, appendSamples(other, samples)]);
  __faults.clear();
  expect((await d.getFirstAsync<{ mode: string }>('SELECT mode FROM trips WHERE id = ?', other))?.mode).toBe('daily');
  await expect(d.runAsync('UPDATE nothing SET x = 1')).rejects.toThrow(); // a failed write doesn't block the next
  await d.runAsync('UPDATE trips SET mode = ? WHERE id = ?', 'drag', other);
});
