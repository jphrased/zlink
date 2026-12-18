import { describe, expect, test } from '@jest/globals';
/**
 * Coach downshift advice (telemetry-core downshift.ts) and the full-screen Coach fill rules (src/ui/chargeBar.ts).
 * RZ34 6MT (FS6R31A, 3.538 final, 2.12 m tyre): 6th at 50 km/h ≈ 1,100 rpm, 3rd ≈ 2,260 rpm.
 */
import { DOWN, DownshiftAdvisor, downshiftNow, safeLowerGears } from '../packages/telemetry-core/src/downshift';
import { withDownshift } from '../packages/telemetry-core/src/coach';
import { coachLevel, displayLevel, FILL, stateLabel } from '../src/ui/chargeBar';
import { REDLINE, rpmAt } from '../packages/telemetry-core/src/gearRatio';

const C = 2.12;
const base = { tireCircM: C, gLon: 0, pedal: 0 };

describe('downshift advice', () => {
  test('lugging in 6th with the pedal down → the highest gear that lands in the pull band (daily: 3rd)', () => {
    const d = downshiftNow({ ...base, rpm: rpmAt(6, 50, C), gear: 6, kph: 50, pedal: 80, mode: 'daily' }, false);
    expect(d?.gear).toBe(3);
    expect(d?.reason).toBe('lugging');
    expect(d!.blipRpm).toBeGreaterThanOrEqual(2200);
  });
  test('cruising light-footed low in the rev range is fine (no nag)', () => {
    expect(downshiftNow({ ...base, rpm: rpmAt(6, 50, C), gear: 6, kph: 50, pedal: 15, mode: 'daily' }, false)).toBeNull();
  });
  test('braking on a back road → one gear down, with the blip rpm', () => {
    const d = downshiftNow({ ...base, rpm: rpmAt(4, 60, C), gear: 4, kph: 60, pedal: 0, gLon: -0.5, mode: 'backroad' }, true);
    expect(d).toEqual({ gear: 3, blipRpm: Math.round(rpmAt(3, 60, C)), reason: 'braking' });
  });
  test('no braking cues in Daily (red lights), none under 15 km/h, none in 1st', () => {
    expect(downshiftNow({ ...base, rpm: 1000, gear: 4, kph: 30, gLon: -0.5, mode: 'daily' }, true)).toBeNull();
    expect(downshiftNow({ ...base, rpm: 900, gear: 2, kph: DOWN.minKph - 1, pedal: 80, mode: 'backroad' }, false)).toBeNull();
    expect(downshiftNow({ ...base, rpm: 900, gear: 1, kph: 20, pedal: 80, mode: 'backroad' }, false)).toBeNull();
  });
  test('never a money shift: no lower gear that would land past the ceiling or redline − 500', () => {
    // 100 km/h: 2nd would be ~6,460 rpm → not allowed on a back road (ceiling 6,000)
    const safe = safeLowerGears(4, 100, C, 6000);
    expect(safe.map((s) => s.gear)).toEqual([3]);
    for (const s of safeLowerGears(6, 140, C, 9000)) expect(s.rpm).toBeLessThanOrEqual(REDLINE - DOWN.redlineMargin);
    // circuit at 100 km/h in 4th at 2,500 rpm with the pedal down: 3rd (4,520), not 2nd (6,460 > 6,300)
    expect(downshiftNow({ ...base, rpm: 2500, gear: 4, kph: 100, pedal: 90, mode: 'circuit' }, false)?.gear).toBe(3);
  });
  test('advisor: needs 0.4 s of real deceleration, holds 600 ms, clears when you shift', () => {
    const a = new DownshiftAdvisor();
    const f = (t: number, gear: number, gLon: number, kph = 60) => a.feed({ t, rpm: rpmAt(gear, kph, C), gear, kph, pedal: 0, gLon, mode: 'backroad', tireCircM: C });
    expect(f(0, 4, -0.5)).toBeNull();
    expect(f(200, 4, -0.5)).toBeNull();
    expect(f(450, 4, -0.5)?.gear).toBe(3);
    expect(f(600, 4, 0)?.gear).toBe(3); // still held
    expect(f(800, 3, 0, 55)).toBeNull(); // shifted to 3rd: gone
  });
});

describe('Coach view + charge bar', () => {
  test('downshift only replaces a calm screen', () => {
    const cruise = { state: 'cruise' as const, gear: '4', action: 'SHIFT AT 3,200', detail: '' };
    expect(withDownshift(cruise, { gear: 3, blipRpm: 3878, reason: 'braking' })).toEqual({ state: 'down', gear: '4', action: '↓ 3RD', detail: 'BLIP TO 3,878 RPM' });
    const shift = { state: 'shift' as const, gear: '4', action: '↑ 5TH', detail: 'SHIFT NOW' };
    expect(withDownshift(shift, { gear: 3, blipRpm: 3878, reason: 'braking' })).toBe(shift);
  });
  test('fill: height from rpm to go matches the reference anchors (6,400 rpm example)', () => {
    expect(coachLevel('cruise', 3000, 6400)).toBeCloseTo(0.2, 2); // 3,400 to go ≈ 20 %
    expect(coachLevel('cruise', 5650, 6400)).toBeCloseTo(0.667, 2); // 750 to go ≈ two-thirds
    expect(coachLevel('ready', 6100, 6400)).toBeCloseTo(0.93, 2); // 300 to go, near the top
    expect(coachLevel('cruise', 800, 6400)).toBe(0);
    expect(coachLevel('cruise', 6400, 6400)).toBe(FILL.ready); // 100 % only on the shift event
    expect(coachLevel('cruise', 7000, 6400)).toBe(FILL.ready); // clamped
    for (const s of ['shift', 'overRev', 'down'] as const) expect(coachLevel(s, 2000, 6400)).toBe(1);
    expect(coachLevel('cruise', 3000, null)).toBe(0);
    expect(coachLevel('lost', 5000, 6400)).toBe(0);
    expect(coachLevel('idle', 5000, 6400)).toBe(0);
  });
  test('fill: continuous and rising with rpm (no steps between anchors)', () => {
    let prev = -1;
    for (let rpm = 900; rpm <= 6400; rpm += 10) {
      const l = displayLevel(6400 - rpm);
      expect(l).toBeGreaterThanOrEqual(prev);
      if (prev >= 0) expect(l - prev).toBeLessThan(0.01);
      prev = l;
    }
  });
  test('fill: preview-board headings', () => {
    expect(stateLabel('cruise')).toBe('CHARGE ▲');
    expect(stateLabel('ready')).toBe('GET READY');
    expect(stateLabel('shift')).toBe('SHIFT ▲');
    expect(stateLabel('down')).toBe('▼ DOWNSHIFT');
    expect(stateLabel('idle')).toBe('');
  });
});
