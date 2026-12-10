import { describe, expect, test } from '@jest/globals';
import { circumferenceM, isStaggered, TIRE_PRESETS, tirePatch } from '../src/telemetry/tires';
import { dueList, estimateOdo, SERVICE_ITEMS, beyondStockFuel, FUEL_CHOICES } from '../src/telemetry/service';
import { gradeHealth, runHealthCheck } from '../src/telemetry/healthCheck';
import { parkedVerdict, PARKED_LOW_V } from '../src/telemetry/parked';
import { raceShiftTarget } from '../src/telemetry/shiftCoach';
import { WatchShiftCues } from '../src/wear/watchCoach';

describe('staggered tires', () => {
  test('rolling circumference: 275/35R19 = 2.12 m, 285/35R19 = 2.14 m, 255/40R19 = 2.16 m', () => {
    expect(circumferenceM({ w: 275, a: 35, r: 19 })).toBeCloseTo(2.121, 3);
    expect(circumferenceM({ w: 285, a: 35, r: 19 })).toBeCloseTo(2.143, 3);
    expect(circumferenceM({ w: 255, a: 40, r: 19 })).toBeCloseTo(2.157, 3);
  });
  test('factory Performance preset: 255/40R19 @ 32 psi front, 275/35R19 @ 29 psi rear; gear math uses the rear', () => {
    const p = TIRE_PRESETS.find((x) => x.id === 'perf')!.setup;
    expect([p.front, p.frontPsi, p.rear, p.rearPsi]).toEqual([{ w: 255, a: 40, r: 19 }, 32, { w: 275, a: 35, r: 19 }, 29]);
    expect(tirePatch(p).tireCircM).toBe(2.121);
    expect(tirePatch(TIRE_PRESETS.find((x) => x.id === 'wide')!.setup).tireCircM).toBe(2.143);
  });
  test('staggered setups get no rotation reminder; square setups do', () => {
    const perf = TIRE_PRESETS.find((x) => x.id === 'perf')!.setup, sport = TIRE_PRESETS.find((x) => x.id === 'sport')!.setup;
    expect(isStaggered(perf)).toBe(true);
    expect(isStaggered(sport)).toBe(false);
    const ids = (st: boolean) => dueList([], 'normal', 1000, Date.now(), { staggered: st }).map((d) => d.item.id);
    expect(ids(true)).not.toContain('rotation');
    expect(ids(false)).toContain('rotation');
  });
});

describe('factory service planner', () => {
  const DAY = 86400000, now = Date.UTC(2026, 11, 10);
  test("Nissan's published 2025 Z intervals (normal / severe)", () => {
    const it = (id: string) => SERVICE_ITEMS.find((x) => x.id === id)!;
    expect([it('oil').normal, it('oil').severe]).toEqual([{ mi: 10000, mo: 12, action: 'replace' }, { mi: 10000, mo: 12, action: 'replace' }]);
    expect([it('brakeFluid').normal!.mi, it('brakeFluid').severe!.mi]).toEqual([20000, 10000]);
    expect(it('plugs').normal).toEqual({ mi: 105000, mo: 126, action: 'replace' });
    expect(it('mtOil').normal!.action).toBe('inspect');
    expect(it('lsdOil').verified).toBe(false); // ambiguous on Nissan's page: flagged, not presented as fact
  });
  test('due by miles or months, whichever first; inspections reset inspect items only', () => {
    const e = [
      { at: now - 200 * DAY, odoMi: 4000, item: 'oil', action: 'replace' },
      { at: now - 400 * DAY, odoMi: 1000, item: 'brakeFluid', action: 'replace' },
      { at: now - 30 * DAY, odoMi: 9000, item: 'mtOil', action: 'inspect' },
      { at: now - 30 * DAY, odoMi: 9000, item: 'plugs', action: 'inspect' }, // doesn't reset a replace item
    ];
    const d = Object.fromEntries(dueList(e, 'normal', 13600, now, { staggered: true }).map((x) => [x.item.id, x]));
    expect(d.oil.status).toBe('soon'); // 400 mi left of 10,000 (within 10 %)
    expect(d.oil.miLeft).toBe(400);
    expect(d.brakeFluid.status).toBe('ok'); // 400 days < 24 months, 12,600 mi < 20,000
    expect(dueList(e, 'severe', 13600, now, { staggered: true }).find((x) => x.item.id === 'brakeFluid')!.status).toBe('due'); // severe: 12 months
    expect(d.mtOil.status).toBe('ok');
    expect(d.plugs.status).toBe('norecord');
    expect(dueList(e, 'track', 13600, now, { staggered: true }).find((x) => x.item.id === 'oil')!.status).toBe('due'); // 5,000 mi / 6 months advisory
  });
  test('odometer = last typed reading + real trip miles since (demo drives ignored)', () => {
    const odo = estimateOdo([{ at: 1000, odoMi: 5000, item: 'odo', action: 'odo' }], [
      { startedAt: 2000, distanceKm: 16.0934, source: 'obd' }, { startedAt: 3000, distanceKm: 100, source: 'sim' }, { startedAt: 500, distanceKm: 50, source: 'obd' }]);
    expect(odo).toEqual({ mi: 5010, at: 1000 });
  });
  test('fuel: 93 AKI first; E30 / E85 flagged as beyond stock guidance', () => {
    expect(FUEL_CHOICES[0].label).toBe('93 AKI');
    expect(FUEL_CHOICES.filter((f) => beyondStockFuel(f.fuel)).map((f) => f.label)).toEqual(['E30', 'E85']);
  });
});

describe('health check and parked adapter check', () => {
  test('grades each link and skips what is not connected', () => {
    const g = gradeHealth({ adapterMs: [60, 80, 400], hz: [9, 10, 0], imuLearned: 0.5, watchMs: [200, null, 260] });
    expect(g.map((x) => [x.id, x.grade])).toEqual([['adapter', 'pass'], ['pidRate', 'pass'], ['imu', 'warn'], ['watch', 'warn']]);
    expect(gradeHealth({ adapterMs: null, hz: [], imuLearned: null, watchMs: null }).every((x) => x.grade === 'skip')).toBe(true);
    expect(gradeHealth({ adapterMs: [500], hz: [2], imuLearned: 0.1, watchMs: [null, null] }).map((x) => x.grade)).toEqual(['fail', 'fail', 'fail', 'fail']);
  });
  test('runs for the requested seconds with injected pings', async () => {
    let pings = 0;
    const out = await runHealthCheck({ adapterPing: async () => { pings++; return 50; }, hz: () => 10, imuLearned: () => 0.9, watchPing: async () => 150, sleep: async () => undefined }, undefined, 30);
    expect(pings).toBe(10);
    expect(out.every((x) => x.grade === 'pass')).toBe(true);
  });
  test(`engine off below ${PARKED_LOW_V} V cautions; running checks the charging voltage`, () => {
    expect(parkedVerdict(11.9, 0).verdict).toBe('low');
    expect(parkedVerdict(12.5, 0).verdict).toBe('ok');
    expect(parkedVerdict(14.1, 750)).toMatchObject({ engineOn: true, verdict: 'ok' });
    expect(parkedVerdict(12.6, 750).verdict).toBe('low');
    expect(parkedVerdict(null, null).verdict).toBe('unknown');
  });
});

describe('Match my dash / Custom by gear', () => {
  const base = { shiftTarget: 'dash' as const, dashShiftRpm: 6300, perGearShiftRpm: [6000, 6200, 6400, 6500, 6600, 6600] };
  test('Circuit/Drag target follows the cluster rpm or the per-gear table', () => {
    expect(raceShiftTarget(2, base)).toBe(6300);
    expect(raceShiftTarget(2, { ...base, shiftTarget: 'perGear' })).toBe(6200);
    expect(raceShiftTarget(2, { ...base, dashShiftRpm: 9000 })).toBe(6750); // clamped under the 6,800 redline
  });
  test('the watch Spirited and Track buzzes use the same rpm', () => {
    const w = new WatchShiftCues();
    w.dashRpm = () => 6300;
    const f = { t: 0, rpm: 5000, kph: 80, throttle: 90, boostKpa: 80, gear: 3, oilC: 90, coolC: 90, iatC: 30, knockDeg: 0, slipPct: 0 };
    expect(w.resolve(f, 'spirited')).toMatchObject({ target: 6300, pre: 5700 });
    expect(w.resolve(f, 'track').target).toBe(6300);
    w.dashRpm = null;
    expect(w.resolve(f, 'track').target).toBe(6750);
  });
});
