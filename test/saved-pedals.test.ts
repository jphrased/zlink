/** Dec 29: a saved clutch vanished from Coach after an update until the car answered, and a found brake switch couldn't be saved. */
import { expect, test } from '@jest/globals';
import { readFileSync } from 'fs';
import { CHANNEL_CATALOG } from '../packages/telemetry-core/src/bundle';
import { brakeDue } from '../src/obd/priority';

const src = (f: string) => readFileSync(`${__dirname}/../src/${f}`, 'utf8');

test('Coach keeps a saved clutch on screen without a reading', () => {
  const strip = src('screens/PedalStrip.tsx');
  expect(strip).toContain("clutchShown={saved ||");
});
test('each guided scan saves to its own slot, so a brake can never replace the clutch', () => {
  const scan = src('screens/PedalScan.tsx');
  expect(scan).toMatch(/brake: \{ key: 'brakeSw'.*clutch: \{ key: 'clutchSw'.*park: \{ key: 'parkBrake'/);
  expect(scan).toContain('onBind({ key: slot.key');
  expect(src('screens/AllData.tsx').match(/onRemove\(SLOT\[pedal\]\.key\)/g)).toHaveLength(1);
  expect(scan).toContain("scan: [['7E0', '1100', '12FF'], '740', '745']");
});
test('the brake is data only (Jay, Dec 29): recorded and named, not on the Coach strip', () => {
  expect(CHANNEL_CATALOG.brakeSw.label).toBe('Brake pedal switch (1 = pressed)');
  expect(src('screens/PedalStrip.tsx')).not.toMatch(/brake/i);
});
test('the brake never takes time from rpm on the gas', () => {
  expect([brakeDue(150, 0), brakeDue(149, 0), brakeDue(900, 60), brakeDue(1000, 60), brakeDue(900, 0, false)]).toEqual([true, false, false, true, false]);
});
