/** The number audit of 2026-12-25: what the corrected numbers must keep doing. All readings here are made up. */
import { describe, expect, test } from '@jest/globals';
import { cleanRecorded, FuelLevel, HandledPhone, LoosePhone } from '../packages/telemetry-core/src/recorded';
import { liveAir } from '../packages/telemetry-core/src/chargeAir';
import { replayShiftRpm, TABLE_SINCE } from '../packages/telemetry-core/src/cockpit/replayModel';
import { COOLANT_HOT_C, cToF, OIL_HOT_C } from '../packages/telemetry-core/src/domain/health/limits';
import { rpmAt } from '../packages/telemetry-core/src/gearRatio';
import { RunTracker } from '../packages/telemetry-core/src/runs';
import { ShiftTracker, type ShiftEvent } from '../src/telemetry/derived';
import { migrateHeat, settings } from '../src/telemetry/settings';
import { analyzeTrip } from '../src/telemetry/tripAnalyzer';
import type { Sample } from '../src/telemetry/types';

const S = (p: Partial<Sample>): Sample => ({ t: 0, lat: null, lon: null, alt: null, heading: null, speed: 0, rpm: 800, throttle: 0, boost: 0, gear: null, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, ...p });
const revs = (g: number, kph: number) => rpmAt(g, kph, settings().tireCircM);

describe('a loose phone (Dec 31: 1.48 g on a straight road)', () => {
  /** 10 Hz at 72 km/h; tilt in degrees and turn rate in rad/s (g = 2.04 x yaw) per sample */
  const rec = (f: (i: number) => { tilt: number; yaw: number }, motion = true) => Array.from({ length: 100 }, (_, i) => {
    const { tilt, yaw } = f(i), a = (tilt * Math.PI) / 180, g = (20 * yaw) / 9.81;
    return S({ t: i * 100, speed: 72, gLat: g, gLon: 0.1, gTot: Math.hypot(g, 0.1), v: { turnG: g, ...(motion ? { mGx: 9.81 * Math.sin(a), mGy: 0, mGz: 9.81 * Math.cos(a), mYaw: yaw } : {}) } });
  });
  const falls = (i: number) => ({ tilt: i < 50 ? 0 : Math.min(60, (i - 50) * 15), yaw: i >= 50 && i < 54 ? 0.6 : 0 });
  const weave = (i: number) => ({ tilt: Math.sin(i), yaw: i % 10 < 5 ? 0.45 : -0.45 }); // mounted, 0.92 g left and right
  test('its turning is not cornering; braking and the rest of the drive stay', () => {
    const c = cleanRecorded(rec(falls));
    expect(Math.max(...c.map((x) => Math.abs(x.gLat)))).toBe(0);
    expect(c[52].v.turnG).toBeUndefined(); expect(c[52].gLon).toBe(0.1); expect(c[52].gTot).toBeCloseTo(0.1);
    expect(c[10].v.turnG).toBe(0);
    expect(cleanRecorded(c)).toBe(c); // not twice
  });
  test('quick left-right in a mounted phone is real', () => { const s = rec(weave); expect(cleanRecorded(s)).toBe(s); });
  test('a recording without phone motion stays as it is', () => { const s = rec(falls, false); expect(cleanRecorded(s)).toBe(s); });
  test('live: off at once, back 1.5 s after the phone lies still', () => {
    const p = new LoosePhone(), h = new HandledPhone(), off = rec(falls).filter((x) => h.feed(x.t, x.gLat, x.gLon, 0, p.feed(x.t, x.speed, x.v)).handled).map((x) => x.t);
    expect(off[0]).toBeLessThanOrEqual(5200); expect(off[off.length - 1]).toBeGreaterThan(6500); expect(off[off.length - 1]).toBeLessThan(7500);
  });
});

describe('shifts', () => {
  /** 10 Hz: [seconds, km/h from, km/h to, rpm (number or gear's own), pedal] */
  type Leg = [number, number, number, number | { gear: number }, number];
  const drive = (legs: Leg[]) => {
    const tr = new ShiftTracker(), set = settings(), out: ShiftEvent[] = [];
    let t = 0;
    for (const [sec, a, b, r, throttle] of legs) for (let i = 0; i < sec * 10; i++, t += 100) {
      const speed = a + ((b - a) * i) / (sec * 10);
      const e = tr.feed(S({ t, speed, throttle, gear: typeof r === 'number' ? null : r.gear, rpm: typeof r === 'number' ? r : revs(r.gear, speed) }), set, 'daily');
      if (e) out.push(e);
    }
    return out;
  };
  test('pulling away from a stop is not clutch slip', () => {
    const e = drive([[2, 0, 0, 800, 0], [2, 0, 12, 1800, 30], [3, 12, 30, { gear: 1 }, 30], [0.4, 30, 30, 2500, 0], [3, 30, 45, { gear: 2 }, 30]]);
    expect(e.length).toBeGreaterThan(0);
    expect(e.every((x) => !x.slip)).toBe(true);
  });
  test('a stop between two gears is not a long shift', () => {
    const e = drive([[3, 50, 60, { gear: 3 }, 25], [4, 60, 0, 900, 0], [10, 0, 0, 800, 0], [2, 0, 12, 1800, 30], [3, 12, 30, { gear: 1 }, 30]]);
    expect(e.filter((x) => x.from === 3)).toEqual([]);
    expect(e.every((x) => x.durationMs <= 4000)).toBe(true);
  });
  test('revs flaring above the new gear on the gas is still slip', () => {
    const e = drive([[3, 60, 80, { gear: 3 }, 80], [0.3, 80, 80, 4200, 0], [1.6, 80, 90, revs(4, 85) * 1.4, 80], [3, 90, 100, { gear: 4 }, 80]]);
    expect(e.find((x) => x.from === 3 && x.to === 4)?.slip).toBe(true);
  });
});

describe('impossible G is the phone being handled', () => {
  const s = Array.from({ length: 80 }, (_, i) => S({ t: i * 100, speed: 50, gLat: i === 40 ? 4.9 : 0.6, gTot: i === 40 ? 4.9 : 0.6 }));
  test('recorded: gone with the 1.5 s either side, the rest stays', () => {
    const c = cleanRecorded(s);
    expect(c.filter((x) => x.gLat === 0).map((x) => x.t)).toEqual(s.filter((x) => Math.abs(x.t - 4000) <= 1500).map((x) => x.t));
    expect(Math.max(...c.map((x) => x.gTot))).toBeCloseTo(0.6);
    expect(s[40].gLat).toBe(4.9); // the recording itself is not touched
    expect(analyzeTrip(1, s, 'daily', settings(), 0).maxG).toBeCloseTo(0.6);
  });
  test('nothing to correct: the same recording comes back', () => { const ok = s.filter((x) => x.gLat < 1); expect(cleanRecorded(ok)).toBe(ok); });
  test('live: no G while it lasts, and no peak from just before it', () => {
    const h = new HandledPhone(), peaks: number[] = [];
    const handled = s.map((x) => { const r = h.feed(x.t, x.gLat, x.gLon); peaks.push(...r.settled.map((g) => g.gLat)); return r.handled; });
    expect(handled.filter(Boolean)).toHaveLength(15);
    expect(Math.max(...peaks)).toBeCloseTo(0.6);
    const raw = new HandledPhone(); // already refused by the live limit, so G reads 0, but the sensor's own size still counts
    expect(raw.feed(0, 0, 0, 3).handled).toBe(true);
    expect(raw.feed(1000, 0.9, 0).handled).toBe(true);
    expect(raw.feed(1600, 0.2, 0).handled).toBe(false);
  });
});

test('knock and wheel slip only count when the car measured them', () => {
  const [guess, real] = cleanRecorded([S({ v: { knockRet: 4, slip: 40 } }), S({ t: 100, v: { knockRet: 4, knock: 1, slip: 12, ws_rl: 50, ws_rr: 50 } })]);
  expect(guess.v).toEqual({});
  expect(real.v).toMatchObject({ knockRet: 4, slip: 12 });
  const sum = (v: Record<string, number>) => analyzeTrip(1, Array.from({ length: 20 }, (_, i) => S({ t: i * 100, rpm: 3000, v })), 'daily', settings(), 0).health!;
  expect(sum({ knockRet: 4 })).toMatchObject({ knockMeasured: false, knockEvents: 0, maxSlip: null });
  expect(sum({ knockRet: 4, knock: 1 })).toMatchObject({ knockMeasured: true, knockEvents: 1 });
});

test('replay marks the locked shift point; the old 6,600 for every mode is ignored', () => {
  const at = (t: number, mode: string) => replayShiftRpm({ t, gear: 3, v: { shiftTgt: 6600 } }, mode);
  expect(at(TABLE_SINCE - 1, 'backroad')).toBe(5650);
  expect(at(TABLE_SINCE - 1, 'drag')).toBe(6700);
  expect(at(TABLE_SINCE, 'backroad')).toBe(6600); // recorded by a build that uses the table: what Coach showed then
});

test('heat limits: 245 °F oil, 226 °F coolant; an oil limit picked in Garage stays', () => {
  expect(Math.round(cToF(OIL_HOT_C))).toBe(245);
  expect(Math.round(cToF(COOLANT_HOT_C))).toBe(226);
  expect(migrateHeat({ oilHotC: 130 }).oilHotC).toBe(OIL_HOT_C);
  expect(migrateHeat({ oilHotC: 125 }).oilHotC).toBe(125);
  expect(migrateHeat({ oilHotC: 130, heatV: 1 }).oilHotC).toBe(130); // chosen after the update
});

test('live air shows the sensor the car answers, and judges heat soak only where that makes sense', () => {
  expect(liveAir({ iatSensor: 30 }, false)).toEqual({ key: 'iatSensor', charge: false, limit: false });
  expect(liveAir({ iatSensor: 30, iat: 40 }, false)).toEqual({ key: 'iat', charge: false, limit: true });
  expect(liveAir({ cact: 50, iat: 40 }, false).key).toBe('iat');
  expect(liveAir({ cact: 50, iat: 40 }, true)).toEqual({ key: 'cact', charge: true, limit: true });
});

test('fuel level holds still while the fuel moves about', () => {
  const f = new FuelLevel();
  const out = Array.from({ length: 40 }, (_, i) => f.feed(i * 4000, i % 7 === 3 ? 14 : 44));
  expect(new Set(out)).toEqual(new Set([44]));
});

test('an ordinary pull-away is not a 60 ft run, a launch is', () => {
  const run = (accel: number) => {
    const d = new RunTracker(), kinds: string[] = [];
    for (let i = 0; i < 300; i++) { const t = i * 100; for (const r of d.feed(S({ t, speed: t < 1000 ? 0 : Math.min(60, ((t - 1000) / 1000) * accel * 3.6), rpm: 3000, throttle: 50 }))) kinds.push(r.kind); }
    return kinds;
  };
  expect(run(0.4)).toEqual([]);
  expect(run(4)).toContain('60 ft');
});
