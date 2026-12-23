import { expect, test } from '@jest/globals';
import { analyzeTrip } from '../src/telemetry/tripAnalyzer';
import type { Sample } from '../src/telemetry/types';

const config = { transmission: 'MT' as const, tireCircM: 2.12, curbKg: 1604, driverKg: 80, cdA: 0.66, catHotC: 45, blipMinKmh: 24.1 };
const sample = (t: number, speed: number): Sample => ({ t, speed, lat: null, lon: null, alt: null, heading: null, rpm: 2000, throttle: 80, boost: 5, gear: 3, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: { cact: 50 } });

test('trip analyzer uses only supplied samples, setup and fallback time', () => {
  const samples = [sample(1000, 36), sample(2000, 36), sample(3000, 36), sample(9000, 36)];
  const out = analyzeTrip(7, samples, 'daily', config, 1234);
  expect(out).toMatchObject({ id: 7, startedAt: 1000, endedAt: 9000, maxSpeed: 36, pctBoost: 100, pctWot: 100, samples: 4, short: true });
  expect(out.distanceKm).toBeCloseTo(0.02);
  expect(out.health?.heatSoakSec).toBe(2);
  expect(analyzeTrip(7, samples, 'daily', { ...config, catHotC: 55 }, 1234).health?.heatSoakSec).toBe(0);
  expect(analyzeTrip(8, [], 'daily', config, 1234).startedAt).toBe(1234);
});
