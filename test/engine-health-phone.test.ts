import { beforeEach, describe, expect, test } from '@jest/globals';
import { parseDtcs } from '../src/obd/elm327';
import { PID_BY_NUM } from '../src/obd/pids';
import { exportTripBundle } from '../src/sync/driveSync';
import { addMod, appendSamples, createTrip, deleteTrip, finishTrip, listDtcCases, rawDb, recordDtcScan, setTripWeather, type Weather } from '../src/db/trips';
import { backfill, editTrip, healthForBundle, processTrip, refresh, setCurrentTag, stampHealth } from '../src/telemetry/healthLog';
import { setSettings } from '../src/telemetry/settings';
import type { HealthState } from '@core/domain/health/evaluate';
import type { TripHealth } from '@core/domain/health/analyze';
import { drive, season, T0, weather, type Fault } from './fixtures/healthTrips';

const DAY = 86_400_000;
beforeEach(async () => {
  const d = await rawDb();
  for (const t of ['trips', 'telemetry_frames', 'engine_health_trips', 'app_meta', 'mods_log', 'dtc_cases']) await d.runAsync(`DELETE FROM ${t}`);
  setSettings({ healthTags: [], verifiedSensors: [] });
});
const record = async (i: number, f: Fault = {}, source: 'obd' | 'sim' = 'obd') => {
  const s = drive(i, season(i), f), id = await createTrip(s[0].t, 'daily');
  await appendSamples(id, s); await setTripWeather(id, weather(season(i)) as unknown as Weather);
  await finishTrip(id, s[s.length - 1].t, 'daily', source); return id;
};
const state = async (): Promise<HealthState | null> => { const r = await (await rawDb()).getFirstAsync<{ value: string }>("SELECT value FROM app_meta WHERE key = 'engine_health'"); return r ? JSON.parse(r.value) : null; };
const rec = async (id: number): Promise<TripHealth | null> => { const r = await (await rawDb()).getFirstAsync<{ record: string | null }>('SELECT record FROM engine_health_trips WHERE trip_id = ?', id); return r?.record ? JSON.parse(r.record) : null; };

describe('car replies', () => {
  test('codes: none, single frame, count byte, multi-frame, two ECUs, no answer', () => {
    expect(parseDtcs('43 00', '03')).toEqual([]);
    expect(parseDtcs('43 02 01 71 03 00', '03')).toEqual(['P0171', 'P0300']);
    expect(parseDtcs('00A\n0: 43 04 01 71 03 00\n1: 04 20 C1 00 00 00 00', '03')).toEqual(['P0171', 'P0300', 'P0420', 'U0100']);
    expect(parseDtcs('47 00\n47 01 07 00', '07')).toEqual(['P0700']);
    expect(parseDtcs('43 01 33 00 00 00 00', '03')).toEqual(['P0133']); // older protocols: no count, padded
    for (const r of ['NO DATA', 'CAN ERROR', '7F 03 11', '']) expect(parseDtcs(r, '03')).toBeNull();
  });
  test('two-sensor PIDs leave an unfitted sensor out', () => {
    const p = (n: number) => PID_BY_NUM.get(n)!;
    expect(p(0x24).decode([0x80, 0, 0x40, 0])).toBe(1); expect(p(0x24).extra!([0x80, 0, 0x40, 0])).toEqual({ afV1: 2 });
    expect(p(0x74).decode([1, 0x3e, 0x80, 0, 0])).toBe(160_000); expect(p(0x74).extra!([1, 0x3e, 0x80, 0, 0])).toEqual({}); expect(p(0x74).extra!([3, 0x3e, 0x80, 0x3e, 0x80])).toEqual({ turboRpm2: 160_000 });
    expect(p(0x66).decode([3, 0x0c, 0x80, 0x0c, 0x80])).toBe(200); expect(p(0x78).decode([1, 0x1f, 0x40, 0, 0, 0, 0, 0, 0])).toBe(760);
  });
});

describe('trip log', () => {
  test('trips learn one step at a time and equal a full rebuild', async () => {
    for (let i = 0; i < 4; i++) await processTrip(await record(i));
    const step = (await state())!; expect(step.tags.Stock.trips).toBe(4);
    await (await rawDb()).runAsync("DELETE FROM app_meta WHERE key = 'engine_health'"); await refresh();
    expect(await state()).toEqual(step);
  });
  test('older drives are read in once, demo drives never', async () => {
    for (let i = 0; i < 3; i++) await record(i); await record(3, {}, 'sim');
    await backfill();
    expect((await state())!.tags.Stock.trips).toBe(3);
    expect((await (await rawDb()).getAllAsync('SELECT * FROM engine_health_trips'))).toHaveLength(3);
  });
  test('deleting a trip or logging a past mod re-learns', async () => {
    const ids: number[] = []; for (let i = 0; i < 4; i++) { ids.push(await record(i)); await processTrip(ids[i]); }
    await deleteTrip(ids[0]); await refresh(); expect((await state())!.tags.Stock.trips).toBe(3);
    await addMod({ at: T0 + 1.5 * DAY, kind: 'mod', title: 'CZP Heat Exchanger', octane: null, notes: null } as Parameters<typeof addMod>[0]); await refresh();
    const s = (await state())!; expect(s.tags.Stock.trips).toBe(1); expect(s.tags['Post-CZP Heat Exchanger'].trips).toBe(2); expect((await rec(ids[3]))!.mod_tag).toBe('Post-CZP Heat Exchanger');
  });
  test('a typed tag counts from its date and a trip can be corrected', async () => {
    const a = await record(0), b = await record(2); await setCurrentTag('Stock + Intake', T0 + DAY); await processTrip(a); await processTrip(b);
    expect([(await rec(a))!.mod_tag, (await rec(b))!.mod_tag]).toEqual(['Stock', 'Stock + Intake']);
    await editTrip(a, T0, { mod_tag: 'Test pipe', fuel_station_tag: 'Shell Main St' });
    expect(await rec(a)).toMatchObject({ mod_tag: 'Test pipe', conditions: { fuel_station_tag: 'Shell Main St' } }); expect(Object.keys((await state())!.tags).sort()).toEqual(['Stock + Intake', 'Test pipe']);
    await editTrip(a, T0, { mod_tag: '' }); expect((await rec(a))!.mod_tag).toBe('Stock');
  });
  test('stamps from the drive reach the record; two scans add up', async () => {
    const id = await record(0);
    await stampHealth(id, T0, {}); await stampHealth(id, T0, { phone_baro_hpa: 995.5 });
    await stampHealth(id, T0, { dtc: { active: [], pending: ['P0171'] } }); await stampHealth(id, T0, { dtc: { active: ['P0171'], pending: [] } });
    const v = await processTrip(id); expect(v).toMatchObject({ level: 'inspect', alerts: [{ id: 'dtc:P0171', title: 'Active code P0171' }] });
    expect((await rec(id))!.conditions).toMatchObject({ baro_mbar: 995.5, baro_from: 'phone' });
  });
  test('Drive upload: only for drives recorded with it, elevation only with the GPS opt-in', async () => {
    const id = await record(0); await processTrip(id);
    const inc = (gps: boolean) => ({ gps, heartRate: false, mode22Raw: false });
    expect(await healthForBundle(id, true)).toBeNull(); expect((await exportTripBundle(id, 1, inc(true)))!.summary).not.toHaveProperty('engineHealth');
    await stampHealth(id, T0, {});
    const off = JSON.stringify(await exportTripBundle(id, 1, inc(false))); expect(off).toContain('engineHealth'); expect(off).not.toContain('elevationM'); expect(off).toContain('"elevation_ft":null');
    expect(JSON.stringify(await exportTripBundle(id, 1, inc(true)))).toContain('elevationM');
  });
  test('an unanswered pending scan does not clear a pending code', async () => {
    await recordDtcScan([{ code: 'P0171', status: 'pending' }], null, 1); await recordDtcScan([], null, 1, ['stored']);
    expect((await listDtcCases())[0].status).toBe('pending'); await recordDtcScan([], null, 1, ['stored', 'pending']); expect((await listDtcCases())[0].status).toBe('cleared');
  });
});
