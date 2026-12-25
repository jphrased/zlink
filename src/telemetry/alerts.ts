/** Mobile presentation adapter for shared health decisions. */
import type { Settings } from './settings';
import { fmt, Units } from '../ui/units';
import { chargeTemp, evaluateHealth, type HealthAssessmentInput, type AlertLevel, type AlertKind } from '../../packages/telemetry-core/src/domain/health/alerts';
export { chargeTemp, isHeatSoak } from '../../packages/telemetry-core/src/domain/health/alerts';
export type { AlertLevel, AlertKind } from '../../packages/telemetry-core/src/domain/health/alerts';
export type LiveAlert = { id: string; text: string; level: AlertLevel; kind: AlertKind };
export const KIND_LABEL: Record<AlertKind, string> = { factory: 'FACTORY WARNING', measured: 'MEASURED', advisory: 'ZLINK ADVISORY', status: 'ZLINK STATUS' };
export type AlertInput = HealthAssessmentInput & { warmupSec: number | null };
export function liveAlerts(i: AlertInput, set: Settings, u: Units): LiveAlert[] {
  const oil = i.v.oil, cool = i.v.coolant, cat = chargeTemp(i.v);
  const T = (c: number) => `${fmt.temp(c, u).toFixed(0)}${fmt.tempUnit(u)}`;
  const eta = i.warmupSec != null && i.warmupSec > 0 ? ` (~${Math.floor(i.warmupSec / 60)}m ${String(i.warmupSec % 60).padStart(2, '0')}s)` : '';
  const mmss = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
  return evaluateHealth(i, set).map(decision => {
    switch (decision.id) {
      case 'mil': return { ...decision, text: `Check-engine light is on${i.dtcCount ? ` (${i.dtcCount} code${i.dtcCount > 1 ? 's' : ''})` : ''}. See Data → Trouble codes.` };
      case 'oilCold': return { ...decision, text: `Warm-up advisory: go easy (ZLink suggests under 4,000 rpm) until oil reaches ${T(set.oilWarmC)}${eta}.` };
      case 'oilHot': return { ...decision, text: `Oil ${T(oil!)}, above your ${T(set.oilHotC)} limit. Back off and let it cool.` };
      case 'coolHot': return { ...decision, text: `Coolant ${T(cool!)}, above your ${T(set.coolantHotC)} limit.` };
      case 'coolLost': return { ...decision, text: `Coolant temperature stopped updating (last: ${T(cool!)}). ZLink can't warn you about overheating; watch the car's gauge.` };
      case 'oilLost': return { ...decision, text: `Oil temperature stopped updating (last: ${T(oil!)}). Watch the car's gauge.` };
      case 'heatSoak': return { ...decision, text: `Heat soak: charge air ${T(cat!)}. Cruise to cool the intercooler.` };
      case 'knock': return { ...decision, text: `Timing retard detected: -${i.knockRetard.toFixed(1)}° (fuel or heat limit)` };
      case 'soakPulls': return { ...decision, text: i.soak!.pullsLeft > 0 ? `About ${i.soak!.pullsLeft} pull${i.soak!.pullsLeft > 1 ? 's' : ''} left before heat soak pulls timing. ~${i.soak!.cruiseSecPerPull}s of cruising earns one back.` : `No pulls left: charge air is at the timing-pull line. Cruise ~${i.soak!.cruiseSecPerPull}s to cool.` };
      case 'opc': return { ...decision, text: i.opc!.kind === 'low' ? `Pressure Response Watchdog: oil pressure low for the rpm (${fmt.boost(i.opc!.kPa, u).toFixed(u === 'imperial' ? 0 : 1)} ${fmt.boostUnit(u)} at ${Math.round(i.opc!.rpm)} rpm). Ease off.` : i.opc!.kind === 'lag' ? `Pressure Response Watchdog: the high-pressure oil stage was slow (${i.opc!.ms} ms).` : 'Pressure Response Watchdog: oil pressure did not step up at the switch point.' };
      case 'cooldown': return { ...decision, text: `Turbo cool-down: idle ${mmss(i.cooldownSec)} more before switching off.` };
      case 'reconnect': return { ...decision, text: 'Adapter dropped out. Reconnecting; the trip keeps recording.' };
    }
  });
}
