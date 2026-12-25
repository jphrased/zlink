/** Domain health policy; no platform, persistence or presentation dependencies. */
import type { OpcEvent } from '../../dyno';

export type AlertLevel = 'crit' | 'knock' | 'warn' | 'info';
/**
 * What kind of message it is, shown as a tag on the banner:
 *  - factory: the car's own warning (check-engine light / stored codes read from the ECU)
 *  - measured: a reading ZLink measured crossed a limit (the limit itself is a ZLink setting)
 *  - advisory: ZLink coaching (warm-up, heat-soak budget, cool-down), not a Nissan rule
 *  - status: ZLink's own link status
 */
export type AlertKind = 'factory' | 'measured' | 'advisory' | 'status';
export type HealthAssessmentInput = {
  v: Record<string, number | undefined>;
  rpm: number | null; speed: number | null;
  cooldownSec: number;
  /** degrees of measured knock retard (a knock code the car answers); 0 when there is only the timing guess */
  knockRetard: number;
  soak: { delta: number; pullsLeft: number; cruiseSecPerPull: number } | null;
  opc: OpcEvent | null;
  reconnecting: boolean;
  now: number;
  /** check-engine light from Mode 01 PID 01 (null = not read) */
  mil?: boolean | null;
  dtcCount?: number;
  /** verified channels (Data → Verify Sensors); undefined = don't gate (simulator, tests) */
  verified?: string[];
  /** ms since the last coolant / oil temperature reading; undefined = don't check (tests, demo) */
  ages?: { oil: number | null; coolant: number | null };
};
export type HealthLimits = { oilWarmC: number; oilHotC: number; coolantHotC: number; catHotC: number };
export type HealthDecision = { id: 'mil' | 'oilCold' | 'oilHot' | 'coolHot' | 'coolLost' | 'oilLost' | 'heatSoak' | 'knock' | 'soakPulls' | 'opc' | 'cooldown' | 'reconnect'; level: AlertLevel; kind: AlertKind };
const RANK: Record<AlertLevel, number> = { crit: 0, knock: 1, warn: 2, info: 3 };

/** A temperature older than this is not a reading any more: they come every ~5 s. The same limit as the heat warning (shiftCues HEAT). */
export const TEMP_FRESH_MS = 15_000;
export const tempLost = (value: number | null | undefined, ageMs: number | null | undefined) => value != null && ageMs != null && ageMs > TEMP_FRESH_MS;

/** Charge-air temp used for heat soak: the CAT slot when assigned, else PID 0F. */
export const chargeTemp = (v: Record<string, number | undefined>) => v.cact ?? v.iat;
export const isHeatSoak = (v: Record<string, number | undefined>, set: Pick<HealthLimits, 'catHotC'>) => { const c = chargeTemp(v); return c != null && c > set.catHotC; };

export function evaluateHealth(i: HealthAssessmentInput, set: HealthLimits): HealthDecision[] {
  const out: HealthDecision[] = [];
  const oil = i.v.oil, cool = i.v.coolant;
  if (i.mil) out.push({ id: 'mil', level: 'crit', kind: 'factory' });
  if (oil != null && oil < set.oilWarmC) out.push({ id: 'oilCold', level: 'warn', kind: 'advisory' });
  if (oil != null && oil > set.oilHotC) out.push({ id: 'oilHot', level: 'crit', kind: 'measured' });
  if (cool != null && cool > set.coolantHotC) out.push({ id: 'coolHot', level: 'crit', kind: 'measured' });
  // the last value stays above (a hot engine isn't called fine), but a reading that stopped can't vouch for a cool one
  if (!i.reconnecting && tempLost(cool, i.ages?.coolant)) out.push({ id: 'coolLost', level: 'warn', kind: 'status' });
  if (!i.reconnecting && tempLost(oil, i.ages?.oil)) out.push({ id: 'oilLost', level: 'warn', kind: 'status' });
  if (isHeatSoak(i.v, set)) out.push({ id: 'heatSoak', level: 'warn', kind: 'measured' });
  if (i.knockRetard >= 2) out.push({ id: 'knock', level: 'knock', kind: 'measured' });
  if (i.soak && i.soak.delta > 10) out.push({ id: 'soakPulls', level: i.soak.pullsLeft > 1 ? 'info' : 'warn', kind: 'advisory' });
  if (i.opc && i.now - i.opc.t < 15000 && (!i.verified || i.verified.includes('oilPress'))) out.push({ id: 'opc', level: i.opc.kind === 'low' ? 'crit' : 'warn', kind: i.opc.kind === 'low' ? 'measured' : 'advisory' });
  if (i.rpm != null && i.speed != null && i.rpm > 400 && i.speed < 2 && i.cooldownSec > 0) out.push({ id: 'cooldown', level: 'info', kind: 'advisory' });
  if (i.reconnecting) out.push({ id: 'reconnect', level: 'warn', kind: 'status' });
  return out.sort((a, b) => RANK[a.level] - RANK[b.level]);
}
