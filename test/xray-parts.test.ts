/** Tapping an X-Ray part: which readings it shows. parts.mjs runs in plain Node because Jest can't load .mjs files. */
import { expect, test } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { viewerPacket } from '../packages/telemetry-core/src/viewer';
import type { Sample } from '../packages/telemetry-core/src/types';

type Row = [label: string, value: string, unit: string];
function read(packet: object | null, metric = false): Record<string, Row[]> {
  const code = `import { TAPPABLE, partReadings } from './shared/showroom/parts.mjs';
    console.log(JSON.stringify(Object.fromEntries(TAPPABLE.map((n) => [n, partReadings(n, ${JSON.stringify(packet)}, ${metric}).rows]))));`;
  return JSON.parse(execFileSync('node', ['--input-type=module', '-e', code], { encoding: 'utf8' }));
}
// values in the range of the Dec 20 and Dec 24 drives, with the codes this car answers
const v = { rpm: 3200, speed: 90, pedal: 50, map: 150, coolant: 84, oil: 83, load: 72, torqueActual: 61, timing: 12.5, turboRpm: 118790, iatSensor: 20, catTemp1: 504, lambda1: 1 };
const sample = { t: 1000, gear: 4, boost: 50, throttle: 50, gLat: 0, gLon: 0, v } as unknown as Sample;

test('every part shows its own readings, in the units picked in the app', () => {
  const us = read(viewerPacket(sample));
  expect(us).toEqual({
    Engine: [['RPM', '3,200', ''], ['Coolant', '183', '°F'], ['Oil', '181', '°F'], ['Load', '72', '%'], ['Torque', '61', '%'], ['Timing', '12.5', '°']],
    Turbos: [['Boost', '7.3', 'psi'], ['Turbo speed', '118,790', 'rpm']],
    AirBoxes: [['Intake air', '68', '°F']],
    Exhaust: [['Catalyst', '939', '°F'], ['Fuel mixture', '14.7', 'AFR']],
    Gearbox: [['Gear, from rpm and speed', '4', '']],
  });
  const metric = read(viewerPacket(sample), true);
  expect(metric.Engine[1]).toEqual(['Coolant', '84', '°C']);
  expect(metric.Turbos[0]).toEqual(['Boost', '0.50', 'bar']);
});

test('the last measured boost build joins the turbos once a drive has one', () => {
  expect(read({ ...viewerPacket(sample), boostBuildS: 0.472 }).Turbos[2]).toEqual(['Last boost build', '0.47', 's']);
  expect(read({ ...viewerPacket(sample), boostBuildS: null }).Turbos).toHaveLength(2);
});

test('a missing reading is left out; nothing connected or a recording gap shows no rows', () => {
  const { turboRpm: _, ...rest } = v;
  expect(read(viewerPacket({ ...sample, v: rest } as Sample)).Turbos).toEqual([['Boost', '7.3', 'psi']]);
  for (const p of [viewerPacket(null), null]) expect(Object.values(read(p)).every((rows) => rows.length === 0)).toBe(true);
});

test('fuel cut off the gas is named, not shown as a mixture; no gear is a dash', () => {
  const r = read(viewerPacket({ ...sample, gear: null, v: { ...v, lambda1: 1.99997 } } as Sample));
  expect(r.Exhaust[1]).toEqual(['Fuel mixture', 'Fuel cut', '']);
  expect(r.Gearbox[0][1]).toBe('–');
  expect(read(viewerPacket({ ...sample, v: { ...v, rpm: 0, lambda1: 1.99997 } } as Sample)).Exhaust).toHaveLength(1);
});

test('a slow reading the car stopped sending disappears; the others stay', () => {
  const p = viewerPacket(sample, null, (k) => k === 'oil' || k === 'catTemp1');
  expect(p).toMatchObject({ oilTemp: null, catC: null, timingDeg: 12.5, rpm: 3200 });
  expect(sample.v.oil).toBe(83);
});

test('every tappable part exists in the X-Ray model', () => {
  const glb = readFileSync('shared/showroom/xray.glb');
  const names = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))).nodes.map((n: { name: string }) => n.name);
  for (const n of Object.keys(read(null))) expect(names).toContain(n);
});
