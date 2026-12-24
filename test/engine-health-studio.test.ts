import { describe, expect, test } from '@jest/globals';
import { buildTripBundle } from '@core/bundle';
import { replayHealth } from '@core/domain/health/evaluate';
import { bankPairs, healthOf, ticks, trend } from '../desktop/src/health';
import { drive, season, weather } from './fixtures/healthTrips';

const bundle = (i: number, source = 'obd', setupTags: string[] = [], summary: Record<string, unknown> = {}) => {
  const samples = drive(i, season(i));
  return buildTripBundle({
    tripUuid: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, revision: 1, exportedAt: 0, app: { version: 't', platform: 'android' },
    car: { model: 'Z', transmission: 'MT', tireCircM: 2.1, curbKg: 1600, driverKg: 80, cdA: 0.66 },
    trip: { startedAt: samples[0].t, endedAt: null, mode: 'daily', source, title: null, setupTags, notes: null }, samples, summary, events: [], weather: weather(season(i)) as never,
  } as Parameters<typeof buildTripBundle>[0]);
};
describe('Studio Engine Health', () => {
  test('older trips are analysed from samples, demo trips are left out, a sent record is used as is', () => {
    const h = healthOf(bundle(0, 'obd', ['CZP Heat Exchanger', 'Intake']))!;
    expect(h).toMatchObject({ valid: true, mod_tag: 'Post-CZP Heat Exchanger' }); expect(h.conditions.humidity_pct).toBeGreaterThan(0);
    expect(healthOf(bundle(0, 'sim'))).toBeNull(); expect(healthOf(bundle(0, 'phone'))).toBeNull();
    expect(healthOf(bundle(0, 'obd', [], { engineHealth: { ...h, mod_tag: 'Typed on the phone' } }))!.mod_tag).toBe('Typed on the phone');
  });
  test('weather adjustment flattens a temperature trend; filters keep matching trips', () => {
    const recs = Array.from({ length: 16 }, (_, i) => healthOf(bundle(i))!), { verdicts } = replayHealth(recs);
    const trips = recs.map((trip, i) => ({ trip, verdict: verdicts[i] })), all = { tags: null, weather: 'ALL' as const };
    const spread = (adjusted: boolean) => { const y = trend(trips, 'intake_air_temp_f', 'CRUISE', { ...all, adjusted }).slice(6).map((p) => p.y); return Math.max(...y) - Math.min(...y); };
    expect(spread(true)).toBeLessThan(spread(false) * 0.6);
    const wet = trend(trips, 'coolant_f', 'CRUISE', { adjusted: false, tags: null, weather: 'WET' }); expect(wet.length).toBeGreaterThan(0); expect(wet.every((p) => p.trip.conditions.precip === 'WET')).toBe(true);
    expect(trend(trips, 'coolant_f', 'CRUISE', { adjusted: false, tags: ['Other'], weather: 'ALL' })).toEqual([]);
    expect(bankPairs(recs).map((m) => m.id)).toEqual(expect.arrayContaining(['ltft_b1_vs_b2', 'cat_temp_b1_vs_b2'])); expect(bankPairs(recs).map((m) => m.id)).not.toContain('egt_b1_vs_b2');
  });
  test('axis ticks cover the data', () => { const t = ticks(-1.3, 7.9); expect(t[0]).toBeLessThanOrEqual(-1.3); expect(t[t.length - 1]).toBeGreaterThanOrEqual(7.9); expect(ticks(5, 5).length).toBeGreaterThan(1); });
});
