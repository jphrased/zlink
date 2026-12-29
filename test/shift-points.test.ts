/**
 * LOCKED SHIFT POINTS, approved by Jay 2026-12-24. Jay's rule: Coach's shift points never change without Jay's explicit permission.
 * If this file fails, put the numbers back. Don't edit the numbers here to make it pass unless Jay has approved the new
 * ones in their own words; then change the table, this file and the date together.
 */
import fs from 'node:fs';
import { describe, expect, test } from '@jest/globals';
import { markerRpm, SHIFT_POINTS, shiftPointFor, type ShiftMode } from '../packages/telemetry-core/src/shiftPoints';
import { ShiftCoach } from '../src/telemetry/shiftCoach';
import { migrateSaved, settings } from '../src/telemetry/settings';
import { WatchShiftCues, type Frame } from '../src/wear/watchCoach';
import type { Sample } from '../src/telemetry/types';

const MODES: ShiftMode[] = ['daily', 'spirited', 'backroad', 'circuit', 'drag'];

describe('locked shift points: never changed without Jay', () => {
  test('every number, by mode and gear', () => {
    expect(SHIFT_POINTS).toEqual({
      //            1→2   2→3   3→4   4→5   5→6
      dailyLight: [3100, 2800, 2850, 2900, 2950],
      dailyFull: [4600, 4500, 4400, 4300, 4300],
      spiritedLight: [3900, 3700, 3600, 3500, 3500],
      spiritedFull: [5200, 5150, 5050, 4950, 4900],
      backroad: [5850, 5800, 5650, 5600, 5500],
      circuit: [6600, 6550, 6500, 6450, 6400],
      drag: [6500, 6700, 6700, 6700, 6700],
    });
  });
  test('Daily and Spirited rise with the pedal between their two rows, the other modes ignore it', () => {
    expect([0, 25, 50, 75, 100].map((thr) => shiftPointFor('daily', 2, thr))).toEqual([2800, 2800, 3650, 4500, 4500]);
    expect([0, 25, 50, 75, 100].map((thr) => shiftPointFor('spirited', 2, thr))).toEqual([3700, 3700, 4425, 5150, 5150]);
    for (const thr of [0, 40, 60, 100]) for (const g of [1, 2, 3, 4, 5]) {
      expect(shiftPointFor('spirited', g, thr)!).toBeGreaterThan(shiftPointFor('daily', g, thr)!);
      expect(shiftPointFor('spirited', g, thr)!).toBeLessThan(shiftPointFor('backroad', g, thr)!);
    }
    for (const m of ['backroad', 'circuit', 'drag'] as const) expect(shiftPointFor(m, 3, 0)).toBe(shiftPointFor(m, 3, 100));
  });
  test('no point in 6th, in neutral or without a gear; gauges still get a marker', () => {
    for (const m of MODES) { expect(shiftPointFor(m, 6, 90)).toBeNull(); expect(shiftPointFor(m, null, 90)).toBeNull(); expect(markerRpm(m, null)).toBe(shiftPointFor(m, 1, 0)); }
  });
  test('no setting can move them, and an old saved 6,600 is ignored', () => {
    expect(Object.keys(settings()).filter((k) => /shift(Target|Rpm)|dashShift/i.test(k))).toEqual([]);
    migrateSaved({ dashShiftRpm: 6600, shiftTarget: 'dash' } as never);
    expect(shiftPointFor('daily', 2, 20)).toBe(2800);
  });
});

describe('every output uses the same number', () => {
  const s = (gear: number, throttle: number): Sample => ({ t: 1, rpm: 2000, speed: 60, throttle, boost: 0, gear, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, lat: null, lon: null, alt: null, heading: null });
  test('phone coach', () => {
    for (const m of MODES) for (const g of [1, 2, 3, 4, 5]) expect(new ShiftCoach().feed(s(g, 30), settings(), m).target).toBe(shiftPointFor(m, g, 30));
  });
  test('the warm-up lock keeps Daily on the light-gas row at full gas', () => {
    for (const g of [1, 2, 3, 4, 5]) expect(new ShiftCoach().feed(s(g, 100), settings(), 'daily', true).target).toBe(SHIFT_POINTS.dailyLight[g - 1]);
  });
  test('your own habits are recorded but never move the point', () => {
    const c = new ShiftCoach();
    for (let k = 0; k < 6; k++) { for (let i = 0; i < 5; i++) c.habits.learn(2, 4200, 20, 0); c.habits.endTrip(); }
    expect(c.feed(s(2, 20), settings(), 'daily').target).toBe(2800);
  });
  test('the watch mode changes the feel, never the rpm (Dec 24: 6,600 in every mode)', () => {
    const w = new WatchShiftCues();
    const f: Frame = { t: 0, rpm: 2000, kph: 60, throttle: 20, boostKpa: 0, gear: 3, oilC: 90, coolC: 90, knockDeg: 0, slipPct: 0 };
    w.shiftRpm = (x) => shiftPointFor('daily', x.gear, x.throttle);
    for (const m of ['street', 'spirited', 'track'] as const) expect(w.resolve(f, m)).toMatchObject({ eff: m, target: 2850 });
    expect(w.resolve(f, 'stealth').target).toBeNull();
  });
  test('the watch on its own uses the same table', () => {
    const kt = fs.readFileSync('wear/app/src/main/java/com/jay/zlink/wear/ShiftPoints.kt', 'utf8');
    const row = (k: string) => (new RegExp(`val ${k} = intArrayOf\\(([^)]+)\\)`).exec(kt)?.[1] ?? '').split(',').map(Number);
    expect({ light: row('DAILY_LIGHT'), full: row('DAILY_FULL'), backroad: row('BACKROAD'), circuit: row('CIRCUIT') })
      .toEqual({ light: SHIFT_POINTS.dailyLight, full: SHIFT_POINTS.dailyFull, backroad: SHIFT_POINTS.backroad, circuit: SHIFT_POINTS.circuit });
    expect(kt).toMatch(/LIGHT_GAS = 25\.0/); expect(kt).toMatch(/FULL_GAS = 75\.0/); expect(kt).toMatch(/\(170 - 32\) \/ 1\.8/);
  });
  test('the engine wires the driving mode, not the watch mode, to the target', () => {
    const src = fs.readFileSync('src/telemetry/engine.ts', 'utf8');
    expect(src).toContain('shiftPointFor(drive, s.gear, this.lightGas(set) ? 0 : s.throttle)');
    expect(src).not.toMatch(/dashShiftRpm|raceShiftTarget/);
  });
});
