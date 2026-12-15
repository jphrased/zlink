import { expect, test } from '@jest/globals';
import type { Sample } from '../packages/telemetry-core/src/types';
import { viewerPacket } from '../packages/telemetry-core/src/viewer';

const sample: Sample = {
  t: 0, lat: null, lon: null, alt: null, heading: null,
  speed: 0, rpm: 0, throttle: 0, boost: 0, gear: null,
  gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {},
};

test('absent PIDs, real zeros, a watch-only packet and a replay gap', () => {
  expect(viewerPacket(sample)).toMatchObject({ rpm: null, speedMph: null, throttle: null, boostPsi: null });
  expect(viewerPacket({ ...sample, v: { rpm: 0, speed: 0, throttle: 0, map: 101 } }))
    .toMatchObject({ rpm: 0, speedMph: 0, throttle: 0, boostPsi: 0 });
  expect(viewerPacket(null, 95)).toMatchObject({ heartRate: 95, rpm: null });
  expect(Object.values(viewerPacket(null)).every(x => x === null)).toBe(true);
});

test('viewer units and calibrated pedal are consistent across playback and live data', () => {
  const p = viewerPacket({ ...sample, throttle: 45, boost: 68.94757,
    v: { speed: 96.56064, pedal: 50, map: 170, oil: 100, coolant: 0, hr: 72 } });
  expect(p.speedMph).toBeCloseTo(60);
  expect(p.boostPsi).toBeCloseTo(10);
  expect(p).toMatchObject({ oilTemp: 212, coolantTemp: 32, throttle: 45, heartRate: 72 });
});
