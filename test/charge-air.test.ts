import { describe, expect, test } from '@jest/globals';
import { airLabel, airSourceOf, airTemp } from '../packages/telemetry-core/src/chargeAir';
import { captureVehicleSetup } from '../packages/telemetry-core/src/domain/vehicle/setup';
import { buildDebriefInput } from '../src/ai/raceEngineer';
import { summarize, createTrip, appendSamples, finishTrip } from '../src/db/trips';
import { airMetric, timeInRange } from '../src/telemetry/histogram';
import { settings, setSettings } from '../src/telemetry/settings';
import { pullSession } from '../src/telemetry/simScript';
import type { Sample } from '../src/telemetry/types';
import { laneSegments } from '../src/ui/laneSegments';

/** The same drive with only the given air channels. */
const drive = (air: Record<string, number>): Sample[] => pullSession({}, 2).samples.map((x) => {
  const v = { ...x.v }; delete v.cact; delete v.iat; delete v.iatSensor;
  return { ...x, v: { ...v, ...air } };
});
const rz34 = drive({ iatSensor: 68 }); // what the car answers: PID 68 sensor 1, no PID 0F, no charge air

describe('intake air is never labelled charge air', () => {
  test('RZ34 trip (PID 68 only): peak kept, labelled intake, no heat soak, whatever the Garage setting', () => {
    for (const iatLocation of ['postIc', 'preTurbo'] as const) {
      const s = summarize(1, rz34, 'daily', { ...settings(), iatLocation });
      expect([s.maxCat, s.airSource, s.health?.heatSoakSec]).toEqual([68, 'intake', 0]);
      expect(airLabel(s.airSource)).toBe('INTAKE AIR');
      expect(s.moments?.some((m) => m.id === 'soak-1')).toBe(false);
      expect(buildDebriefInput(s).thermal.airSource).toBe('intake');
    }
  });
  test('an older trip with no stored source gets it from its samples', () => {
    expect(airSourceOf(rz34)).toBe('intake');
    expect(airTemp(rz34[0].v, 'intake')).toBe(68);
    expect(airSourceOf(drive({ iat: 40 }))).toBe('intake'); // PID 0F at an unrecorded position
    expect(airSourceOf(drive({}))).toBeNull();
  });
  test('a real charge-air reading, or PID 0F after the intercooler, is charge air', () => {
    const both = summarize(1, drive({ cact: 61, iatSensor: 90 }), 'daily');
    expect([both.maxCat, both.airSource]).toEqual([61, 'charge']);
    const post = summarize(1, drive({ iat: 68 }), 'daily', { ...settings(), iatLocation: 'postIc' });
    expect([post.maxCat, post.airSource]).toEqual([68, 'charge']);
    expect(post.health!.heatSoakSec).toBeGreaterThan(0);
  });
  test('changing the Garage setting after a drive does not reinterpret it', async () => {
    const was = settings().iatLocation, S = drive({ iat: 68 });
    try {
      setSettings({ iatLocation: 'preTurbo' });
      const id = await createTrip(S[0].t, 'daily');
      await appendSamples(id, S);
      setSettings({ iatLocation: 'postIc' });
      const s = (await finishTrip(id, S[S.length - 1].t, 'daily', 'obd'))!;
      expect([s.airSource, s.iatLocation]).toEqual(['intake', 'preTurbo']);
    } finally { setSettings({ iatLocation: was }); }
    // a setup stored before this field existed stays valid
    const { iatLocation: _, ...old } = captureVehicleSetup(settings());
    expect(captureVehicleSetup(old)).toEqual(old);
  });
  test('time in range counts intake air under its own name, without heat-soak buckets', () => {
    const m = airMetric('intake');
    expect(m.name).toBe('Intake air');
    expect(m.buckets.some((b) => /soak/i.test(b.label))).toBe(false);
    expect(timeInRange(rz34, 'cat', m).totalSamples).toBe(rz34.length);
  });
});

test('charts: a missing reading is a gap, a measured zero is drawn', () => {
  expect(laneSegments([null, null, null], 100, 50)).toEqual([]);
  expect(laneSegments([90, 91, null, null, 95], 100, 50)).toHaveLength(2);
  expect(laneSegments([0, 0, 0], 100, 50, 0, 10)[0].split(' ')).toHaveLength(3);
});
