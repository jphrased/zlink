/** Wording for the Driver DNA card and page. Says what was measured, and what is still being learned. */
import { DNA_EARLY, DNA_MIN_DRIVES, type DriverDna, type HandlingStat, type UpshiftStat } from './shifts';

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

// ---- braking and corners ----
export const gees = (g: number) => `${g.toFixed(2)} g`;
const what = (d: DriverDna, x: HandlingStat) => (x === d.braking ? 'slowdown' : 'corner');
/** How far along, or how much a number rests on. */
export function handlingLevel(d: DriverDna, x: HandlingStat): string {
  if (x.level !== 'learning') return `${x.level === 'solid' ? 'Solid' : 'Early'} · ${plural(x.n, what(d, x))}`;
  // whichever is still short; both when neither is there yet
  const need = [...(x.n < DNA_EARLY ? [`${x.n} of ${DNA_EARLY} ${what(d, x)}s`] : []), ...(x.drives < DNA_MIN_DRIVES ? [`${x.drives} of ${DNA_MIN_DRIVES} drives`] : [])];
  return `Learning · ${need.join(', ')}`;
}
/** The card's one line. Empty until there is something to say. */
export function handlingLine(d: DriverDna): string {
  if (!d.braking.n && !d.corners.n) return '';
  const one = (name: string, x: HandlingStat) => (x.typical == null ? `${name} still learning` : `${name} usually peak${name === 'Braking' ? 's' : ''} at ${gees(x.typical)}`);
  return `${one('Braking', d.braking)} · ${one('Corners', d.corners)}`;
}
export function brakingText(d: DriverDna): string {
  const { typical, tail, tailSure } = d.braking;
  if (typical == null || tail == null) return '';
  const pct = Math.round(tail * 100);
  // where a slowdown is said to begin moves this by about 3 points on real drives, so nothing under 5 is called a habit
  if (Math.abs(tail - 0.5) <= Math.max(0.05, tailSure!)) return 'You spread it evenly from start to finish.';
  return tail > 0.5 ? `You build up: about ${pct}% of the slowing comes in the second half.` : `You brake early: about ${100 - pct}% of the slowing comes in the first half.`;
}
export function corneringText(d: DriverDna): string {
  const c = d.corners;
  if (c.typical != null) return `${c.steady} of ${c.n} were one steady arc. In the rest the side force eased and built up again, from the steering or from the road itself.`;
  return c.usable < d.drives ? 'Only drives from December 25, 2026 on count. Before that, ZLink recorded cornering G wrong.' : '';
}
