/** Turbo response: the time boost takes to build, and only on pulls that can be compared. */
import { describe, expect, test } from '@jest/globals';
import { analyzeTripHealth } from '@core/domain/health/analyze';
import { boostBuilds } from '@core/domain/health/boostBuild';
import { applyTrip, emptyHealthState, metricText, replayHealth } from '@core/domain/health/evaluate';
import type { Sample } from '../src/telemetry/types';
import { drive, input, season } from './fixtures/healthTrips';

type Shape = { sec?: number; rpm?: number; rpmEnd?: number; pedal?: number; before?: number; coolant?: number; stepMs?: number; polled?: boolean };
/** 5 s of steady driving, then boost climbing in a straight line from 0 to 80 kPa; `sec` = seconds from 10 to 50. */
function pull({ sec = 0.4, rpm = 2500, rpmEnd = rpm + 300, pedal = 90, before = 0, coolant = 85, stepMs = 150, polled = false }: Shape = {}, at = 0): Sample[] {
  const out: Sample[] = [], perMs = 40 / (sec * 1000);
  for (let t = 0; t <= 7000; t += polled ? stepMs / 3 : stepMs) {
    const read = polled ? Math.floor(t / stepMs) * stepMs : t; // between two polls a sample repeats the last pressure
    const on = read >= 5000, boost = on ? Math.min(80, (read - 5000) * perMs) : read > 3000 && read < 4000 ? before : 0;
    out.push({ t: at + t, lat: null, lon: null, alt: null, heading: null, speed: 60, rpm: on ? rpm + ((rpmEnd - rpm) * (read - 5000)) / 2000 : rpm, throttle: on ? pedal : 20, boost, gear: 4, gLat: 0, gLon: 0, gTot: 0, intensity: 0,
      v: { map: 101 + boost, coolant }, ...(polled ? { fresh: read === t ? ['rpm', 'map'] : ['rpm'] } : {}) });
  }
  return out;
}

describe('timing', () => {
  test.each([0.32, 0.43, 0.8])('%s s is measured between readings, also when samples repeat the last one', (sec) => {
    for (const polled of [false, true]) {
      const r = boostBuilds(pull({ sec, polled })); expect(r).toHaveLength(1); expect(Math.abs(r[0] - sec)).toBeLessThan(0.03);
    }
  });
  test.each<[string, Shape]>([
    ['rpm too low', { rpm: 1800 }], ['rpm too high', { rpm: 3400 }], ['a shift during the pull', { rpmEnd: 1500 }], ['half gas', { pedal: 45 }],
    ['turbos still spinning from boost just before', { before: 60 }], ['cold engine', { coolant: 60 }], ['readings too far apart', { stepMs: 500 }],
  ])('not timed: %s', (_, o) => { expect(boostBuilds(pull(o))).toEqual([]); });
  test('no pressure reading, or a drive that starts in the pull: nothing, never a zero', () => {
    expect(boostBuilds(pull().map((s) => ({ ...s, v: { coolant: 85 } })))).toEqual([]);
    expect(boostBuilds(pull().filter((s) => s.t > 4500))).toEqual([]);
  });
});

describe('tracked per drive', () => {
  /** the made-up drive jumps straight to full boost, so its own pulls are left out here and a timed one follows */
  const trip = (i: number, sec: number | null) => {
    const s = drive(i, season(i)).filter((_, k) => k < 720);
    return analyzeTripHealth(sec == null ? s : [...s, ...pull({ sec }, s[s.length - 1].t + 1000)], input(i, season(i)));
  };
  test('one pull is enough for a value; a drive without one has none and keeps the last', () => {
    const a = trip(0, 0.43), b = trip(1, null);
    expect(a.stats.boost_build_s.WOT_BOOST).toMatchObject({ n: 1, sd: null }); expect(a.stats.boost_build_s.WOT_BOOST!.mean).toBeCloseTo(0.43, 2);
    expect(b.stats.boost_build_s).toBeUndefined();
    const one = applyTrip(emptyHealthState(), a).state;
    expect(applyTrip(one, b).state.boost_build).toEqual(one.boost_build); expect(one.boost_build!.sec).toBeCloseTo(0.43, 2);
    expect(metricText('boost_build_s', 's', 0.434, true)).toBe('0.43 s');
  });
  test('normal spread stays quiet; boost taking twice as long is flagged', () => {
    const real = [0.44, 0.43, 0.52, 0.35, 0.32, 0.35, 0.43, 0.47];
    const base = Array.from({ length: 20 }, (_, i) => trip(i, real[i % real.length]));
    const alerts = (extra: number[]) => { const { verdicts } = replayHealth([...base, ...extra.map((x, k) => trip(20 + k, x))]); return verdicts.map((v) => v.alerts.filter((a) => a.metric === 'boost_build_s')); };
    expect(alerts([0.52, 0.5, 0.52]).flat()).toEqual([]);
    // one or two pulls a drive vary a lot, so only a time about twice the normal one raises an alert
    expect(alerts([0.9]).pop()![0]).toMatchObject({ level: 'inspect', title: 'Boost build time' });
  });
});
