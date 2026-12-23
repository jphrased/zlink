import { expect, test } from '@jest/globals';
import { appendSamples, createTrip, finishTrip, rawDb } from '../src/db/trips';
import { settings, setSettings } from '../src/telemetry/settings';
import { pullSession } from '../src/telemetry/simScript';
import { exportTripBundle } from '../src/sync/driveSync';
import { parseTripBundle } from '../packages/telemetry-core/src/bundle';

test('a completed trip exports its start configuration even after Garage edits', async () => {
  const original = settings();
  try {
    setSettings({ transmission: 'MT', tireCircM: 2.12, curbKg: 1604, driverKg: 80, cdA: 0.66, catHotC: 40 });
    const samples = pullSession({}, 2).samples.map(s => ({ ...s, v: { ...s.v, cact: 50 } }));
    const id = await createTrip(samples[0].t, 'drag');
    await appendSamples(id, samples);
    setSettings({ transmission: 'AT', tireCircM: 2.25, curbKg: 1800, driverKg: 100, cdA: 0.8, catHotC: 90 });
    const summary = await finishTrip(id, samples.at(-1)!.t, 'drag', 'obd');
    expect(summary?.health?.heatSoakSec).toBeGreaterThan(0);
    const exported = await exportTripBundle(id, 1);
    expect(exported?.car).toMatchObject({ transmission: 'MT', tireCircM: 2.12, curbKg: 1604, driverKg: 80, cdA: 0.66, setupStatus: 'recorded' });
    setSettings({ curbKg: 1900, tireCircM: 2.3 });
    const second = await exportTripBundle(id, 1);
    expect(second?.checksum.value).toBe(exported?.checksum.value);
    expect(parseTripBundle(JSON.stringify(second)).ok).toBe(true);
  } finally { setSettings(original); }
});

test('legacy rows and watch-only imports cannot claim an original vehicle setup', async () => {
  const samples = pullSession({}, 2).samples;
  const legacy = await (await rawDb()).runAsync('INSERT INTO trips (started_at, mode) VALUES (?, ?)', samples[0].t, 'daily');
  const watch = await createTrip(samples[0].t, 'watch');
  for (const [id, mode] of [[Number(legacy.lastInsertRowId), 'daily'], [watch, 'watch']] as const) {
    await appendSamples(id, samples);
    await finishTrip(id, samples.at(-1)!.t, mode);
    const bundle = await exportTripBundle(id, 1);
    expect(bundle?.car).toMatchObject({ setupStatus: 'unknown' });
  }
});
