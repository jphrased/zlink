/** Dec 26 drives: the gear jumped and Coach pointed at 1st while the clutch was in, and reading the clutch switch slowed rpm. */
import { describe, expect, test } from '@jest/globals';
import stop from './fixtures/clutch-dec26.json';
import { GearSpeed, GearTracker, rpmAt } from '../packages/telemetry-core/src/gearRatio';
import { DownshiftAdvisor, downshiftNow } from '../packages/telemetry-core/src/downshift';
import { Elm327 } from '../src/obd/elm327';
import { clutchDue } from '../src/obd/priority';
import type { Transport } from '../src/obd/transport';

const CIRC = 2.07;
function replay(useClutch: boolean) {
  const gt = new GearTracker(), gs = new GearSpeed(), adv = new DownshiftAdvisor();
  const gears: number[] = [], downs: number[] = [];
  for (const [t, at, kmh, rpm, gas, sw, gLon] of stop.rows as number[][]) {
    const clutchIn = useClutch && sw === 1;
    const gear = gt.feed(rpm, kmh, CIRC, t, gs.feed(kmh, at, t, true), clutchIn).gear;
    if (gear != null && gear !== gears[gears.length - 1]) gears.push(gear);
    const d = adv.feed({ t, rpm, gear, kph: kmh, pedal: gas, gLon, mode: 'backroad', tireCircM: CIRC, clutchIn });
    if (d && d.gear !== downs[downs.length - 1]) downs.push(d.gear);
  }
  return { gears, downs };
}

describe('gear with the clutch in', () => {
  test('the stop at 27:12: the gear used to jump around, now it goes blank until the pedal is up', () => {
    expect(replay(false).gears).toHaveLength(5);
    const now = replay(true);
    expect(now.gears).toEqual([5, 3]);
    expect(now.downs).toEqual([2]); // only the right one: pulling away in 3rd at 15 mph and 1,175 rpm, pedal up
  });
  test('blank within 150 ms of the pedal, and the new gear on the first reading after it comes up', () => {
    const g = new GearTracker(), at = (t: number, gear: number, clutch: boolean) => g.feed(rpmAt(gear, 60, CIRC), 60, CIRC, t, 60, clutch).gear;
    at(0, 3, false); expect(at(100, 3, false)).toBe(3);
    expect(at(200, 3, true)).toBe(3); // held for a moment
    expect(at(400, 4, true)).toBeNull();
    expect(at(500, 4, true)).toBeNull();
    expect(at(600, 4, false)).toBe(4);
  });
  test('a foot resting on the pedal, or a stuck switch, does not lose the gear for good', () => {
    const g = new GearTracker(), at = (t: number) => g.feed(rpmAt(4, 80, CIRC), 80, CIRC, t, 80, true).gear;
    for (let t = 0; t < 3900; t += 100) at(t);
    expect(at(3900)).toBeNull();
    expect(at(4000)).toBe(4);
  });
});

describe('downshift advice', () => {
  const lug = { rpm: 1100, kph: 25, pedal: 60, gLon: 0, mode: 'daily' as const, tireCircM: CIRC };
  test('never 1st while rolling, 2nd still is', () => {
    expect(downshiftNow({ ...lug, gear: 2 }, false)).toBeNull();
    for (const gear of [3, 4, 5]) expect(downshiftNow({ ...lug, gear }, false)?.gear).toBe(2);
  });
  test('nothing new with the clutch already down', () => expect(downshiftNow({ ...lug, gear: 4, clutchIn: true }, false)).toBeNull());
});

describe('reading the clutch switch', () => {
  const adapter = (answer: (cmd: string) => string) => {
    const sent: string[] = []; let cb: (s: string) => void = () => undefined;
    const t = { name: 'fake', onData: (f: (s: string) => void) => { cb = f; }, write: async (s: string) => { const c = s.trim(); sent.push(c); setTimeout(() => cb(answer(c) + '\r\r>'), 0); }, close: async () => undefined } as unknown as Transport;
    const elm = new Elm327(t); elm.isCan = true;
    return { elm, sent };
  };
  test('asks for one reply, so the adapter does not wait out its timeout', async () => {
    const { elm, sent } = adapter(() => '6212B610');
    expect(await elm.query22Fast(0x12b6)).toEqual([0x10]);
    expect(sent).toEqual(['2212B61']);
  });
  test('an adapter that refuses the digit gets the plain request for good', async () => {
    const { elm, sent } = adapter((c) => (c.length === 7 ? '?' : '6212B600'));
    for (let i = 0; i < 4; i++) expect(await elm.query22Fast(0x12b6)).toEqual([0]);
    expect(sent.filter((c) => c === '2212B61')).toHaveLength(3);
    expect(sent[sent.length - 1]).toBe('2212B6');
  });
  test('an answer of several frames is read in full with the plain request', async () => {
    const { elm } = adapter((c) => (c.length === 7 ? '00A\r0:6212B6010203' : '00A\r0:6212B6010203\r1:04050607000000'));
    expect(await elm.query22Fast(0x12b6)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  test('every round, except on the gas with the pedal up: then 5 a second', () => {
    expect(clutchDue(50, 0, false)).toBe(true);
    expect(clutchDue(50, 60, true)).toBe(true);
    expect(clutchDue(50, 60, null)).toBe(true);
    expect(clutchDue(50, 60, false)).toBe(false);
    expect(clutchDue(200, 60, false)).toBe(true);
  });
});
