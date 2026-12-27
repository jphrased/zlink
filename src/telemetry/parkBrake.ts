/**
 * When to read the parking brake. It sits at another computer (the meter, on a 370Z), so each read costs the adapter about
 * ten commands to switch over and back. It only matters while the car stands still, so it is only asked then, and never
 * when rpm has to be quick: on the gas, clutch in, or in Drag mode.
 */
export const PARK_EVERY_MS = 5000;
export type ParkGate = { speed: number | undefined; rpm: number | undefined; throttle: number; clutchIn: boolean; drag: boolean; ecuSilent: boolean };
/** read: ask now · keep: leave the last reading · drop: moving or no longer known, so show nothing rather than an old state */
export function parkRead(g: ParkGate, sinceMs: number): 'read' | 'keep' | 'drop' {
  if (g.ecuSilent || g.speed !== 0) return 'drop';
  if (g.drag || g.clutchIn || g.throttle > 3 || (g.rpm ?? 0) > 2000 || sinceMs < PARK_EVERY_MS) return 'keep';
  return 'read';
}
