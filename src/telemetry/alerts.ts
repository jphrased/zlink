/**
 * Live-screen alerts (the one prioritised banner under the tach), as a pure function so the
 * Live screen and the tests use the same rules. Level decides the order: crit > knock > warn > info.
 */
import type { Settings } from './settings';
import type { OpcEvent } from './virtualDyno';
import { fmt, Units } from '../ui/units';
import { chargeAirTemp, type IatLocation } from '../../packages/telemetry-core/src/chargeAir';

export type AlertLevel = 'crit' | 'knock' | 'warn' | 'info';
/**
 * What kind of message it is, shown as a tag on the banner:
 *  - factory: the car's own warning (check-engine light / stored codes read from the ECU)
 *  - measured: a reading ZLink measured crossed a limit (the limit itself is a ZLink setting)
 *  - advisory: ZLink coaching (warm-up, heat-soak budget, cool-down), not a Nissan rule
 *  - status: ZLink's own link status
 */
export type AlertKind = 'factory' | 'measured' | 'advisory' | 'status';
export type LiveAlert = { id: string; text: string; level: AlertLevel; kind: AlertKind };
export const KIND_LABEL: Record<AlertKind, string> = { factory: 'FACTORY WARNING', measured: 'MEASURED', advisory: 'ZLINK ADVISORY', status: 'ZLINK STATUS' };
export type AlertInput = {
  v: Record<string, number | undefined>;
  rpm: number | null; speed: number | null;
  warmupSec: number | null; cooldownSec: number;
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
};
const RANK: Record<AlertLevel, number> = { crit: 0, knock: 1, warn: 2, info: 3 };

/**
 * Charge-air temp used for heat soak (shared rule, telemetry-core chargeAir.ts): the CAT slot when assigned, else
 * PID 0F only when the Garage says it sits after the intercooler. A pre-turbo PID 0F is intake air: no heat soak.
 */
export const chargeTemp = (v: Record<string, number | undefined>, loc: IatLocation = 'postIc') => chargeAirTemp(v, loc);
export const isHeatSoak = (v: Record<string, number | undefined>, set: Pick<Settings, 'catHotC'> & { iatLocation?: IatLocation }) => { const c = chargeTemp(v, set.iatLocation ?? 'postIc'); return c != null && c > set.catHotC; };

export function liveAlerts(i: AlertInput, set: Settings, u: Units): LiveAlert[] {
  const out: LiveAlert[] = [];
  const oil = i.v.oil, cool = i.v.coolant, cat = chargeTemp(i.v, set.iatLocation);
  const T = (c: number) => `${fmt.temp(c, u).toFixed(0)}${fmt.tempUnit(u)}`;
  const eta = i.warmupSec != null && i.warmupSec > 0 ? ` (~${Math.floor(i.warmupSec / 60)}m ${String(i.warmupSec % 60).padStart(2, '0')}s)` : '';
  const mmss = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
  if (i.mil) out.push({ id: 'mil', level: 'crit', kind: 'factory', text: `Check-engine light is on${i.dtcCount ? ` (${i.dtcCount} code${i.dtcCount > 1 ? 's' : ''})` : ''}. See Data → Trouble codes.` });
  // Warm-up: ZLink coaching. (The 4,000 rpm in Nissan's manual is the first-1,200-mile break-in rule, not a cold-start rule.)
  if (oil != null && oil < set.oilWarmC) out.push({ id: 'oilCold', level: 'warn', kind: 'advisory', text: `Warm-up advisory: go easy (ZLink suggests under 4,000 rpm) until oil reaches ${T(set.oilWarmC)}${eta}.` });
  if (oil != null && oil > set.oilHotC) out.push({ id: 'oilHot', level: 'crit', kind: 'measured', text: `Oil ${T(oil)}, above your ${T(set.oilHotC)} limit. Back off and let it cool.` });
  if (cool != null && cool > set.coolantHotC) out.push({ id: 'coolHot', level: 'crit', kind: 'measured', text: `Coolant ${T(cool)}, above your ${T(set.coolantHotC)} limit.` });
  if (isHeatSoak(i.v, set)) out.push({ id: 'heatSoak', level: 'warn', kind: 'measured', text: `Heat soak: charge air ${T(cat!)}. Cruise to cool the intercooler.` });
  if (i.knockRetard >= 2) out.push({ id: 'knock', level: 'knock', kind: 'measured', text: `Timing retard detected: -${i.knockRetard.toFixed(1)}° (fuel or heat limit)` });
  if (i.soak && i.soak.delta > 10) out.push({ id: 'soakPulls', level: i.soak.pullsLeft > 1 ? 'info' : 'warn', kind: 'advisory', text: i.soak.pullsLeft > 0 ? `About ${i.soak.pullsLeft} pull${i.soak.pullsLeft > 1 ? 's' : ''} left before heat soak pulls timing. ~${i.soak.cruiseSecPerPull}s of cruising earns one back.` : `No pulls left: charge air is at the timing-pull line. Cruise ~${i.soak.cruiseSecPerPull}s to cool.` });
  // Pressure Response Watchdog (ZLink's oil-pressure-vs-rpm check; not Nissan's dash Oil Control System oil-life monitor)
  if (i.opc && i.now - i.opc.t < 15000 && (!i.verified || i.verified.includes('oilPress'))) out.push({ id: 'opc', level: i.opc.kind === 'low' ? 'crit' : 'warn', kind: i.opc.kind === 'low' ? 'measured' : 'advisory', text: i.opc.kind === 'low' ? `Pressure Response Watchdog: oil pressure low for the rpm (${fmt.boost(i.opc.kPa, u).toFixed(u === 'imperial' ? 0 : 1)} ${fmt.boostUnit(u)} at ${Math.round(i.opc.rpm)} rpm). Ease off.` : i.opc.kind === 'lag' ? `Pressure Response Watchdog: the high-pressure oil stage was slow (${i.opc.ms} ms).` : 'Pressure Response Watchdog: oil pressure did not step up at the switch point.' });
  if (i.rpm != null && i.speed != null && i.rpm > 400 && i.speed < 2 && i.cooldownSec > 0) out.push({ id: 'cooldown', level: 'info', kind: 'advisory', text: `Turbo cool-down: idle ${mmss(i.cooldownSec)} more before switching off.` });
  if (i.reconnecting) out.push({ id: 'reconnect', level: 'warn', kind: 'status', text: 'Adapter dropped out. Reconnecting; the trip keeps recording.' });
  return out.sort((a, b) => RANK[a.level] - RANK[b.level]);
}
