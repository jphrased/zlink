/** One reading, several sensors: who is shown, who steps in, and when they disagree (telemetry-core crossCheck.ts). */
import { describe, expect, test } from '@jest/globals';
import { fixSteps, SourceCheck, type SourceIn, SpeedSteps } from '../packages/telemetry-core/src/crossCheck';
import { cleanRecorded, steppedSpeed } from '../packages/telemetry-core/src/recorded';
import { CriticalMonitor } from '../packages/telemetry-core/src/domain/health/critical';
import { evaluateHealth, tempLost } from '../packages/telemetry-core/src/domain/health/alerts';
import { RunTracker } from '../packages/telemetry-core/src/runs';
import { roadSpeed, type Sample } from '../packages/telemetry-core/src/types';
import { isPull, periodics, PriorityPlan, pullPids, tiers } from '../src/obd/priority';
import { PIDS } from '../src/obd/pids';
import { PhoneImu } from '../src/telemetry/sensors';
import { verifiedSet } from '../src/telemetry/sensorVerify';

const base: SourceIn = { t: 0, car: 100, carAge: 100, gps: 101, gpsAge: 500, gpsAccM: 5, gLon: 0, stepped: true, carBaro: 101, carBaroAge: 1000, phoneHpa: 1005, phoneAge: 100 };
const S = (o: Partial<Sample> = {}): Sample => ({ t: 0, lat: null, lon: null, alt: null, heading: null, speed: 0, rpm: 2000, throttle: 10, boost: 0, gear: null, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, ...o });
/** run a steady situation for `s` seconds, return the last answer and every note */
const hold = (c: SourceCheck, i: Partial<SourceIn>, from: number, s: number) => {
  let out = c.feed({ ...base, ...i, t: from }); const notes: string[] = [...out.notes];
  for (let t = from + 200; t <= from + s * 1000; t += 200) { out = c.feed({ ...base, ...i, t }); notes.push(...out.notes); }
  return { out, notes };
};

describe('road speed', () => {
  test('the car leads, with its 2 km/h rounding put right; a stopped car stays at 0', () => {
    expect(new SourceCheck().feed(base)).toMatchObject({ speed: fixSteps(100), speedFrom: 'car' });
    expect(new SourceCheck().feed({ ...base, stepped: false }).speed).toBe(100);
    expect(new SourceCheck().feed({ ...base, car: 0 }).speed).toBe(0);
  });
  test('GPS steps in when the car goes quiet, and hands back', () => {
    const c = new SourceCheck(); c.feed(base);
    const lost = c.feed({ ...base, t: 5000, carAge: 4000 });
    expect(lost).toMatchObject({ speed: 101, speedFrom: 'gps' }); expect(lost.notes).toHaveLength(1);
    expect(c.feed({ ...base, t: 6000 })).toMatchObject({ speedFrom: 'car', notes: [expect.stringMatching(/again/)] });
  });
  test('an old or rough GPS fix never steps in', () => {
    for (const bad of [{ gpsAge: 2500 }, { gpsAccM: 40 }, { gpsAccM: null }, { gps: null }]) expect(new SourceCheck().feed({ ...base, carAge: 4000, ...bad }).speedFrom).toBe('none');
  });
  test('a lasting disagreement is noted once, the car keeps the screen; hard braking is not a disagreement', () => {
    const c = new SourceCheck();
    const r = hold(c, { gps: 120 }, 0, 30);
    expect(r.notes).toEqual([expect.stringMatching(/disagree/)]);
    expect(r.out).toMatchObject({ speedFrom: 'car', mismatch: { speed: true } });
    expect(hold(c, {}, 31_000, 30).out.mismatch.speed).toBe(false);
    expect(hold(new SourceCheck(), { gps: 120, gLon: -0.4 }, 0, 30).notes).toEqual([]);
  });
  test('2 km/h steps are found from the readings, and one odd reading rules them out', () => {
    const a = new SpeedSteps(); let r = null as boolean | null;
    for (let k = 0; k <= 16; k += 2) r = a.feed(k);
    expect(r).toBeNull(); a.feed(18); expect(a.feed(20)).toBe(true);
    expect(a.feed(21)).toBe(false); expect(a.feed(22)).toBe(false);
  });
  test('old recordings: read with the correction, the stored reading stays; GPS-only and odd-step drives are left alone', () => {
    const s = Array.from({ length: 30 }, (_, i) => S({ t: i * 200, speed: i * 2 }));
    const c = cleanRecorded(s);
    expect(steppedSpeed(s)).toBe(true);
    expect([c[10].speed, roadSpeed(c[10]), roadSpeed(c[0])]).toEqual([20, 20.955, 0]);
    expect(cleanRecorded(c)).toBe(c); // not twice
    expect(s[10].v.spd).toBeUndefined();
    expect(steppedSpeed(s.map((x) => ({ ...x, rpm: 0 })))).toBe(false);
    expect(steppedSpeed(s.map((x, i) => ({ ...x, speed: i })))).toBe(false);
  });
  test('a switch to GPS halfway ends a timed run instead of counting the jump', () => {
    const tr = new RunTracker(); let t = 0;
    for (; t < 2000; t += 100) tr.feed(S({ t, v: { spd: 0 } }));
    for (let k = 0; k <= 60; k += 5, t += 200) tr.feed(S({ t, speed: k, v: { spd: k } }));
    for (let k = 90; k <= 130; k += 5, t += 200) tr.feed(S({ t, speed: k, v: { spd: k, spdGps: 1 } }));
    expect(tr.results.filter((r) => r.kind === '0-60 mph')).toEqual([]);
  });
});

describe('air pressure under boost', () => {
  test('phone barometer, lined up with the car while parked: the car\'s own dip on the move no longer adds boost', () => {
    const c = new SourceCheck();
    hold(c, { car: 0, gps: 0 }, 0, 20);
    const r = c.feed({ ...base, t: 30_000, carBaro: 96 });
    expect(r.baroFrom).toBe('phone'); expect(r.baro).toBeCloseTo(101, 5);
  });
  test('it follows a real climb', () => {
    const c = new SourceCheck(); hold(c, { car: 0, gps: 0 }, 0, 20);
    expect(c.feed({ ...base, t: 30_000, phoneHpa: 985, carBaro: 99 }).baro).toBeCloseTo(99, 5);
  });
  test('never lined up, gone quiet or far apart while parked: the car\'s reading', () => {
    expect(new SourceCheck().feed(base)).toMatchObject({ baro: 101, baroFrom: 'car' });
    const c = new SourceCheck(); hold(c, { car: 0 }, 0, 10);
    expect(c.feed({ ...base, t: 20_000, phoneAge: 9000 }).baroFrom).toBe('car');
    const far = hold(new SourceCheck(), { car: 0, gps: 0, phoneHpa: 950 }, 0, 10);
    expect(far.out).toMatchObject({ baroFrom: 'car', mismatch: { baro: true } }); expect(far.notes).toHaveLength(1);
  });
});

describe('a temperature that stopped updating', () => {
  const lim = { oilWarmC: 80, oilHotC: 118, coolantHotC: 108, catHotC: 70 };
  const input = { v: { oil: 100, coolant: 90 }, rpm: 3000, speed: 80, cooldownSec: 0, knockRetard: 0, soak: null, opc: null, reconnecting: false, now: 0 };
  const ids = (o: object) => evaluateHealth({ ...input, ...o } as never, lim).map((d) => d.id);
  test('is said out loud; a fresh one, a missing sensor and a reconnect are not', () => {
    expect(ids({ ages: { oil: 1000, coolant: 20_000 } })).toEqual(['coolLost']);
    expect(ids({ ages: { oil: 20_000, coolant: 1000 } })).toEqual(['oilLost']);
    expect(ids({ ages: { oil: 5000, coolant: 5000 } })).toEqual([]);
    expect(ids({ v: {}, ages: { oil: null, coolant: null } })).toEqual([]);
    expect(ids({ reconnecting: true, ages: { oil: 20_000, coolant: 20_000 } })).toEqual(['reconnect']);
  });
  test('a hot reading that froze keeps its red banner', () => expect(ids({ v: { oil: 100, coolant: 115 }, ages: { oil: 1000, coolant: 20_000 } })).toEqual(['coolHot', 'coolLost']));
  test('the overheat alarm does not count a frozen value', () => {
    const m = new CriticalMonitor(); let n = 0;
    for (let t = 0; t < 60_000; t += 500) n += m.feed({ t, rpm: 3000, coolantF: tempLost(120, t > 2000 ? 16_000 : 100) ? null : 248, oilTempF: null, voltage: 14, oilPsi: null, coolantLimitF: 226 }).length;
    expect(n).toBe(0);
  });
});

describe('pulls', () => {
  const zed = PIDS.filter((p) => !['iat', 'cact', 'compOut'].includes(p.key));
  test('mixture (one per bank), timing and turbo speed', () => {
    expect(pullPids(zed).map((p) => p.key).sort()).toEqual(['lambda1', 'lambda5', 'timing', 'turboRpm']);
    expect([isPull(95, 4500), isPull(40, 4500), isPull(95, 1500)]).toEqual([true, false, false]);
  });
  const count = (pulling: boolean) => {
    const p = new PriorityPlan(tiers(zed), 6), n: Record<string, number> = {};
    for (let t = 10_000; t < 20_000; t += 60) for (const d of p.next(t, pulling) ?? []) n[d.key] = (n[d.key] ?? 0) + 1;
    return n;
  };
  test('Coach: read several times a second on the gas, and temperatures still come round', () => {
    const on = count(true), off = count(false);
    expect(on.timing).toBeGreaterThan(20); expect(off.timing).toBeLessThan(4);
    expect(on.coolant).toBeGreaterThanOrEqual(1); expect(on.oil).toBeGreaterThanOrEqual(1);
    expect(on.speed).toBeGreaterThan(off.speed * 0.85); // gear and boost readings keep their pace
  });
  test('streaming: twice a second, everything still asked for once', () => {
    const { list, rest } = periodics(tiers(zed)); const asked = list.flatMap((x) => x.data.slice(4, 2 + 2 * parseInt(x.data.slice(0, 2), 16)).match(/../g)!);
    expect(new Set(asked).size).toBe(asked.length); expect(asked.length + rest.length).toBe(zed.length);
    expect(list.find((x) => x.data.startsWith('02010E'))?.ms ?? list.find((x) => /0E/.test(x.data))!.ms).toBeLessThan(600);
  });
});

test('phone motion is stored as the plain mean since the last sample', () => {
  const imu = new PhoneImu(), g = { x: 0, y: 0, z: 9.81 };
  imu.feed({ x: 1, y: 0, z: 0 }, g, { x: 0, y: 0, z: 0.1 }); imu.feed({ x: 3, y: 2, z: 0 }, g, { x: 0, y: 0, z: 0.3 });
  expect(imu.takeMotion()).toEqual({ mAx: 2, mAy: 1, mAz: 0, mGx: 0, mGy: 0, mGz: 9.81, mYaw: 0.2 });
  expect(imu.takeMotion()).toBeNull();
});
test('a sensor check made in the demo drive does not verify the real car', () => {
  const real = { at: 1, channel: 'oilPress', verdict: 'off' as const, source: 'obd' }, demo = { at: 2, channel: 'oilPress', verdict: 'match' as const, source: 'sim' };
  expect(verifiedSet([demo]).size).toBe(0); expect(verifiedSet([real, demo]).size).toBe(0);
  expect(verifiedSet([{ ...real, verdict: 'match' }]).has('oilPress')).toBe(true);
});
