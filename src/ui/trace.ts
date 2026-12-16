import type { Sample } from '../telemetry/types';

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Points of one series over the last 60 s; null breaks the line (a gap when samples are missing or > 1.5 s apart). */
export function traceSeries(hist: Sample[], now: number, get: (s: Sample) => number | null | undefined, lo: number, hi: number, w: number, h: number): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let prevT: number | null = null;
  for (const s of hist) {
    const v = get(s);
    const x = w * (1 - (now - s.t) / 60000);
    if (x < 0) continue;
    const gap = prevT != null && s.t - prevT > 1500;
    if (v == null || !isFinite(v) || gap) { if (cur.length > 1) out.push(cur.join(' ')); cur = []; }
    if (v != null && isFinite(v)) cur.push(`${x.toFixed(1)},${(h - clamp01((v - lo) / (hi - lo)) * h).toFixed(1)}`);
    prevT = s.t;
  }
  if (cur.length > 1) out.push(cur.join(' '));
  return out;
}

