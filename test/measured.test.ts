import { describe, expect, test } from '@jest/globals';
import { shownGuardrails } from '../packages/telemetry-core/src/domain/health/evaluate';
import { healthCells, vehicleSettings } from '../src/telemetry/measured';

/** What Jay's RZ34 answers in the recorded drives: intake air on PID 68, no 0F, no 77, no Nissan codes. */
const rz34 = { pids: ['rpm', 'speed', 'map', 'timing', 'oil', 'coolant', 'iatSensor'], slots: [], opcDelete: false, upgradedHx: false, dtcs: [] };

describe('tiles stay hidden until the car sends the reading', () => {
  test('the RZ34 today: no health cells, and knock guessed from timing is not one', () => {
    expect(healthCells({ map: 200, timing: 12, iatSensor: 30 }, true, 0)).toEqual({ ic: false, knock: false, wastegate: false, taper: false });
  });
  test('each comes back with its own reading', () => {
    expect(healthCells({ map: 200, knock: 0, wgdc: 0, cact: 40 }, false, 12)).toEqual({ ic: true, knock: true, wastegate: true, taper: true });
  });
  test('Garage settings that do nothing on this car are hidden', () => {
    expect(vehicleSettings(rz34)).toEqual({ iatLocation: false, chargeLimit: false, upgradedHx: false, opcDelete: false });
  });
  test('a switched-on setting stays reachable, and a real reading brings the rest back', () => {
    expect(vehicleSettings({ ...rz34, opcDelete: true, upgradedHx: true })).toMatchObject({ opcDelete: true, upgradedHx: true, chargeLimit: false });
    expect(vehicleSettings({ ...rz34, pids: ['iat'] })).toMatchObject({ iatLocation: true, chargeLimit: true, upgradedHx: true });
    expect(vehicleSettings({ ...rz34, slots: ['cact', 'oilPress'] })).toMatchObject({ iatLocation: false, chargeLimit: true, opcDelete: true });
    expect(vehicleSettings({ ...rz34, dtcs: ['P06DA'] }).opcDelete).toBe(true);
  });
  test('the oil pressure line shows once measured; coolant always does', () => {
    const g = (id: 'oil_pressure_hot_idle' | 'coolant_cruise', state: 'not_measured' | 'ok') => ({ id, state, value: null, limit: 0, sec: 0, t: null });
    expect(shownGuardrails([g('oil_pressure_hot_idle', 'not_measured'), g('coolant_cruise', 'not_measured')]).map((x) => x.id)).toEqual(['coolant_cruise']);
    expect(shownGuardrails([g('oil_pressure_hot_idle', 'ok')])).toHaveLength(1);
  });
});
