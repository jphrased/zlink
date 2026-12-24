/**
 * Rolling statistics without history. `Welford` is the classic online mean / variance. `MatchedStat` extends it
 * with online covariances against the trip's conditions, so it can answer "what should this read on a day like
 * today, and how sure are we?" from a few dozen numbers per PID + regime.
 */
export type Welford = { n: number; mean: number; m2: number; min: number; max: number };
export const welford = (): Welford => ({ n: 0, mean: 0, m2: 0, min: Infinity, max: -Infinity });
export function push(w: Welford, x: number): void {
  w.n++;
  const d = x - w.mean;
  w.mean += d / w.n;
  w.m2 += d * (x - w.mean);
  if (x < w.min) w.min = x;
  if (x > w.max) w.max = x;
}
export const sd = (w: Pick<Welford, 'n' | 'm2'>): number | null => (w.n > 1 ? Math.sqrt(Math.max(0, w.m2) / (w.n - 1)) : null);

export type MatchedStat = {
  n: number; mean: number; m2: number;
  /** condition means, whether each was ever known, their co-moments and co-moments with y */
  x: number[]; known: number[]; xx: number[][]; xy: number[];
};
export const matched = (k: number): MatchedStat => ({ n: 0, mean: 0, m2: 0, x: Array(k).fill(0), known: Array(k).fill(0), xx: Array.from({ length: k }, () => Array(k).fill(0)), xy: Array(k).fill(0) });

/** An unknown condition counts as "average", so it neither helps nor hurts. */
const fill = (s: MatchedStat, x: (number | null)[]) => x.map((v, i) => (v != null && Number.isFinite(v) ? v : s.x[i]));

/** Returns a new state; the old one is untouched. */
export function pushMatched(s: MatchedStat, y: number, cond: (number | null)[]): MatchedStat {
  const x0 = [...s.x], known = [...s.known];
  // first real value of a condition: earlier trips had it unknown, so they sit at that value (no slope information)
  cond.forEach((v, i) => { if (v != null && !known[i]) { x0[i] = v; known[i] = 1; } });
  const base = { ...s, x: x0 };
  const xv = fill(base, cond), n = s.n + 1;
  const dy = y - s.mean, mean = s.mean + dy / n;
  const dx = xv.map((v, i) => v - x0[i]);
  const x = x0.map((m, i) => m + dx[i] / n);
  return {
    n, mean, m2: s.m2 + dy * (y - mean), x, known,
    xx: s.xx.map((row, i) => row.map((c, j) => c + dx[i] * (xv[j] - x[j]))),
    xy: s.xy.map((c, i) => c + dx[i] * (y - mean)),
  };
}

/** Solve A·X = B for a small symmetric positive-definite A (Gauss-Jordan). */
function solve(A: number[][], B: number[][]): number[][] {
  const n = A.length, M = A.map((r, i) => [...r, ...B[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    const d = M[i][i];
    for (let c = i; c < M[i].length; c++) M[i][c] /= d;
    for (let r = 0; r < n; r++) if (r !== i && M[r][i]) { const f = M[r][i]; for (let c = i; c < M[r].length; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((r) => r.slice(n));
}

/** Weight of "no effect" before there is data; small, so a real slope is picked up within a few trips. */
const RIDGE = 0.05;
export type Expectation = { expected: number; sd: number; slopes: number[] };
/**
 * Expected value under these conditions, and the σ to judge today's value with. σ grows when the baseline is
 * young and when today is unlike anything driven so far (first freezing day, first trip at altitude), so
 * unfamiliar weather on its own can't look like a fault.
 */
export function expectAt(s: MatchedStat, cond: (number | null)[], scale: number[], floor: number): Expectation | null {
  if (s.n < 3) return null;
  const k = s.x.length;
  let beta: number[] = [], lev = 0, rss = s.m2, used = 0;
  const x = cond.map((v, i) => (v != null && Number.isFinite(v) ? v - (s.known[i] ? s.x[i] : v) : 0));
  if (k) {
    const A = s.xx.map((r, i) => r.map((c, j) => c + (i === j ? RIDGE * scale[i] ** 2 : 0)));
    const sol = solve(A, s.xx.map((r, i) => [s.xy[i], x[i], ...r]));
    beta = sol.map((r) => r[0]);
    lev = sol.reduce((a, r, i) => a + r[1] * x[i], 0);
    used = sol.reduce((a, r, i) => a + r[2 + i], 0); // effective number of fitted slopes
    rss = Math.max(0, s.m2 - 2 * beta.reduce((a, b, i) => a + b * s.xy[i], 0) + beta.reduce((a, b, i) => a + b * s.xx[i].reduce((q, c, j) => q + c * beta[j], 0), 0));
  }
  const df = Math.max(1, s.n - 1 - used);
  const small = df > 2.5 ? df / (df - 2) : 5; // few trips: wider, like a t-distribution
  const v = Math.max(rss / df, floor ** 2) * (1 + 1 / s.n + lev) * small;
  return { expected: s.mean + beta.reduce((a, b, i) => a + b * x[i], 0), sd: Math.sqrt(v), slopes: beta };
}
