/** Coach's late cues on 2026-12-25: the gear went blank on the gas because the car's speed trails its rpm. */
import { describe, expect, test } from '@jest/globals';
import pull from './fixtures/pull-dec25.json';
import { GearSpeed, GearTracker, rpmAt } from '../packages/telemetry-core/src/gearRatio';
import { POST_MIN_MS, ShiftLight } from '../packages/telemetry-core/src/shiftLight';
import { CueLead, cueKind, cueReport, ShiftTargetHold } from '../packages/telemetry-core/src/shiftCues';
import { SHIFT_POINTS, SHIFT_POINTS_ID } from '../packages/telemetry-core/src/shiftPoints';

const CIRC = 2.079; // what the phone had learned on that drive
type Cue = { t: number; stage: string; gear: number | null; rpm: number };
/** The real pull through the gear, target, lead and shift light. The engine was cold, so AUTO used Daily's light-gas points. */
function replay(carry: boolean) {
  const gt = new GearTracker(), gs = new GearSpeed(), hold = new ShiftTargetHold(), lead = new CueLead(), sl = new ShiftLight();
  const cues: Cue[] = []; let blank = 0, gas = 0, prev = 0, aim: number | null = null, armed = false;
  for (const [t, at, kmh, rpm, thr] of pull.rows) {
    const gear = gt.feed(rpm, kmh, CIRC, t, carry ? gs.feed(kmh, at, t, true) : kmh).gear;
    if (thr > 90) { gas += t - prev; if (gear == null) blank += t - prev; }
    prev = t;
    if (gear != null) aim = SHIFT_POINTS.dailyLight[gear - 1] ?? null;
    const target = hold.feed({ t, target: aim, gear, mode: 'cold', armed });
    const o = sl.feed({ t, rpm, gear, throttle: thr, kph: kmh, target, ageMs: 3, leadRpm: lead.feed({ t, rpm, gear, ageMs: 3, handMs: 250 }).rpm });
    armed = ['ready', 'shift', 'overRev'].includes(o.stage);
    if (o.event) cues.push({ t, stage: o.event, gear, rpm });
  }
  return { cues, blankShare: blank / gas };
}

describe('the pull of 2026-12-25', () => {
  test('without carrying the speed forward: gear blank, and the 2nd gear cue after the shift was made', () => {
    const r = replay(false), first = r.cues.find((c) => c.stage === 'shift')!;
    expect(r.blankShare).toBeGreaterThan(0.25);
    expect(first).toMatchObject({ gear: 2, rpm: 3600 }); // as the watch logged it, 3:07
    expect(first.t).toBeGreaterThan(5235); // gas already lifted for the shift
  });
  test('with it: the cue comes before the shift point, while still pulling', () => {
    const r = replay(true), shifts = r.cues.filter((c) => c.stage === 'shift');
    expect(r.blankShare).toBeLessThan(0.05);
    expect(shifts.map((c) => c.gear)).toEqual([2, 3, 4]);
    expect(shifts[0].rpm).toBeLessThan(SHIFT_POINTS.dailyLight[1]);
    expect(shifts[0].t).toBeLessThan(4200);
  });
});

describe('GearSpeed', () => {
  test('steady speed: only the rounding goes back in', () => {
    const g = new GearSpeed(); let v = 0;
    for (let t = 0; t <= 2000; t += 200) v = g.feed(80, t, t, false);
    expect(v).toBeCloseTo(80);
    expect(new GearSpeed().feed(80, 0, 0, true)).toBeCloseTo(80.15, 1);
  });
  test('stopped stays stopped, a gap starts over, and no car gains more than 25 km/h per second', () => {
    const g = new GearSpeed();
    expect(g.feed(0, 0, 0, true)).toBe(0);
    g.feed(50, 200, 200, false); // 250 km/h per second: a bad reading
    expect(g.feed(50, 200, 300, false)).toBeCloseTo(50 + 25 * 0.275);
    expect(g.feed(90, 5000, 5000, false)).toBe(90);
  });
  test('every gear holds through a hard pull with a late, rounded speed', () => {
    for (const [gear, from, rate] of [[1, 15, 18], [2, 30, 14], [3, 60, 10], [4, 90, 7]]) {
      const gt = new GearTracker(), gs = new GearSpeed(); let at = 0, read = 0, blank = 0;
      for (let t = 0; t <= 2000; t += 40) {
        const kmh = (x: number) => from + (rate * x) / 1000;
        if (t % 200 === 0) { at = t; read = Math.floor(kmh(t - 175) / 2) * 2; }
        if (gt.feed(rpmAt(gear, kmh(t), 2.0907), read, 2.07, t, gs.feed(read, at, t, true)).gear !== gear && t > 700) blank++;
      }
      expect([gear, blank]).toEqual([gear, 0]);
    }
  });
});

describe('a cue due right after a shift', () => {
  const run = (leadRpm?: number, throttle = 100) => {
    const sl = new ShiftLight(); let at: number | null = null;
    for (let t = 0; t < 1000; t += 50) sl.feed({ t, rpm: 5000 + t, gear: 2, throttle: 100, kph: 80, target: 5800, leadRpm });
    for (let t = 1000; t < 2600 && at == null; t += 50) if (sl.feed({ t, rpm: 5700, gear: 3, throttle, kph: 85, target: 5650, leadRpm }).event === 'shift') at = t - 1000;
    return at;
  };
  test('comes once the tint has shown briefly, not a second later', () => { expect(run(0)).toBe(POST_MIN_MS); });
  test('off the gas it stays quiet; without a lead (the watch on its own) the full second stays', () => { expect(run(0, 0)).toBeNull(); expect(run()).toBe(1000); });
});

test('the report lists every cue', () => {
  const e = { t: 184_780, kind: cueKind({ stage: 'shift', from: 2, to: 3, mode: 'cold', points: SHIFT_POINTS_ID, target: 2800, rpm: 2600, lead: 239 }) };
  expect(cueReport([e, { t: 1, kind: 'obdDrop' }], 0)).toContain('`03:04.8`');
  expect(cueReport([e], 0)).toContain('2→3 at 2,600 rpm');
  expect(cueReport([{ t: 1, kind: 'obdDrop' }], 0)).toBe('');
});
