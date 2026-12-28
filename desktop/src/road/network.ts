/**
 * Loose map lines -> a road network: which roads meet, and where. The tiles only carry drawn lines, cut at every tile
 * edge, so the joints have to be found again: a line that ends on another line joins it, and two lines that cross on
 * the same level cross in real life too (a bridge over a road is on another level, so it doesn't).
 */
import { dist, lineCum, nearest, turn, type XY } from './geo';

export type MapLine = {
  p: XY[];
  /** motorway, primary, …, residential, service, track, footway, … */
  cls: string;
  /** driveway, parking_aisle, alley, link, … or '' */
  sub: string;
  /** one way: 1 along the line, -1 against it, 0 both ways */
  dir: number;
  layer: number; bridge: boolean; tunnel: boolean;
};
export type MapName = { name: string; p: XY[] };
export type RoadEdge = MapLine & { i: number; name: string | null; /** node at the start and at the end */ a: number; b: number; cum: number[]; len: number; /** a car can use it */ drive: boolean };
export type RoadNode = { p: XY; edges: RoadEdge[] };
export type Network = { edges: RoadEdge[]; nodes: RoadNode[] };

const DRIVABLE = /^(motorway|trunk|primary|secondary|tertiary|residential|service|busway|unclassified|living_street)$/;
/** the tiles round every point to about half a metre */
const TOUCH_M = 1.6;
const CELL = 50;

/** things by the 50 m squares they pass through */
class Grid<V> {
  private cells = new Map<string, Set<V>>();
  private keys(x0: number, y0: number, x1: number, y1: number) {
    const out: string[] = [];
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) out.push(`${i},${j}`);
    return out;
  }
  add(a: XY, b: XY, v: V) {
    for (const k of this.keys(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]))) { let c = this.cells.get(k); if (!c) this.cells.set(k, (c = new Set())); c.add(v); }
  }
  near(a: XY, b: XY, r: number): Set<V> {
    const out = new Set<V>();
    for (const k of this.keys(Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r)) for (const v of this.cells.get(k) ?? []) out.add(v);
    return out;
  }
}
type Seg = { line: number; k: number };

export function makeNetwork(raw: MapLine[], names: MapName[] = []): Network {
  const lines = raw.map((l) => ({ ...l, p: l.p.filter((q, i) => !i || dist(q, l.p[i - 1]) > 0.05) })).filter((l) => l.p.length > 1);
  const cums = lines.map((l) => lineCum(l.p)), grid = new Grid<Seg>();
  lines.forEach((l, line) => { for (let k = 1; k < l.p.length; k++) grid.add(l.p[k - 1], l.p[k], { line, k }); });

  // where each line has to be cut: metres along it
  const cuts = cums.map((c) => new Set([0, c[c.length - 1]]));
  const level = (l: MapLine) => l.layer * 4 + (l.bridge ? 1 : 0) + (l.tunnel ? 2 : 0);
  const onGround = (l: MapLine) => !l.bridge && !l.tunnel;
  lines.forEach((l, i) => {
    for (const end of [l.p[0], l.p[l.p.length - 1]]) for (const s of grid.near(end, end, TOUCH_M)) {
      if (s.line === i) continue;
      const o = lines[s.line], a = o.p[s.k - 1], b = o.p[s.k], hit = nearest([a, b], [0, dist(a, b)], end);
      // the end of a bridge meets the road on the ground; passing over it does not
      if (hit.d < TOUCH_M && (level(l) === level(o) || onEnd(o.p, end) || (onGround(l) && onGround(o)))) cuts[s.line].add(cums[s.line][s.k - 1] + hit.s);
    }
    for (let k = 1; k < l.p.length; k++) for (const s of grid.near(l.p[k - 1], l.p[k], 0)) {
      if (s.line <= i || level(l) !== level(lines[s.line])) continue;
      const x = cross(l.p[k - 1], l.p[k], lines[s.line].p[s.k - 1], lines[s.line].p[s.k]);
      if (x) { cuts[i].add(cums[i][k - 1] + x[0]); cuts[s.line].add(cums[s.line][s.k - 1] + x[1]); }
    }
  });

  // cut, and give ends that touch one node
  const nodes: RoadNode[] = [], nodeGrid = new Grid<number>();
  const nodeAt = (p: XY) => {
    let best = -1, d = TOUCH_M;
    for (const n of nodeGrid.near(p, p, TOUCH_M)) { const e = dist(nodes[n].p, p); if (e < d) { d = e; best = n; } }
    if (best < 0) { best = nodes.length; nodes.push({ p, edges: [] }); nodeGrid.add(p, p, best); }
    return best;
  };
  let parts: { l: MapLine; p: XY[]; a: number; b: number }[] = [];
  lines.forEach((l, i) => {
    const c = cums[i], at: number[] = [];
    for (const s of [...cuts[i]].sort((x, y) => x - y)) if (!at.length || s - at[at.length - 1] > 0.8) at.push(s); else if (s === c[c.length - 1]) at[at.length - 1] = at.length > 1 ? s : at[at.length - 1];
    for (let k = 1; k < at.length; k++) {
      const p = piece(l.p, c, at[k - 1], at[k]), a = nodeAt(p[0]), b = nodeAt(p[p.length - 1]);
      if (a === b && lineCum(p).at(-1)! < 6) continue;
      p[0] = nodes[a].p; p[p.length - 1] = nodes[b].p;
      parts.push({ l, p, a, b });
    }
  });

  // names come as separate lines on top of the roads
  const nameGrid = new Grid<Seg>();
  names.forEach((l, line) => { for (let k = 1; k < l.p.length; k++) nameGrid.add(l.p[k - 1], l.p[k], { line, k }); });
  const nameOf = (p: XY[]) => {
    const c = lineCum(p), mid = piece(p, c, c[c.length - 1] * 0.45, c[c.length - 1] * 0.55), q = mid[0], way = Math.atan2(mid[mid.length - 1][1] - q[1], mid[mid.length - 1][0] - q[0]);
    let best: string | null = null, d = 4;
    for (const s of nameGrid.near(q, q, 4)) {
      const a = names[s.line].p[s.k - 1], b = names[s.line].p[s.k], hit = nearest([a, b], [0, dist(a, b)], q);
      if (hit.d < d && Math.abs(Math.sin(turn(way, hit.dir))) < 0.4) { d = hit.d; best = names[s.line].name; }
    }
    return best;
  };

  parts = joined(parts.map((x) => ({ ...x, name: nameOf(x.p) })), nodes);
  const edges = (parts as (typeof parts[number] & { name: string | null })[]).map(({ l, p, a, b, name }, i): RoadEdge => {
    const cum = lineCum(p);
    return { ...l, p, i, a, b, name, cum, len: cum[cum.length - 1], drive: DRIVABLE.test(l.cls) };
  });
  for (const n of nodes) n.edges = [];
  for (const e of edges) { nodes[e.a].edges.push(e); if (e.b !== e.a) nodes[e.b].edges.push(e); }
  return { edges, nodes };
}

const onEnd = (p: XY[], q: XY) => dist(p[0], q) < TOUCH_M || dist(p[p.length - 1], q) < TOUCH_M;

/** where two pieces cross: metres along each, or null */
function cross(a: XY, b: XY, c: XY, d: XY): [number, number] | null {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], det = rx * sy - ry * sx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / det, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / det;
  return t < 0 || t > 1 || u < 0 || u > 1 ? null : [t * Math.hypot(rx, ry), u * Math.hypot(sx, sy)];
}

function piece(p: XY[], c: number[], from: number, to: number): XY[] {
  const at = (s: number): XY => { let i = 1; while (i < c.length - 1 && c[i] < s) i++; const f = Math.max(0, Math.min(1, (s - c[i - 1]) / (c[i] - c[i - 1] || 1))); return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f]; };
  return [at(from), ...p.filter((_, i) => c[i] > from + 0.01 && c[i] < to - 0.01), at(to)];
}

/** Puts back together what was only cut by a tile edge (or by the map's own bookkeeping): same road, nothing else meets there. */
function joined<P extends { l: MapLine; p: XY[]; a: number; b: number; name: string | null }>(parts: P[], nodes: RoadNode[]): P[] {
  const at: Set<P>[] = nodes.map(() => new Set());
  for (const x of parts) { at[x.a].add(x); at[x.b].add(x); }
  const all = new Set(parts), flip = (x: P): P => ({ ...x, p: [...x.p].reverse(), a: x.b, b: x.a, l: { ...x.l, dir: -x.l.dir } });
  for (let n = 0; n < nodes.length; n++) {
    if (at[n].size !== 2) continue;
    const [x, y] = [...at[n]];
    if (x.a === x.b || y.a === y.b || x.name !== y.name) continue;
    const s = x.b === n ? x : flip(x), t = y.a === n ? y : flip(y);
    if (s.l.cls !== t.l.cls || s.l.sub !== t.l.sub || s.l.dir !== t.l.dir || s.l.bridge !== t.l.bridge || s.l.tunnel !== t.l.tunnel || s.l.layer !== t.l.layer) continue;
    const m: P = { ...s, p: [...s.p, ...t.p.slice(1)], b: t.b };
    for (const o of [x, y]) { all.delete(o); at[o.a].delete(o); at[o.b].delete(o); }
    all.add(m); at[m.a].add(m); at[m.b].add(m);
  }
  return [...all];
}
