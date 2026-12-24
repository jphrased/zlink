import { describe, expect, test } from '@jest/globals';
import { computeTrends } from '@core/trends';
import { askSystem } from '@core/askZ';
import { analyzeDriveDna, dnaLevel, matchGear, summarizeDna, toBaselineRate } from '@core/domain/driver/shifts';
import { revMatchRule, scrubDebrief, scrubRevMatch, withoutShiftGrades } from '@core/domain/driver/revMatch';
import { headline, revMatchText, subline } from '@core/domain/driver/text';
import { loops, shiftDrive } from './fixtures/shiftDrive';

const ups = (s: ReturnType<typeof shiftDrive>) => analyzeDriveDna(s).shifts.filter((x) => x.to > x.from);

describe('reading a drive', () => {
  test('gear comes from rpm and speed, never from the recorded gear', () => {
    expect(matchGear(60, 2790)).toBe(3); expect(matchGear(8, 1500)).toBeNull(); expect(matchGear(60, 900)).toBeNull(); expect(matchGear(60, 3300)).toBeNull();
    const s = shiftDrive(loops(2, 'car')).map((x) => ({ ...x, gear: 6 }));
    expect(ups(s).map((x) => `${x.from}${x.to}`)).toEqual(['23', '34', '23', '34']);
  });
  test('the gap is the time between the two locked gears', () => {
    for (const x of ups(shiftDrive(loops(3, 'car')))) expect(Math.abs(x.ms - (x.from === 2 ? 840 : 560))).toBeLessThanOrEqual(140);
  });
  test('a hole in the recording or a slow change is not a clean shift', () => {
    const s = shiftDrive([{ gear: 2, sec: 2, kmh: [40, 60] }, { shift: 'none', ms: 840 }, { gear: 3, sec: 2, kmh: [60, 80] }]);
    expect(ups(s)).toHaveLength(1);
    const cut = s.findIndex((x, i) => i > 0 && matchGear(x.speed, x.rpm) == null);
    expect(ups(s.map((x, i) => (i >= cut ? { ...x, t: x.t + 1100 } : x)))).toHaveLength(0);
    expect(ups(shiftDrive([{ gear: 2, sec: 2, kmh: [40, 60] }, { shift: 'none', ms: 3500 }, { gear: 3, sec: 2, kmh: [60, 80] }]))).toHaveLength(0);
  });
  test('Coach recordings (faster) are thinned to the baseline rate and time shifts the same', () => {
    // the same drive, seen 28 times a second and 7 times a second
    const fast = shiftDrive(Array.from({ length: 24 }, (_, i) => loops(1, 'car', [770 + i * 7, 560])).flat(), { dt: 35 }), slow = fast.filter((_, i) => i % 4 === 0);
    const spacing = toBaselineRate(fast), mean = (spacing[spacing.length - 1].t - spacing[0].t) / (spacing.length - 1);
    expect(mean).toBeGreaterThan(135); expect(mean).toBeLessThan(150);
    const a = summarizeDna([slow].map(analyzeDriveDna)).gears[1], b = summarizeDna([fast].map(analyzeDriveDna)).gears[1];
    expect(b.n).toBe(a.n);
    expect(Math.abs(b.typical! - a.typical!)).toBeLessThan(40);
  });
  test('ordinary drives (88 ms and slower) keep every frame', () => { const s = shiftDrive(loops(1, 'car'), { dt: 88 }); expect(toBaselineRate(s)).toHaveLength(s.length); });
});

describe('who matched the revs', () => {
  test('throttle opens with the foot off the gas = the car; pedal pressed = the driver', () => {
    expect(analyzeDriveDna(shiftDrive(loops(1, 'car'))).revMatchBy).toBe('car');
    expect(analyzeDriveDna(shiftDrive(loops(1, 'foot'))).revMatchBy).toBe('driver');
    expect(analyzeDriveDna(shiftDrive(loops(1, 'none'))).revMatchBy).toBe('unknown');
    expect(analyzeDriveDna(shiftDrive([...loops(3, 'foot'), ...loops(1, 'car')])).revMatchBy).toBe('car');
  });
  test('no pedal or throttle-plate reading: unknown', () => { expect(analyzeDriveDna(shiftDrive(loops(1, 'car')).map((x) => ({ ...x, v: {} }))).revMatchBy).toBe('unknown'); });
});

describe('across drives', () => {
  test('learning under 20, early to 39, solid from 40', () => { expect([0, 19, 20, 39, 40].map(dnaLevel)).toEqual(['learning', 'learning', 'early', 'early', 'solid']); });
  test('no number while learning; typical, middle half and uncertainty after', () => {
    const d = summarizeDna([analyzeDriveDna(shiftDrive(loops(19, 'car')))]);
    expect(d.gears[1]).toMatchObject({ n: 19, level: 'learning', typical: null, sure: null });
    const e = summarizeDna([analyzeDriveDna(shiftDrive(loops(20, 'car'))), analyzeDriveDna(shiftDrive(loops(20, 'car', [980, 560])))]);
    expect(e.gears[1]).toMatchObject({ n: 40, drives: 2, level: 'solid' });
    expect(e.gears[1].low!).toBeLessThanOrEqual(e.gears[1].typical!); expect(e.gears[1].high!).toBeGreaterThanOrEqual(e.gears[1].typical!);
    expect(headline(e)).toBe('Your 3→4 is your quickest shift');
    expect(subline(e)).toBe('80 clean upshifts from 2 drives. 1→2, 4→5 and 5→6 are still learning.');
    expect(revMatchText(e).title).toMatch(/Your Z looks like/);
  });
  test('nothing yet', () => { const d = summarizeDna([]); expect(headline(d)).toBe('Starts with your next drive'); expect(revMatchText(d).title).toBe('No clean downshifts yet'); });
});

describe('AI texts', () => {
  test('critique goes, the rest and safety notes stay', () => {
    expect(scrubRevMatch('40% of your 12 shifts were smooth, with 5 rough; the 3→2 was 12% off the rev-match target. You took 4 corners. Next time, blip a little earlier on downshifts so the revs are up before the clutch bites.')).toBe('You took 4 corners.');
    expect(scrubRevMatch('Knock Guard caught 2 timing pulls, and your 3→2 rev-match was late.')).toBe('Knock Guard caught 2 timing pulls.');
    expect(scrubRevMatch('Smooth, steady drive. Boost came back 120 ms sooner after upshifts.')).toBe('Smooth, steady drive. Boost came back 120 ms sooner after upshifts.');
    expect(scrubDebrief({ headline: 'Rough shifts today.', bullets: ['Rev-match was late.', 'Oil reached 98 °C.'] })).toEqual({ headline: '', bullets: ['Oil reached 98 °C.'] });
  });
  test('shift grades leave the summary, clutch slip stays', () => {
    const t = { shifts: [{ from: 3, to: 2, quality: 'rough', mismatchPct: 12, slip: true }], moments: [{ category: 'shift', label: '3→2 rough (clutch slip), 12.4% off rev-match' }, { category: 'shift', label: '2→3 ok, 6% off rev-match' }, { category: 'knock', label: 'x' }] };
    expect(withoutShiftGrades(t)).toEqual({ shifts: [{ from: 3, to: 2, slip: true }], moments: [{ category: 'shift', label: '3→2 (clutch slip)' }, { category: 'knock', label: 'x' }] });
  });
  test('the prompt says who matched the revs; the trend only counts drives the driver matched', () => {
    expect(revMatchRule('driver')).toBe(''); expect(askSystem('mph', 'phone', 'car')).toMatch(/the car matched the revs itself/); expect(askSystem('mph', 'phone', 'driver')).not.toMatch(/Do not grade/);
    const shifts = [{ quality: 'rough' }, { quality: 'ok' }, { quality: 'ok' }], cur = { id: 1, startedAt: 9, shifts };
    const rough = (by?: 'car' | 'driver') => computeTrends({ ...cur, revMatchBy: by }, []).metrics.find((m) => m.key === 'roughShiftPct')!.current;
    expect([rough('driver'), rough('car'), rough()]).toEqual([33, null, null]);
  });
});
