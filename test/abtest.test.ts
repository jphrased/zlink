import { describe, expect, test } from '@jest/globals';
/**
 * Setup A/B and My Z Baseline, fed with simulated pull sessions:
 * Stock vs Z1 intake (+5 % torque) and Stock vs CZP heat exchanger (slower charge-air rise, faster recovery).
 */
import { pullSession } from '../src/telemetry/simScript';
import { summarize } from '../src/db/trips';
import { compareSetups, guessKind, pullMetrics, PullAB } from '../src/telemetry/abtest';
import { buildProfile, tripBaseline } from '../src/telemetry/baseline';
import { assertAllFinite } from './helpers';

const DAY = 86400000;
function session(id: number, car: Parameters<typeof pullSession>[0]) {
  const d = pullSession(car);
  const sum = summarize(id, d.samples, 'daily');
  const ab: PullAB[] = (sum.pulls ?? []).map((p) => pullMetrics(id, d.samples, p, sum.ambientC ?? null));
  return { d, sum, ab, baseline: tripBaseline(d.samples, { pullAB: ab }) };
}
const T0 = Date.UTC(2026, 10, 1);
const stock = [1, 2, 3].map((k) => session(k, { seed: k, ambientC: 20 + k * 2, startT: T0 + k * DAY }));
const intake = [4, 5, 6].map((k) => session(k, { seed: k, ambientC: 14 + k * 2, torqueScale: 1.05, startT: T0 + k * DAY }));
const hx = [7, 8, 9].map((k) => session(k, { seed: k, ambientC: 8 + k * 2, catRisePerSec: 1.0, catRecoverK: 0.06, startT: T0 + k * DAY }));
const all = (xs: typeof stock) => xs.flatMap((x) => x.ab);
const row = (r: ReturnType<typeof compareSetups>, key: string) => r.rows.find((x) => x.key === key)!;

describe('pull metrics', () => {
  test('every session has the response pull plus three roll-ons, all finite', () => {
    for (const s of [...stock, ...intake, ...hx]) {
      expect(s.ab.length).toBe(4);
      expect(assertAllFinite(s.ab)).toEqual([]);
      for (const p of s.ab) { expect(p.gear).toBe(3); expect(p.w3065).not.toBeNull(); expect(p.catRise!).toBeGreaterThan(0); }
    }
  });
  test('mod titles map to the right comparison', () => {
    expect(guessKind('Z1 cold air intake')).toBe('power');
    expect(guessKind('CZP heat exchanger')).toBe('cooling');
  });
});

describe('Stock vs Z1 intake (power)', () => {
  const r = compareSetups(all(stock), all(intake), 'power');
  test('compares like with like', () => {
    expect(r.gear).toBe(3);
    expect(r.note).toBeNull();
    expect(r.a.n).toBe(12);
    expect(r.b.n).toBe(12);
  });
  test('median, spread and the 3,000–6,500 rpm window delta', () => {
    const w = row(r, 'w3065');
    for (const s of [w.a!, w.b!]) { expect(s.min).toBeLessThanOrEqual(s.median); expect(s.median).toBeLessThanOrEqual(s.max); }
    const delta = (w.b!.median - w.a!.median) / w.a!.median;
    expect(delta).toBeLessThan(-0.02); // +5 % torque → a few % quicker through the window
    expect(delta).toBeGreaterThan(-0.08);
    expect(w.b!.max).toBeLessThan(w.a!.min); // no overlap: the spread is tight enough to call it
    expect(row(r, 'peakWhp').b!.median).toBeGreaterThan(row(r, 'peakWhp').a!.median);
  });
  test('a hot-day pull outside ±8 °C of the median is left out', () => {
    const hot = session(99, { seed: 99, ambientC: 45, startT: T0 + 20 * DAY });
    const r2 = compareSetups([...all(stock), ...hot.ab], all(intake), 'power');
    expect(r2.a.n).toBe(12);
  });
  test('too few pulls says so instead of guessing', () => {
    const r3 = compareSetups(stock[0].ab.slice(0, 1), all(intake), 'power');
    expect(r3.note).toMatch(/at least 2 comparable pulls/);
  });
});

describe('Stock vs CZP heat exchanger (cooling)', () => {
  const r = compareSetups(all(stock), all(hx), 'cooling');
  test('charge-air rise per pull and recovery time both improve', () => {
    const rise = row(r, 'catRise'), rec = row(r, 'catRecoverSec');
    expect(rise.b!.median).toBeLessThan(rise.a!.median * 0.8);
    expect(rec.b!.median).toBeLessThan(rec.a!.median);
    expect(rec.a!.median).toBeGreaterThan(0);
    expect(rec.a!.median).toBeLessThanOrEqual(180);
  });
});

describe('My Z Baseline', () => {
  const trip = (s: ReturnType<typeof session>, id: number) => ({ id, startedAt: s.d.samples[0].t, source: 'obd', short: s.sum.short, baseline: s.baseline });
  const five = [1, 2, 3, 4, 5].map((k) => session(10 + k, { seed: 10 + k, startT: T0 + k * DAY }));
  test('per-trip inputs are measured', () => {
    const b = five[0].baseline;
    expect(b.idleRpm!).toBeGreaterThan(700); expect(b.idleRpm!).toBeLessThan(820);
    expect(b.chargeV!).toBeCloseTo(14.2, 1);
    expect(b.catRecovery!).toBeGreaterThan(0);
    expect(b.boostResponseMs!).toBeGreaterThan(300); expect(b.boostResponseMs!).toBeLessThan(4000);
  });
  test('ready after 5 real-car trips; range brackets the median', () => {
    const p = buildProfile(five.map((s, i) => trip(s, i + 1)), []);
    expect(p.ready).toBe(true);
    expect(p.metrics.map((m) => m.key).sort()).toEqual(['boostResponseMs', 'catRecovery', 'chargeV', 'idleRpm']);
    for (const m of p.metrics) { expect(m.lo).toBeLessThanOrEqual(m.median); expect(m.median).toBeLessThanOrEqual(m.hi); expect(m.outside).toBe(false); }
  });
  test('sim and phone-only trips do not count', () => {
    const p = buildProfile(five.map((s, i) => ({ ...trip(s, i + 1), source: i < 2 ? 'sim' : 'obd' })), []);
    expect(p.ready).toBe(false);
  });
  test('a logged mod starts a new profile', () => {
    const p = buildProfile(five.map((s, i) => trip(s, i + 1)), [{ at: T0 + 3.5 * DAY, kind: 'mod', title: 'Z1 intake' }]);
    expect(p.trips.length).toBe(2);
    expect(p.ready).toBe(false);
    expect(p.sinceTitle).toBe('Z1 intake');
  });
  test('a weak alternator on the latest trip is flagged as outside the normal range', () => {
    const weak = session(30, { seed: 30, chargeV: 13.4, startT: T0 + 9 * DAY });
    const p = buildProfile([...five.map((s, i) => trip(s, i + 1)), trip(weak, 6)], []);
    expect(p.metrics.find((m) => m.key === 'chargeV')!.outside).toBe(true);
  });
});
