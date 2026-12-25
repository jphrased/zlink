/** Garage shift point edits: only a confirmed edit moves a number, the locked table stays the original, bad data falls back to it. */
import fs from 'node:fs';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { Storage } from 'expo-sqlite/kv-store';
import { activeShiftPoints, markerRpm, SHIFT_POINTS, SHIFT_POINTS_ID, shiftPointFor } from '../packages/telemetry-core/src/shiftPoints';
import { editShiftPoint, readShiftCalib, restoreLockedShiftPoints, SHIFT_CALIB_KEY, shiftCalib, shiftTableId } from '../src/telemetry/shiftCalib';
import { cueKind, parseCueKind } from '../packages/telemetry-core/src/shiftCues';
import { ShiftCoach } from '../src/telemetry/shiftCoach';
import { settings } from '../src/telemetry/settings';
import type { Sample } from '../src/telemetry/types';

const LOCKED = JSON.stringify(SHIFT_POINTS);
beforeEach(() => restoreLockedShiftPoints());

describe('shift point edits', () => {
  test('without an edit Coach uses the locked table', () => {
    expect(shiftTableId()).toBe(SHIFT_POINTS_ID);
    expect(activeShiftPoints().table).toEqual(SHIFT_POINTS);
  });
  test('an edit reaches Coach, is saved, and leaves the locked table alone', () => {
    expect(editShiftPoint('backroad', 2, 5800, 111)).toBeNull();
    expect(shiftPointFor('backroad', 3, 80)).toBe(5800);
    const s = { t: 1, rpm: 2000, speed: 60, throttle: 80, boost: 0, gear: 3, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {}, lat: null, lon: null, alt: null, heading: null } as Sample;
    expect(new ShiftCoach().feed(s, settings(), 'backroad').target).toBe(5800);
    expect(shiftPointFor('backroad', 2, 80)).toBe(5800);
    expect(markerRpm('backroad', 3, SHIFT_POINTS)).toBe(5650);
    expect(JSON.stringify(SHIFT_POINTS)).toBe(LOCKED);
    expect(readShiftCalib(Storage.getItemSync(SHIFT_CALIB_KEY))).toEqual(shiftCalib());
    expect(shiftCalib().history[0]).toMatchObject({ at: 111, row: 'backroad', i: 2, from: 5650, to: 5800 });
  });
  test('the cue record names the edited table', () => {
    editShiftPoint('circuit', 0, 6500);
    const c = { stage: 'shift' as const, from: 1, to: 2, mode: 'circuit', points: shiftTableId(), target: 6500, rpm: 6400, lead: 100 };
    expect(c.points).toMatch(/^custom-\d+$/);
    expect(parseCueKind(cueKind(c))).toEqual(c);
  });
  test('limits: 2,500 to 6,700, steps of 50, light gas never above full gas', () => {
    for (const bad of [6750, 6800, 2450, 5675, NaN]) expect(editShiftPoint('drag', 1, bad)).toEqual(expect.any(String));
    expect(editShiftPoint('dailyLight', 0, 4650)).toMatch(/Light gas/);
    expect(editShiftPoint('dailyFull', 0, 3050)).toMatch(/Full gas/);
    expect(shiftTableId()).toBe(SHIFT_POINTS_ID);
  });
  test('setting the locked number again, or restoring, gives the locked table back', () => {
    editShiftPoint('drag', 0, 6400); editShiftPoint('drag', 0, 6500);
    expect(shiftTableId()).toBe(SHIFT_POINTS_ID);
    editShiftPoint('drag', 0, 6400); editShiftPoint('dailyLight', 1, 2700);
    restoreLockedShiftPoints();
    expect(shiftTableId()).toBe(SHIFT_POINTS_ID);
    expect(activeShiftPoints().table).toEqual(SHIFT_POINTS);
    expect(shiftCalib().history[0].row).toBeNull();
  });
  test('a number that could not be saved never reaches Coach', () => {
    const set = Storage.setItemSync;
    (Storage as { setItemSync: unknown }).setItemSync = () => { throw new Error('disk full'); };
    try { expect(() => editShiftPoint('drag', 2, 6500)).toThrow(); } finally { (Storage as { setItemSync: unknown }).setItemSync = set; }
    expect(shiftPointFor('drag', 3, 100)).toBe(6700);
  });
  test('damaged or out-of-range saved edits are ignored as a whole', () => {
    for (const raw of [null, '{', '[]', '{"n":1}', '{"n":2,"edits":{"drag:1":7200},"history":[]}', '{"n":2,"edits":{"drag:1":6600,"toString:0":3000},"history":[]}', '{"n":2,"edits":{"drag:1":"6600"}}'])
      expect(readShiftCalib(raw).edits).toEqual({});
  });
  test('only the Garage editor writes edits, and a restored backup leaves them alone', () => {
    const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []));
    const users = (re: RegExp) => [...files('src'), ...files('packages/telemetry-core/src')].filter((f) => re.test(fs.readFileSync(f, 'utf8'))).sort();
    expect(users(/\beditShiftPoint\(/)).toEqual(['src/screens/ShiftTableEditor.tsx', 'src/telemetry/shiftCalib.ts']);
    expect(users(/\bsetActiveShiftPoints\b/)).toEqual(['packages/telemetry-core/src/shiftPoints.ts', 'src/telemetry/shiftCalib.ts']);
    expect(fs.readFileSync('src/db/backup.ts', 'utf8')).toMatch(/if \(k !== SHIFT_CALIB_KEY\) Storage\.setItemSync/);
  });
});
