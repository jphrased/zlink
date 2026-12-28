/**
 * Small pieces of geometry for the Road view. Everything is in local metres (x = east, y = north) around the middle of
 * the drive, except where a name says lat/lon. No imports, so the tests can run it in plain Node.
 */
export type XY = [number, number];

const RAD = Math.PI / 180, EARTH = 6371008.8;

export type Projector = { lat0: number; lon0: number; to: (lon: number, lat: number) => XY; from: (x: number, y: number) => XY };
/** lon/lat <-> metres around one point. Good to about a tenth of a percent over a whole drive. */
export function projector(lat0: number, lon0: number): Projector {
  const m = EARTH * RAD, k = Math.cos(lat0 * RAD) * m;
  return { lat0, lon0, to: (lon, lat) => [(lon - lon0) * k, (lat - lat0) * m], from: (x, y) => [x / k + lon0, y / m + lat0] };
}

/** Web map tiles: lon/lat -> tile numbers with decimals, and back. */
export function tileAt(lon: number, lat: number, z: number): XY {
  const n = 2 ** z;
  return [((lon + 180) / 360) * n, ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * n];
}
export function tileCorner(tx: number, ty: number, z: number): { lon: number; lat: number } {
  const n = 2 ** z;
  return { lon: (tx / n) * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) / RAD };
}

export const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** metres from the start of the line, at each of its points */
export function lineCum(p: XY[]): number[] {
  const c = [0];
  for (let i = 1; i < p.length; i++) c.push(c[i - 1] + dist(p[i - 1], p[i]));
  return c;
}

/** last index whose value is at or below x (values never fall) */
export function lastAt(v: ArrayLike<number>, x: number): number {
  let lo = 0, hi = v.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (v[m] <= x) lo = m; else hi = m - 1; }
  return lo;
}
export function interp(xs: ArrayLike<number>, ys: ArrayLike<number>, x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  const i = lastAt(xs, x), d = xs[i + 1] - xs[i];
  return d > 0 ? ys[i] + ((ys[i + 1] - ys[i]) * (x - xs[i])) / d : ys[i];
}
/** the point `s` metres along a line */
export function along(p: XY[], cum: number[], s: number): XY {
  const i = Math.min(p.length - 2, lastAt(cum, s)), f = clamp((s - cum[i]) / (cum[i + 1] - cum[i] || 1), 0, 1);
  return [p[i][0] + (p[i + 1][0] - p[i][0]) * f, p[i][1] + (p[i + 1][1] - p[i][1]) * f];
}

/** the same line with a point about every `step` metres */
export function resample(p: XY[], step = 1): XY[] {
  const c = lineCum(p), L = c[c.length - 1], n = Math.max(1, Math.round(L / step)), out: XY[] = [];
  for (let i = 0, k = 1; i <= n; i++) {
    const s = (L * i) / n;
    while (k < c.length - 1 && c[k] < s) k++;
    const f = (s - c[k - 1]) / (c[k] - c[k - 1] || 1);
    out.push([p[k - 1][0] + (p[k][0] - p[k - 1][0]) * f, p[k - 1][1] + (p[k][1] - p[k - 1][1]) * f]);
  }
  return out;
}

/** Gaussian smoothing, `sig` in points, with both ends held in place. */
export function gauss(p: XY[], sig: number): XY[] {
  const n = p.length, r = Math.ceil(sig * 3), w: number[] = [];
  let sum = 0;
  for (let k = -r; k <= r; k++) { const v = Math.exp((-k * k) / 2 / sig / sig); w.push(v); sum += v; }
  const mirror = (a: XY, b: XY): XY => [2 * a[0] - b[0], 2 * a[1] - b[1]];
  const at = (i: number) => (i < 0 ? mirror(p[0], p[Math.min(n - 1, -i)]) : i >= n ? mirror(p[n - 1], p[Math.max(0, 2 * (n - 1) - i)]) : p[i]);
  return p.map((_, i) => {
    let x = 0, y = 0;
    for (let k = -r; k <= r; k++) { const q = at(i + k); x += q[0] * w[k + r]; y += q[1] * w[k + r]; }
    return [x / sum, y / sum];
  });
}

/** Turns a map line (straight pieces between points) into real curves, a point a metre. True corners stay corners. */
export function curve(p: XY[], sig = 10, cornerDeg = 32): XY[] {
  const q: XY[] = [p[0]];
  for (let i = 1; i < p.length; i++) if (dist(q[q.length - 1], p[i]) > 0.6 || i === p.length - 1) q.push(p[i]);
  const parts: XY[][] = [[q[0]]];
  for (let i = 1; i < q.length; i++) {
    parts[parts.length - 1].push(q[i]);
    if (i === q.length - 1) break;
    const a = Math.atan2(q[i][1] - q[i - 1][1], q[i][0] - q[i - 1][0]), b = Math.atan2(q[i + 1][1] - q[i][1], q[i + 1][0] - q[i][0]);
    if (Math.abs(turn(a, b)) / RAD > cornerDeg) parts.push([q[i]]);
  }
  const out: XY[] = [];
  for (const s of parts) {
    const r = resample(s, 1), g = r.length > 4 ? gauss(r, Math.min(sig, r.length / 6)) : r;
    for (const x of g) if (!out.length || dist(out[out.length - 1], x) > 0.02) out.push(x);
  }
  return out;
}

/** the angle from a to b, the short way round */
export const turn = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** the line moved sideways, + = to the right of travel */
export function shift(p: XY[], off: number | ((i: number) => number)): XY[] {
  return p.map((c, i) => {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const o = typeof off === 'function' ? off(i) : off;
    return [c[0] + (dy / L) * o, c[1] - (dx / L) * o];
  });
}

/** fewer points, the same shape to within `tol` metres */
export function thin(p: XY[], tol = 0.04): XY[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const todo: [number, number][] = [[0, p.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop()!, dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], L = Math.hypot(dx, dy);
    let far = tol, k = -1;
    for (let i = a + 1; i < b; i++) {
      const d = L > 1e-6 ? Math.abs((p[i][0] - p[a][0]) * dy - (p[i][1] - p[a][1]) * dx) / L : dist(p[i], p[a]);
      if (d > far) { far = d; k = i; }
    }
    if (k > 0) { keep[k] = 1; todo.push([a, k], [k, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

/** the nearest place on a line: how far off it is, metres along the line, and the line's direction there */
export function nearest(p: XY[], cum: number[], q: ArrayLike<number>): { d: number; s: number; dir: number } {
  let best = { d: Infinity, s: 0, dir: 0 };
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i], dx = b[0] - a[0], dy = b[1] - a[1];
    const f = clamp(((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(q[0] - a[0] - dx * f, q[1] - a[1] - dy * f);
    if (d < best.d) best = { d, s: cum[i - 1] + f * (cum[i] - cum[i - 1]), dir: Math.atan2(dy, dx) };
  }
  return best;
}

/** A number 0..1 that is always the same for the same place, so a tree stands still however often it is rebuilt. */
export function rnd(i: number, j = 0, k = 0): number {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
