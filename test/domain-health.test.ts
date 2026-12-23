import { expect, test } from '@jest/globals';
import { evaluateHealth } from '../packages/telemetry-core/src/domain/health/alerts';

const limits = { oilWarmC: 80, oilHotC: 125, coolantHotC: 100, catHotC: 55 };
const input = { v: { oil: 126, coolant: 100, cact: 55, iat: 90 }, rpm: 2000, speed: 40, cooldownSec: 0, knockRetard: 2, soak: null, opc: { kind: 'low' as const, t: 1000, kPa: 50, rpm: 2000 }, reconnecting: true, now: 2000, verified: [] as string[] };
test('health policy emits typed severity without display units and gates unverified pressure', () => {
  expect(evaluateHealth(input, limits)).toEqual([
    { id: 'oilHot', level: 'crit', kind: 'measured' },
    { id: 'knock', level: 'knock', kind: 'measured' },
    { id: 'reconnect', level: 'warn', kind: 'status' },
  ]);
  expect(evaluateHealth({ ...input, verified: ['oilPress'] }, limits).map(a => a.id)).toEqual(['oilHot','opc','knock','reconnect']);
  expect(evaluateHealth({ ...input, verified: ['oilPress'], now: 17000 }, limits).map(a => a.id)).not.toContain('opc');
});
