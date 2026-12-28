/** Flat shapes for the Road view: roads grown from lines, joined, cut into triangles and laid on the ground. */
import ClipperLib, { type Paths, type PolyNode } from 'clipper-lib';
import earcut from 'earcut';
import { SQUARE, type Dem } from './heights';
import { shift, thin, type XY } from './geo';

const { Clipper, ClipperOffset, PolyTree, ClipType, PolyType, PolyFillType, JoinType, EndType } = ClipperLib;
/** clipper works in whole numbers: centimetres */
const CM = 100;
const toPath = (p: XY[]) => p.map((c) => ({ X: Math.round(c[0] * CM), Y: Math.round(c[1] * CM) }));

export type Flat = Paths;
/** triangles as points, three by three */
export type Tris = XY[];

function combine(a: Paths, b: Paths, type: number): Paths {
  const c = new Clipper(), out: Paths = [];
  c.AddPaths(a, PolyType.ptSubject, true);
  if (b.length) c.AddPaths(b, PolyType.ptClip, true);
  c.Execute(type, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return Clipper.CleanPolygons(out, 3).filter((p) => p.length > 2);
}
export const union = (...a: Flat[]) => combine(a.flat(), [], ClipType.ctUnion);
export const overlap = (a: Flat, b: Flat) => (b.length ? combine(a, b, ClipType.ctIntersection) : []);

/** lines with a half width -> one joined area */
export function wide(lines: { p: XY[]; half: number }[]): Flat {
  const all: Paths = [];
  for (const l of lines) {
    const o = new ClipperOffset(2, 0.05 * CM), out: Paths = [];
    o.AddPath(toPath(thin(l.p)), JoinType.jtRound, EndType.etOpenRound);
    o.Execute(out, l.half * CM);
    all.push(...out);
  }
  return union(all);
}
/** grown (or shrunk) by `d` metres */
export function grow(a: Flat, d: number): Flat {
  const o = new ClipperOffset(2, 0.08 * CM), out: Paths = [];
  o.AddPaths(Clipper.CleanPolygons(a, 4), JoinType.jtRound, EndType.etClosedPolygon);
  o.Execute(out, d * CM);
  return out;
}
export const disc = ([x, y]: XY, r: number): Flat => [toPath(Array.from({ length: 24 }, (_, i): XY => [x + Math.cos((i / 12) * Math.PI) * r, y + Math.sin((i / 12) * Math.PI) * r]))];
export const polygon = (ring: XY[]): Flat => [toPath(ring)];

/** `a` without `not`, as triangles */
export function triangles(a: Flat, not: Flat = [], evenOdd = false): Tris {
  const c = new Clipper(), tree = new PolyTree(), out: Tris = [], fill = evenOdd ? PolyFillType.pftEvenOdd : PolyFillType.pftNonZero;
  c.AddPaths(a, PolyType.ptSubject, true);
  if (not.length) c.AddPaths(not, PolyType.ptClip, true);
  c.Execute(not.length ? ClipType.ctDifference : ClipType.ctUnion, tree, fill, PolyFillType.pftNonZero);
  const walk = (n: PolyNode) => {
    for (const o of n.Childs()) {
      const pts: XY[] = o.Contour().map((q) => [q.X / CM, q.Y / CM]), holes: number[] = [];
      for (const h of o.Childs()) { holes.push(pts.length); for (const q of h.Contour()) pts.push([q.X / CM, q.Y / CM]); walk(h); }
      for (const k of earcut(pts.flat(), holes)) out.push(pts[k]);
    }
  };
  walk(tree);
  return out;
}
/** a painted line: a thin strip `off` metres to the right of `p` */
export function strip(p: XY[], off: number, half: number, out: Tris) {
  const q = thin(off ? shift(p, off) : p), l = shift(q, -half), r = shift(q, half);
  for (let i = 1; i < q.length; i++) out.push(l[i - 1], r[i - 1], r[i], l[i - 1], r[i], l[i]);
}

/** the part of a polygon where f >= 0 */
function half(poly: XY[], f: (p: XY) => number): XY[] {
  const out: XY[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

/** Lays flat triangles on the ground: cut along the ground's own triangles, then lifted by `up`. Appends x, height, -y. */
export function drape(dem: Dem, H: (x: number, y: number) => number, tris: Tris, up: number, out: number[]) {
  const { x0, y0 } = dem, d = SQUARE;
  const emit = (poly: XY[]) => { for (let i = 1; i + 1 < poly.length; i++) for (const v of [poly[0], poly[i], poly[i + 1]]) out.push(v[0], H(v[0], v[1]) + up, -v[1]); };
  for (let t = 0; t < tris.length; t += 3) {
    let T: XY[] = [tris[t], tris[t + 1], tris[t + 2]];
    const area = (T[1][0] - T[0][0]) * (T[2][1] - T[0][1]) - (T[2][0] - T[0][0]) * (T[1][1] - T[0][1]);
    if (Math.abs(area) < 1e-5) continue;
    if (area < 0) T = [T[0], T[2], T[1]];
    const xs = T.map((p) => p[0]), i0 = Math.floor((Math.min(...xs) - x0) / d), i1 = Math.floor((Math.max(...xs) - x0 - 1e-6) / d);
    for (let i = i0; i <= i1; i++) {
      const X = x0 + i * d, c = i0 === i1 ? T : half(half(T, (p) => p[0] - X), (p) => X + d - p[0]);
      if (c.length < 3) continue;
      const ys = c.map((p) => p[1]), j0 = Math.floor((Math.min(...ys) - y0) / d), j1 = Math.floor((Math.max(...ys) - y0 - 1e-6) / d);
      for (let j = j0; j <= j1; j++) {
        const Y = y0 + j * d, q = j0 === j1 ? c : half(half(c, (p) => p[1] - Y), (p) => Y + d - p[1]);
        if (q.length < 3) continue;
        const f = (p: XY) => d - (p[0] - X) - (p[1] - Y), lo = half(q, f), hi = half(q, (p) => -f(p));
        if (lo.length > 2) emit(lo);
        if (hi.length > 2) emit(hi);
      }
    }
  }
}
