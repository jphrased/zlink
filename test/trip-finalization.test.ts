import { expect, test } from '@jest/globals';
import { appendSamples, createTrip, finishTrip, listDynoRuns, rawDb } from '../src/db/trips';
import { pullSession } from '../src/telemetry/simScript';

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
