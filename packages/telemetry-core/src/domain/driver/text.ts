/** Wording for the Driver DNA card and page. Says what was measured, and what is still being learned. */
import { DNA_EARLY, type DriverDna, type UpshiftStat } from './shifts';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const gearText = (g: { from: number }) => `${g.from}→${g.from + 1}`;
export const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
export const learnedGears = (d: DriverDna) => d.gears.filter((g) => g.typical != null);
export const levelText = (g: UpshiftStat) => g.level === 'learning' ? `Learning · ${g.n} of ${DNA_EARLY} shifts` : `${g.level === 'solid' ? 'Solid' : 'Early'} · ${g.n} shifts`;

/** One plain headline. A gear is only called the quickest when the lead is bigger than the uncertainty of both. */
export function headline(d: DriverDna): string {
  const g = learnedGears(d).sort((a, b) => a.typical! - b.typical!);
  if (!g.length) return d.upshifts ? 'Learning your upshifts' : 'Starts with your next drive';
  if (g.length === 1) return `Your ${gearText(g[0])} usually takes ${seconds(g[0].typical!)}`;
  return g[1].typical! - g[0].typical! > Math.hypot(g[0].sure!, g[1].sure!) ? `Your ${gearText(g[0])} is your quickest shift` : `Your ${gearText(g[0])} and ${gearText(g[1])} are about equally quick`;
}
export function subline(d: DriverDna): string {
  if (!d.upshifts) return 'ZLink times your upshifts on every connected drive.';
  const left = d.gears.filter((g) => g.level === 'learning').map(gearText);
  const still = !left.length ? '' : left.length === d.gears.length ? ` Each gear needs ${DNA_EARLY}.` : ` ${left.length > 1 ? `${left.slice(0, -1).join(', ')} and ${left[left.length - 1]} are` : `${left[0]} is`} still learning.`;
  return `${plural(d.upshifts, 'clean upshift')} from ${d.drivesWithUpshifts === d.drives ? plural(d.drives, 'drive') : `${d.drivesWithUpshifts} of your ${plural(d.drives, 'drive')}`}.${still}`;
}
export function revMatchText(d: DriverDna): { title: string; body: string } {
  const { car, foot, none, unknown } = d.revMatch, n = car + foot + none + unknown;
  if (!n) return { title: 'No clean downshifts yet', body: 'ZLink checks who raises the revs on each downshift above 25 km/h (16 mph).' };
  if (car > foot) return { title: 'Your Z looks like it\'s doing this one', body: `On ${car} of ${plural(n, 'clean downshift')} the throttle opened while your foot was off the gas. Not scored as your skill, and the AI debrief won't critique it.` };
  if (foot > car) return { title: 'You\'re doing this one', body: `On ${foot} of ${plural(n, 'clean downshift')} the revs came up with your foot on the gas. Not scored yet.` };
  return { title: 'Not clear yet', body: `${plural(n, 'clean downshift')}: ${car} with the throttle opening by itself, ${foot} with your foot on the gas.` };
}
