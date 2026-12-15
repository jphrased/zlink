/** Lane geometry with gaps: one polyline per run of readings. Exported for tests. */
export function laneSegments(vals: (number | null)[], width: number, laneH: number, min?: number, max?: number): string[] {
  const fin = vals.filter((v): v is number => v != null && Number.isFinite(v));
  if (!fin.length) return [];
  const lo = min ?? Math.min(...fin), hi = max ?? Math.max(...fin);
  const r = hi - lo || 1, n = vals.length;
  const segs: string[] = []; let cur: string[] = [];
  vals.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) { if (cur.length) segs.push(cur.join(' ')); cur = []; return; }
    cur.push(`${((i / Math.max(1, n - 1)) * width).toFixed(1)},${(laneH - 4 - ((Math.max(lo, Math.min(hi, v)) - lo) / r) * (laneH - 14)).toFixed(1)}`);
  });
  if (cur.length) segs.push(cur.join(' '));
  return segs;
}
