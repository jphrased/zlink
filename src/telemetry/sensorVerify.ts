/**
 * Data → Verify Sensors: pair a ZLink reading with what the car's own gauge shows at the same moment.
 * Until a channel has a passing check, ZLink keeps its alerts for that channel off (the Pressure
 * Response Watchdog needs a verified oil-pressure slot), because a wrong formula would cry wolf.
 * Tolerances are ZLink's own: the factory gauges are display-rounded and lag the ECU slightly.
 */
export type VerifyItem = { key: string; label: string; unit: string; gauge: string; tol: number; tolPct?: number; gates: string | null };

export const VERIFY_ITEMS: VerifyItem[] = [
  { key: 'boost', label: 'Boost', unit: 'psi', gauge: 'Boost gauge (center cluster, top)', tol: 1.5, gates: 'Boost taper and spool drift notes' },
  { key: 'turboSpd', label: 'Turbo speed', unit: 'k rpm', gauge: 'Turbo speed gauge (center cluster, middle)', tol: 5, tolPct: 5, gates: 'Turbo speed tile' },
  { key: 'voltage', label: 'Battery voltage', unit: 'V', gauge: 'Voltmeter (center cluster, bottom)', tol: 0.3, gates: 'Low battery and parked checks' },
  { key: 'oil', label: 'Oil temperature', unit: '°F', gauge: 'Oil temp (instrument cluster menu)', tol: 5, gates: 'Warm-up advisory and oil-hot warning' },
  { key: 'oilPress', label: 'Oil pressure', unit: 'psi', gauge: 'Oil pressure (instrument cluster menu, if shown)', tol: 5, tolPct: 10, gates: 'Pressure Response Watchdog alerts' },
];

/** match = within the larger of the absolute tolerance and the percentage tolerance. */
export function verdict(item: VerifyItem, zlink: number | null, gauge: number | null): 'match' | 'off' | null {
  if (zlink == null || gauge == null || !isFinite(zlink) || !isFinite(gauge)) return null;
  const tol = Math.max(item.tol, item.tolPct ? (Math.abs(gauge) * item.tolPct) / 100 : 0);
  return Math.abs(zlink - gauge) <= tol ? 'match' : 'off';
}

/** A channel is verified when its most recent check on the real car matched. Checks made in the demo drive don't count. */
export function verifiedSet(checks: { at: number; channel: string; verdict: 'match' | 'off' | null; source?: string }[]): Set<string> {
  const latest = new Map<string, 'match' | 'off' | null>();
  for (const c of [...checks].sort((a, b) => b.at - a.at)) if (c.source !== 'sim' && !latest.has(c.channel)) latest.set(c.channel, c.verdict);
  return new Set([...latest].filter(([, v]) => v === 'match').map(([k]) => k));
}
