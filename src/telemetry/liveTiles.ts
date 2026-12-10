/** Live screen vitals grid: 6 tiles, built-ins plus channels you promote from the Data tab. */
export const BUILTIN_TILES = ['oil', 'coolant', 'cat', 'timing', 'battery', 'push'] as const;
const DROP_ORDER = ['push', 'timing', 'cat', 'battery', 'coolant', 'oil']; // first to give way to a promoted channel
export const MAX_TILES = 6;

export function promoteTile(tiles: string[], key: string): string[] {
  if (tiles.includes(key)) return tiles;
  let next = [...tiles];
  if (next.length >= MAX_TILES) {
    const drop = DROP_ORDER.find((k) => next.includes(k)) ?? next[next.length - 1];
    next = next.filter((k) => k !== drop);
  }
  return [...next, key];
}

export function demoteTile(tiles: string[], key: string): string[] {
  const next = tiles.filter((k) => k !== key);
  const back = BUILTIN_TILES.find((k) => !next.includes(k));
  if (back && next.length < MAX_TILES) next.splice(BUILTIN_TILES.indexOf(back), 0, back);
  return next.slice(0, MAX_TILES);
}
