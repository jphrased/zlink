import { describe, expect, test } from '@jest/globals';
import { findBraking, findDnaCorners, type HandlingSample } from '@core/domain/driver/handling';
import { analyzeDriveDna, summarizeDna } from '@core/domain/driver/shifts';
import { brakingText, corneringText, handlingLevel, handlingLine } from '@core/domain/driver/text';
import { G_FIXED_AT } from '@core/trends';

const G = 9.80665, AFTER = G_FIXED_AT + 3_600_000, BEFORE = G_FIXED_AT - 86_400_000;
type Drive = HandlingSample & { rpm: number };
/** Made-up drive: g forward (−) and sideways as functions of seconds, seen the way the car sends it (2 km/h steps, rounded down). */
function drive(sec: number, o: { kmh?: number; brake?: (t: number) => number; lat?: (t: number) => number; dt?: number; t0?: number } = {}): Drive[] {
  const out: Drive[] = [], dt = o.dt ?? 130;
  let v = o.kmh ?? 80, next = 0;
  for (let ms = 0; ms <= sec * 1000; ms += 10) {
    if (ms >= next) { out.push({ t: (o.t0 ?? AFTER) + ms, speed: Math.floor(v / 2) * 2, rpm: 0, gLat: o.lat?.(ms / 1000) || 0.001, v: {} }); next += dt; }
    v = Math.max(0, v - (o.brake?.(ms / 1000) ?? 0) * G * 3.6 * 0.01);
  }
  return out;
}
/** one press or one corner: up to `g` over `ramp` s, held, and back */
const hump = (from: number, to: number, g: number, ramp = 1) => (t: number) => (t <= from || t >= to ? 0 : g * Math.min(1, (t - from) / ramp, (to - t) / ramp));

describe('braking from road speed', () => {
  test('the hardest part is right to a few hundredths of a g at any recording rate', () => {
    for (const dt of [40, 130, 220]) for (const g of [0.25, 0.4, 0.6]) {
      const [b, ...rest] = findBraking(drive(12, { kmh: 110, brake: hump(3, 7, g), dt }));
      expect(rest).toHaveLength(0); expect(Math.abs(b.peak - g)).toBeLessThan(0.035);
    }
  });
  test('built up and let off alike is even, whatever speed it starts from', () => {
    const tails = Array.from({ length: 40 }, (_, i) => findBraking(drive(12, { kmh: 100 + i * 0.05, brake: hump(3, 7, 0.3) }))[0].tail);
    expect(Math.abs(tails.reduce((a, b) => a + b) / tails.length - 0.5)).toBeLessThan(0.02);
  });
  test('lifting off before the brake does not make it look late', () => {
    const lift = (t: number) => Math.max(t > 1 && t < 7 ? 0.08 : 0, hump(3, 7, 0.3)(t));
    const mean = (f: (t: number) => number) => { const l = Array.from({ length: 40 }, (_, i) => findBraking(drive(12, { kmh: 100 + i * 0.05, brake: f }))[0].tail); return l.reduce((a, b) => a + b) / l.length; };
    expect(Math.abs(mean(lift) - mean(hump(3, 7, 0.3)))).toBeLessThan(0.03);
  });
  test('early and late braking are told apart', () => {
    const early = (t: number) => (t < 3 || t > 8 ? 0 : 0.35 - (t - 3) * 0.055), late = (t: number) => early(11 - t);
    expect(findBraking(drive(12, { kmh: 100, brake: early }))[0].tail).toBeLessThan(0.42);
    expect(findBraking(drive(12, { kmh: 100, brake: late }))[0].tail).toBeGreaterThan(0.58);
  });
  test('lifting off the gas, a tap on the brake and steady driving are not braking', () => {
    expect(findBraking(drive(20, { brake: hump(3, 15, 0.1) }))).toEqual([]);
    expect(findBraking(drive(12, { brake: hump(3, 4.2, 0.3, 0.3) }))).toEqual([]);
    expect(findBraking(drive(20))).toEqual([]); expect(findBraking([])).toEqual([]);
  });
  test('a hole in the recording, a late speed reading or GPS speed leaves the slowdown out', () => {
    const s = drive(12, { kmh: 110, brake: hump(3, 7, 0.4) }), mid = s.findIndex((x) => x.t - s[0].t > 5000);
    expect(findBraking(s.map((x, i) => (i >= mid ? { ...x, t: x.t + 1500 } : x)))).toEqual([]);
    expect(findBraking(s.map((x, i) => (i >= mid && i < mid + 7 ? { ...x, speed: s[mid].speed } : x)))).toEqual([]);
    expect(findBraking(s.map((x, i) => (i >= mid ? { ...x, v: { spdGps: 1 } } : x)))).toEqual([]);
  });
});

describe('corners from cornering G', () => {
  test('side, hardest part and one steady arc', () => {
    expect(findDnaCorners(drive(12, { kmh: 45, lat: hump(3, 7, 0.3) }))).toEqual([expect.objectContaining({ dir: 'right', arcs: 1, kmh: 45 })]);
    const [c] = findDnaCorners(drive(12, { kmh: 45, lat: (t) => -hump(3, 7, 0.3)(t) }));
    expect(c.dir).toBe('left'); expect(Math.abs(c.peak - 0.3)).toBeLessThan(0.02);
  });
  test('eased and taken up again is two arcs; a small wobble is not', () => {
    const lat = (dip: number) => (t: number) => hump(3, 9, 0.3)(t) - hump(5, 7, dip)(t);
    expect(findDnaCorners(drive(12, { kmh: 45, lat: lat(0.12) }))[0].arcs).toBe(2);
    expect(findDnaCorners(drive(12, { kmh: 45, lat: lat(0.03) }))[0].arcs).toBe(1);
  });
  test('lane changes, parking turns and corners where the G reading dropped out are left out', () => {
    expect(findDnaCorners(drive(12, { kmh: 110, lat: (t) => hump(3, 5, 0.2)(t) - hump(5, 7, 0.2)(t) }))).toEqual([]);
    expect(findDnaCorners(drive(12, { kmh: 15, lat: hump(3, 7, 0.3) }))).toEqual([]);
    const s = drive(12, { kmh: 45, lat: hump(3, 7, 0.3) });
    expect(findDnaCorners(s.map((x) => (x.t - s[0].t > 4500 && x.t - s[0].t < 5000 ? { ...x, gLat: 0 } : x)))).toEqual([]);
  });
});

describe('across drives', () => {
  /** n slowdowns and n corners in one drive */
  const both = (n: number, t0: number) => analyzeDriveDna(Array.from({ length: n }, (_, i) => [
    ...drive(10, { kmh: 100 + (i % 8) * 0.25, brake: hump(3, 7, 0.3), t0: t0 + i * 40_000 }), ...drive(9, { kmh: 45, lat: hump(3, 7, 0.25), t0: t0 + i * 40_000 + 15_000 }),
  ]).flat());
  test('corners recorded before the G fix never count, braking from the same drive does', () => {
    const d = summarizeDna([both(3, BEFORE)]);
    expect(both(3, BEFORE).corners).toBeNull(); expect(d.braking.n).toBe(3); expect(d.corners).toMatchObject({ n: 0, usable: 0 });
    expect(corneringText(d)).toMatch(/Only drives from December 25/);
  });
  test('no number before 20 of them AND 3 drives', () => {
    const two = summarizeDna([both(15, AFTER), both(15, AFTER + 1e7)]), few = summarizeDna([0, 1, 2].map((i) => both(5, AFTER + i * 1e7)));
    for (const d of [two, few]) for (const h of [d.braking, d.corners]) expect(h).toMatchObject({ level: 'learning', typical: null, sure: null });
    expect(handlingLevel(two, two.corners)).toBe('Learning · 2 of 3 drives'); expect(handlingLevel(few, few.braking)).toBe('Learning · 15 of 20 slowdowns');
    expect(two.braking.tail).toBeNull(); expect(brakingText(two)).toBe(''); expect(handlingLine(two)).toBe('Braking still learning · Corners still learning');
  });
  test('then the typical value, how sure, and what it means', () => {
    const d = summarizeDna([0, 1, 2].map((i) => both(8, AFTER + i * 1e7)));
    expect(d.braking).toMatchObject({ n: 24, drives: 3, level: 'early' }); expect(d.corners).toMatchObject({ n: 24, steady: 24, level: 'early' });
    expect(handlingLine(d)).toMatch(/^Braking usually peaks at 0\.\d\d g · Corners usually peak at 0\.2\d g$/);
    expect(brakingText(d)).toBe('You spread it evenly from start to finish.');
    expect(brakingText({ ...d, braking: { ...d.braking, tail: 0.56 } })).toMatch(/about 56% of the slowing comes in the second half/);
    expect(brakingText({ ...d, braking: { ...d.braking, tail: 0.41 } })).toMatch(/about 59% of the slowing comes in the first half/);
  });
  test('nothing driven yet: nothing said', () => { const d = summarizeDna([]); expect(handlingLine(d)).toBe(''); expect(corneringText(d)).toBe(''); });
});
