/** The live engine with a pretend car and phone: which source ends up on screen, and what is kept from the others. */
import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';

const real = Date.now, realEvery = global.setInterval;
const timers: ReturnType<typeof setInterval>[] = [];
let e: any, now = real();
jest.mock('react-native-ble-plx', () => ({ BleManager: class {} }));
jest.mock('react-native-bluetooth-classic', () => ({}));

const put = (o: Record<string, number>) => { Object.assign(e.values, o); e.mark(o); };
const step = (car: Record<string, number>, gps: number | null, hpa: number | null, ms = 200) => {
  now += ms; put(car);
  if (gps != null) e.onFix({ lat: 1, lon: 1, alt: 5, heading: 0, speed: gps, t: now, acc: 5, altAcc: 3 });
  if (hpa != null) e.onHpa(hpa);
  e.emitSample(now);
  return e.state.sample;
};

beforeAll(async () => {
  Date.now = () => now;
  global.setInterval = ((...a: Parameters<typeof realEvery>) => { const h = realEvery(...a); timers.push(h); return h; }) as typeof setInterval;
  e = require('../src/telemetry/engine').engine;
  e.kind = { classic: 'x' }; e.running = true; e.set({ status: 'live' });
  e.startTrip = async () => {}; // only the live numbers are under test
  await e.startBaro();
});
afterAll(() => { Date.now = real; global.setInterval = realEvery; timers.forEach(clearInterval); });

describe('sources in the live engine', () => {
  test('moving: the car\'s speed without its rounding, and boost against the phone barometer', () => {
    for (let i = 0; i < 30; i++) step({ rpm: 800, speed: 0, map: 40, baro: 101, coolant: 90 }, 0, 1005);
    let s: any;
    for (let k = 2; k <= 60; k += 2) s = step({ rpm: 2500, speed: k, map: 130, baro: 97 }, k + 1, 1005);
    expect(s.speed).toBe(60);
    expect(s.v.spd).toBeCloseTo(60.955, 2);
    expect(s.v).toMatchObject({ baro: 97, gpsSpd: 61, gpsAcc: 5 });
    expect(s.boost).toBeCloseTo(130 - s.v.baroRef, 1);
    expect(s.v.baroRef).toBeGreaterThan(99);
  });

  test('car speed lost: GPS takes over and says so, with no made-up gear', () => {
    let s: any;
    for (let i = 0; i < 25; i++) s = step({ rpm: 2500 }, 58, 1005);
    expect(s.v).toMatchObject({ spdGps: 1, spd: 58 });
    expect(e.channelInfo('speed')).toMatchObject({ source: 'PHONE', origin: 'GPS' });
    s = step({ rpm: 2500, speed: 56 }, 57, 1005);
    expect(s.v.spdGps).toBeFalsy();
    expect(s.v.spd).toBeCloseTo(56.955, 2);
  });
});
