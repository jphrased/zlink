/** Dec 29: a saved clutch vanished from Coach after an update until the car answered, and a found brake switch couldn't be saved. */
import { expect, test } from '@jest/globals';
import { readFileSync } from 'fs';
import { brakeOf, buildPedalTrack } from '../packages/telemetry-core/src/pedals';
import { brakeDue } from '../src/obd/priority';
import type { Sample } from '../src/telemetry/types';

const src = (f: string) => readFileSync(`${__dirname}/../src/${f}`, 'utf8');

test('Coach keeps a saved pedal on screen without a reading', () => {
  const strip = src('screens/PedalStrip.tsx');
  expect(strip).toContain("clutchShown={saved('clutchSw') ||");
  expect(strip).toContain("brakeShown={saved('brakeSw') ||");
});
test('each guided scan saves to its own slot, so a brake can never replace the clutch', () => {
  const scan = src('screens/PedalScan.tsx');
  expect(scan).toMatch(/brake: \{ key: 'brakeSw'.*clutch: \{ key: 'clutchSw'.*park: \{ key: 'parkBrake'/);
  expect(scan).toContain('onBind({ key: slot.key');
  expect(src('screens/AllData.tsx').match(/onRemove\(SLOT\[pedal\]\.key\)/g)).toHaveLength(1);
  expect(scan).toContain("scan: [['7E0', '1100', '12FF'], '740', '745']");
});
test('the brake shows in Coach and replay as read, never guessed', () => {
  expect([brakeOf({}), brakeOf({ brakeSw: 1 }), brakeOf({ brakeSw: 0 })]).toEqual([null, true, false]);
  const s = (t: number, v: Record<string, number>) => ({ t, rpm: 2000, throttle: 0, speed: 50, gear: 3, gLon: -0.4, v }) as unknown as Sample;
  expect(buildPedalTrack([s(0, {}), s(100, { brakeSw: 1 }), s(200, { brakeSw: 0 })], [], 2.07).map((f) => f.brake)).toEqual([null, true, false]);
});
test('the brake never takes time from rpm on the gas', () => {
  expect([brakeDue(150, 0), brakeDue(149, 0), brakeDue(900, 60), brakeDue(1000, 60), brakeDue(900, 0, false)]).toEqual([true, false, false, true, false]);
});
