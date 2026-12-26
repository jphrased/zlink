/**
 * Compare (Setup A/B) suitability checks. The A/B headline is only honest when the two sides are matched runs:
 * same gear, flat road, similar weather and charge-air start, enough pulls, real data on both sides. These checks
 * say plainly when a comparison is not suitable, instead of letting a number look like a result.
 */
import type { ABResult, PullAB } from '@core/abtest';
import { convRise, unitOf, type Units } from './units';

export type CompareCheck = { level: 'stop' | 'warn' | 'info'; text: string };
type Side = { id: string; title: string; simulated: boolean; pulls: PullAB[] };

const med = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
};

export function compareChecks(A: Side, B: Side, power: ABResult, units: Units = 'metric'): CompareCheck[] {
  const diff = (dC: number) => `${convRise(units, Math.abs(dC)).toFixed(0)} ${unitOf(units, 'temp')}`;
  const out: CompareCheck[] = [];
  if (A.id === B.id) out.push({ level: 'stop', text: 'A and B are the same trip. Pick a different trip for B.' });
  if (A.simulated !== B.simulated) out.push({ level: 'stop', text: `${A.simulated ? 'A' : 'B'} is simulated and the other side is a real drive. This is not a real comparison.` });
  else if (A.simulated) out.push({ level: 'warn', text: 'Both sides are simulated (DEMO). Numbers show how Compare works, not your car.' });
  if (power.gear == null) out.push({ level: 'stop', text: 'No 3rd- or 4th-gear pulls on both sides, so there are no matched runs.' });
  else if (power.note) out.push({ level: 'stop', text: power.note });
  const used = (s: Side, n: number) => s.pulls.length - n;
  const leftA = used(A, power.a.n), leftB = used(B, power.b.n);
  if (leftA + leftB > 0) out.push({ level: 'info', text: `${leftA + leftB} pull${leftA + leftB === 1 ? '' : 's'} left out (other gear, grade over 2 % or different weather): A ${leftA}, B ${leftB}.` });
  const ambA = power.a.ambient?.median ?? null, ambB = power.b.ambient?.median ?? null;
  if (ambA != null && ambB != null && Math.abs(ambA - ambB) >= 5) out.push({ level: 'warn', text: `Ambient differs by ${diff(ambA - ambB)}. Read the weather-adjusted dyno next to the raw one.` });
  if (ambA == null || ambB == null) out.push({ level: 'info', text: 'No ambient temperature on one side, so weather matching was skipped.' });
  const inGear = (s: Side) => s.pulls.filter((p) => power.gear == null || p.gear === power.gear);
  const catA = med(inGear(A).map((p) => p.catStart)), catB = med(inGear(B).map((p) => p.catStart));
  if (catA != null && catB != null && Math.abs(catA - catB) >= 10) out.push({ level: 'warn', text: `Starting charge-air differs by ${diff(catA - catB)}. Heat soak alone can explain a difference this size.` });
  return out;
}
