import { describe, expect, test } from '@jest/globals';
import { analyzeTripHealth, HEALTH_VERSION } from '@core/domain/health/analyze';
import { heatLines, metricText, replayHealth } from '@core/domain/health/evaluate';
import { oilWarmupMin, pullCooldownSec } from '@core/domain/health/heatTimes';
import type { Sample } from '../src/telemetry/types';
import { input } from './fixtures/healthTrips';

type Shape = { sec: number; oil?: (t: number) => number; coolant?: (t: number) => number; run?: (t: number) => number | null; pulls?: [number, number][]; skip?: [number, number] };
/** 2 Hz samples; oil, coolant and the engine clock get a new reading every 4 s, like the real car. */
function make(o: Shape): Sample[] {
  const out: Sample[] = [], last: Record<string, number> = {};
  for (let k = 0; k < o.sec * 2; k++) {
    const t = k / 2, pull = (o.pulls ?? []).some(([a, b]) => t >= a && t < b), poll = k % 8 === 0;
    if (poll) for (const [key, f] of [['oil', o.oil ?? (() => 85)], ['coolant', o.coolant ?? (() => 84)], ['runTime', o.run ?? ((x: number) => x)]] as const) { const v = f(t); if (v == null) delete last[key]; else last[key] = Math.round(v); }
    if (o.skip && t >= o.skip[0] && t < o.skip[1]) continue;
    out.push({ t: 1_800_000_000_000 + t * 1000, lat: null, lon: null, alt: null, heading: null, speed: 80, rpm: pull ? 5000 : 2000, throttle: pull ? 90 : 15, boost: pull ? 90 : -40, gear: 4, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: { ...last, map: pull ? 190 : 60 }, fresh: poll ? ['oil', 'coolant', 'runTime', 'map'] : ['map'] } as Sample);
  }
  return out;
}
const warming = (t: number) => Math.min(86, 20 + t / 10); // 175 °F after about 594 s
/** 84 °C, `rise` hotter when the pull at 100-105 s ends, back over the next 40 s */
const bump = (rise: number) => (t: number) => (t < 104 ? 84 : 84 + rise * Math.max(0, 1 - (t - 104) / 40));

describe('oil warm-up', () => {
  test('counts the minutes from a cold start', () => { expect(oilWarmupMin(make({ sec: 700, oil: warming }))).toBeCloseTo(596 / 60, 1); });
  test('adds the time the engine ran before recording began', () => { expect(oilWarmupMin(make({ sec: 700, oil: warming, run: (t) => t + 300 }))).toBeCloseTo(896 / 60, 1); });
  test("the car's slow clock is fine, a restarted engine is not", () => {
    expect(oilWarmupMin(make({ sec: 700, oil: warming, run: (t) => t * 0.975 }))).toBeCloseTo(596 / 60, 1);
    expect(oilWarmupMin(make({ sec: 700, oil: warming, run: (t) => (t < 300 ? t : t - 300) }))).toBeNull();
  });
  test('empty for a warm start, a drive that never got warm, and no engine clock', () => {
    expect(oilWarmupMin(make({ sec: 700, oil: (t) => Math.min(86, 60 + t / 10) }))).toBeNull();
    expect(oilWarmupMin(make({ sec: 300, oil: warming }))).toBeNull();
    expect(oilWarmupMin(make({ sec: 700, oil: warming, run: () => null }))).toBeNull();
    expect(oilWarmupMin([])).toBeNull();
  });
  test("the last drive's hot reading in the first seconds doesn't hide a cold start", () => {
    expect(oilWarmupMin(make({ sec: 700, oil: (t) => (t < 8 ? 87 : warming(t)) }))).toBeCloseTo(596 / 60, 1);
  });
});

describe('cool-down after a pull', () => {
  const pulls: [number, number][] = [[100, 105]];
  test('seconds from the end of the pull until the coolant is back', () => {
    const [x, ...more] = pullCooldownSec(make({ sec: 300, coolant: bump(8), pulls }));
    expect(more).toEqual([]); expect(x).toBeGreaterThan(28); expect(x).toBeLessThan(40);
  });
  test('the thermostat wobble is not a heat-up', () => { expect(pullCooldownSec(make({ sec: 300, coolant: bump(3), pulls }))).toEqual([]); });
  test('left out: a dab of throttle, a cold engine, never back, a second pull first, a hole in the recording', () => {
    expect(pullCooldownSec(make({ sec: 300, coolant: bump(8), pulls: [[104, 105]] }))).toEqual([]);
    expect(pullCooldownSec(make({ sec: 300, coolant: (t) => bump(8)(t) - 20, pulls }))).toEqual([]);
    expect(pullCooldownSec(make({ sec: 400, coolant: (t) => (t < 104 ? 84 : 90), pulls }))).toEqual([]);
    expect(pullCooldownSec(make({ sec: 300, coolant: bump(8), pulls: [[100, 105], [120, 125]] }))).toEqual([]);
    expect(pullCooldownSec(make({ sec: 300, coolant: bump(8), pulls, skip: [110, 125] }))).toEqual([]);
  });
});

describe('in the drive record', () => {
  const rec = () => analyzeTripHealth(make({ sec: 900, oil: warming, coolant: (t) => (t < 700 ? Math.min(84, 30 + t / 5) : bump(8)(t - 600)), pulls: [[700, 705]] }), input(0, null));
  test('both numbers are saved, and neither can raise an alert', () => {
    const r = rec(), warm = r.stats.oil_warmup_min!.COLD_START!, cool = r.stats.pull_cooldown_s!.WOT_BOOST!;
    expect(r.v).toBe(HEALTH_VERSION);
    expect(warm.mean).toBeCloseTo(9.93, 1); expect(cool.n).toBe(1);
    expect(metricText('oil_warmup_min', 'min', warm.mean, true)).toBe('9.9 min');
    expect(metricText('pull_cooldown_s', 's', cool.mean, true)).toMatch(/^3\d s$/);
    expect(heatLines(r).map((x) => x.text)).toEqual(['9.9 min', expect.stringMatching(/^3\d s$/)]);
    const slow = Array.from({ length: 20 }, (_, i) => { const t = rec(); t.trip_id = `t${i}`; t.at += i * 86_400_000; if (i === 19) { t.stats.oil_warmup_min!.COLD_START!.mean = 40; t.stats.pull_cooldown_s!.WOT_BOOST!.mean = 170; } return t; });
    const last = replayHealth(slow).verdicts[19];
    expect(last.evals.some((e) => e.metric === 'oil_warmup_min')).toBe(true);
    expect(last.alerts.filter((a) => a.metric === 'oil_warmup_min' || a.metric === 'pull_cooldown_s')).toEqual([]);
  });
  test('a drive with neither leaves both empty', () => {
    const r = analyzeTripHealth(make({ sec: 300 }), input(0, null));
    expect(heatLines(r)).toEqual([]); expect(r.stats.oil_warmup_min).toBeUndefined(); expect(r.stats.pull_cooldown_s).toBeUndefined();
  });
});
