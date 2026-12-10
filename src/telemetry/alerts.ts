/**
 * Live-screen alerts (the one prioritised banner under the tach), as a pure function so the
 * Live screen and the tests use the same rules. Level decides the order: crit > knock > warn > info.
 */
import type { Settings } from './settings';
import type { OpcEvent } from './virtualDyno';
import { fmt, Units } from '../ui/units';

export type AlertLevel = 'crit' | 'knock' | 'warn' | 'info';
export type LiveAlert = { id: string; text: string; level: AlertLevel };
export type AlertInput = {
  v: Record<string, number | undefined>;
  rpm: number | null; speed: number | null;
  warmupSec: number | null; cooldownSec: number;
  knockRetard: number;
  soak: { delta: number; pullsLeft: number; cruiseSecPerPull: number } | null;
  opc: OpcEvent | null;
  reconnecting: boolean;
  now: number;
};
const RANK: Record<AlertLevel, number> = { crit: 0, knock: 1, warn: 2, info: 3 };

/** Charge-air temp used for heat soak: the CAT slot when assigned, else PID 0F. */
export const chargeTemp = (v: Record<string, number | undefined>) => v.cact ?? v.iat;
export const isHeatSoak = (v: Record<string, number | undefined>, set: Pick<Settings, 'catHotC'>) => { const c = chargeTemp(v); return c != null && c > set.catHotC; };

export function liveAlerts(i: AlertInput, set: Settings, u: Units): LiveAlert[] {
  const out: LiveAlert[] = [];
  const oil = i.v.oil, cool = i.v.coolant, cat = chargeTemp(i.v);
  const T = (c: number) => `${fmt.temp(c, u).toFixed(0)}${fmt.tempUnit(u)}`;
  const eta = i.warmupSec != null && i.warmupSec > 0 ? ` (~${Math.floor(i.warmupSec / 60)}m ${String(i.warmupSec % 60).padStart(2, '0')}s)` : '';
  if (oil != null && oil < set.oilWarmC) out.push({ id: 'oilCold', level: 'warn', text: `Oil warming up: Keep under 4,000 RPM until ${T(set.oilWarmC)}${eta}.` });
  if (oil != null && oil > set.oilHotC) out.push({ id: 'oilHot', level: 'crit', text: 'Oil temperature high. Back off and let it cool.' });
  if (cool != null && cool > set.coolantHotC) out.push({ id: 'coolHot', level: 'crit', text: 'Coolant temperature high.' });
  if (isHeatSoak(i.v, set)) out.push({ id: 'heatSoak', level: 'warn', text: `Heat Soak - High Charge Temp (${T(cat!)}). Cruise to cool the intercooler.` });
  if (i.knockRetard >= 2) out.push({ id: 'knock', level: 'knock', text: `Timing Retard Detected: -${i.knockRetard.toFixed(1)}° (Fuel/Heat Limit)` });
  if (i.soak && i.soak.delta > 10) out.push({ id: 'soakPulls', level: i.soak.pullsLeft > 1 ? 'info' : 'warn', text: i.soak.pullsLeft > 0 ? `About ${i.soak.pullsLeft} pull${i.soak.pullsLeft > 1 ? 's' : ''} left before heat soak pulls timing. ~${i.soak.cruiseSecPerPull}s of cruising earns one back.` : `No pulls left: charge air is at the timing-pull line. Cruise ~${i.soak.cruiseSecPerPull}s to cool.` });
  if (i.opc && i.now - i.opc.t < 15000) out.push({ id: 'opc', level: i.opc.kind === 'low' ? 'crit' : 'warn', text: i.opc.kind === 'low' ? `Oil pressure low for the rpm (${fmt.boost(i.opc.kPa, u).toFixed(u === 'imperial' ? 0 : 1)} ${fmt.boostUnit(u)} at ${Math.round(i.opc.rpm)} rpm). Ease off.` : i.opc.kind === 'lag' ? `Oil pump high-pressure stage was slow (${i.opc.ms} ms).` : 'Oil pump did not step up to high pressure at the switch point.' });
  if (i.rpm != null && i.speed != null && i.rpm > 400 && i.rpm < 1100 && i.speed < 2 && i.cooldownSec > 0) out.push({ id: 'cooldown', level: 'info', text: `Turbo cool-down: idle about ${i.cooldownSec}s before switching off.` });
  if (i.reconnecting) out.push({ id: 'reconnect', level: 'warn', text: 'Adapter dropped out. Reconnecting; the trip keeps recording.' });
  return out.sort((a, b) => RANK[a.level] - RANK[b.level]);
}
