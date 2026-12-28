/**
 * Builds the scenery around one stretch of the drive as plain arrays of numbers, ready for the graphics card. Runs in a
 * worker (worker.ts), so Studio stays smooth while it works. Metres; in the arrays x = east, y = up, z = south.
 *
 * From the map: where roads, paths, buildings, water and woods are, one-way roads, bridges, and the height of the ground.
 * Filled in with normal values, because the map doesn't have them: road widths and paint, house heights and colours, and
 * every single tree inside a wood.
 */
import { curve, dist, interp, lineCum, rnd, shift, thin, type XY } from './geo';
import { halfOf, type RoadRun } from './drive';
import { groundAt, levelWater, SQUARE, type Dem } from './heights';
import type { Network, RoadEdge } from './network';
import { disc, drape, grow, overlap, polygon, strip, triangles, union, wide, type Tris } from './shapes';
import { COVER, type Area, type Building } from './tiles';

export type MeshKind = 'ground' | 'water' | 'edge' | 'dirt' | 'path' | 'road' | 'white' | 'yellow' | 'deck' | 'wall' | 'wallLit' | 'roof';
/** nor left out = straight up */
export type MeshData = { kind: MeshKind; pos: Float32Array; nor?: Float32Array; col?: Float32Array; uv?: Float32Array; index?: Uint32Array };
/** Trees of one kind in one 100 m square: a 4x4 matrix and a colour each. */
export type TreeChunk = { kind: number; center: [number, number, number]; edge: boolean; matrix: Float32Array; color: Float32Array };
export type World = {
  run: number;
  /** built from here to here, in metres along the lane */
  from: number; to: number;
  /** height of the car's line at every metre from `from` (rounded down) */
  laneH: Float32Array;
  dem: Dem; meshes: MeshData[]; trees: TreeChunk[];
};
export type MapData = { net: Network; buildings: Building[]; areas: Area[] };

/** scenery is built this far ahead of and behind the car, and rebuilt when it gets within REBUILD_M of the end */
export const AHEAD_M = 2600;
export const REBUILD_M = 1100;
const ROADS_M = 260, HOUSES_M = 380, TREES_M = 330, GROUND_M = 760;
export const MARGIN_M = 900;

export const windowOf = (run: RoadRun, at: number) => ({ from: Math.max(0, at - AHEAD_M), to: Math.min(run.lane.length - 1, at + AHEAD_M) });
export function boxOf(run: RoadRun, from: number, to: number) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = Math.floor(from); i <= to; i += 5) { const [x, y] = run.lane[i]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0: x0 - MARGIN_M, y0: y0 - MARGIN_M, x1: x1 + MARGIN_M, y1: y1 + MARGIN_M };
}

const isPath = (e: { cls: string }) => /footway|cycleway|path|pedestrian|steps/.test(e.cls);
const painted = (e: { cls: string }) => /motorway|trunk|primary|secondary|tertiary/.test(e.cls);

/** Metres from the stretch, on 20 m squares: decides what is near enough to draw. */
function awayFrom(center: XY[], dem: Dem) {
  const C = 20, W = (dem.nx - 1) * SQUARE, D = (dem.ny - 1) * SQUARE, nx = Math.ceil(W / C) + 1, ny = Math.ceil(D / C) + 1;
  const far = new Float32Array(nx * ny).fill(1e9), src = new Int32Array(nx * ny).fill(-1);
  let q: number[] = [];
  center.forEach((p, i) => { if (i % 10) return; const k = Math.floor((p[1] - dem.y0) / C) * nx + Math.floor((p[0] - dem.x0) / C); if (far[k] > 0) { far[k] = 0; src[k] = i; q.push(k); } });
  while (q.length) {
    const next: number[] = [];
    for (const k of q) {
      const a = k % nx, b = (k / nx) | 0, p = center[src[k]];
      for (let y = Math.max(0, b - 1); y <= Math.min(ny - 1, b + 1); y++) for (let x = Math.max(0, a - 1); x <= Math.min(nx - 1, a + 1); x++) {
        const d = Math.hypot(dem.x0 + (x + 0.5) * C - p[0], dem.y0 + (y + 0.5) * C - p[1]), n = y * nx + x;
        if (d < far[n] - 0.01 && d < 900) { far[n] = d; src[n] = src[k]; next.push(n); }
      }
    }
    q = next;
  }
  return (x: number, y: number) => { const a = Math.floor((x - dem.x0) / C), b = Math.floor((y - dem.y0) / C); return a < 0 || b < 0 || a >= nx || b >= ny ? 1e9 : far[b * nx + a]; };
}

/** What covers the ground, on 4 m squares. */
function coverOver(dem: Dem, areas: Area[]) {
  const d = 4, nx = Math.ceil(((dem.nx - 1) * SQUARE) / d), ny = Math.ceil(((dem.ny - 1) * SQUARE) / d), a = new Uint8Array(nx * ny);
  const fill = (rings: XY[][], v: number) => {
    let lo = Infinity, hi = -Infinity;
    for (const p of rings[0]) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
    for (let j = Math.max(0, Math.floor((lo - dem.y0) / d)); j <= Math.min(ny - 1, (hi - dem.y0) / d); j++) {
      const y = dem.y0 + (j + 0.5) * d, xs: number[] = [];
      for (const r of rings) for (let i = 0; i < r.length; i++) { const A = r[i], B = r[(i + 1) % r.length]; if (A[1] > y !== B[1] > y) xs.push(A[0] + ((y - A[1]) / (B[1] - A[1])) * (B[0] - A[0])); }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.max(0, Math.ceil((xs[k] - dem.x0) / d - 0.5)); i <= Math.min(nx - 1, Math.floor((xs[k + 1] - dem.x0) / d - 0.5)); i++) a[j * nx + i] = v;
    }
  };
  // later wins: woods and water over neighbourhoods
  for (const v of [COVER.crop, COVER.bare, COVER.town, COVER.shrub, COVER.grass, COVER.wood, COVER.wetland, COVER.park, COVER.water]) for (const x of areas) if (x.cover === v) fill(x.rings, v);
  const index = (x: number, y: number) => { const i = Math.floor((x - dem.x0) / d), j = Math.floor((y - dem.y0) / d); return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; };
  const taken = new Uint8Array(nx * ny);
  return {
    at: (x: number, y: number) => { const k = index(x, y); return k < 0 ? 0 : a[k]; },
    isTaken: (x: number, y: number) => { const k = index(x, y); return k < 0 || !!taken[k]; },
    /** no trees here */
    take: (x: number, y: number, r: number) => {
      const i0 = Math.max(0, Math.floor((x - r - dem.x0) / d)), i1 = Math.min(nx - 1, Math.floor((x + r - dem.x0) / d)), j1 = Math.min(ny - 1, Math.floor((y + r - dem.y0) / d));
      for (let j = Math.max(0, Math.floor((y - r - dem.y0) / d)); j <= j1; j++) taken.fill(1, j * nx + i0, j * nx + i1 + 1);
    },
  };
}

/** Bridge decks run straight from bank to bank: the ground heights are of the water or road below. */
function deckHeights(net: Network, bridges: Set<RoadEdge>, H: (x: number, y: number) => number) {
  const h = new Map<number, number>(), loose: number[] = [];
  for (const e of bridges) for (const n of [e.a, e.b]) {
    if (h.has(n)) continue;
    const node = net.nodes[n];
    h.set(n, H(...node.p));
    if (node.edges.length > 1 && node.edges.every((x) => x.bridge)) loose.push(n); // a joint up in the air
  }
  for (let k = 0; k < 200 && loose.length; k++) for (const n of loose) {
    let sum = 0, w = 0;
    for (const e of net.nodes[n].edges) { const o = e.a === n ? e.b : e.a; sum += (h.get(o) ?? H(...net.nodes[o].p)) / e.len; w += 1 / e.len; }
    h.set(n, sum / w);
  }
  return h;
}

export function buildWorld(map: MapData, run: RoadRun, runIndex: number, at: number, dem: Dem): World {
  const { net } = map, cover = coverOver(dem, map.areas);
  const { from, to } = windowOf(run, at), meshes: MeshData[] = [];
  const c0 = lowest(run.onLane, from), c1 = Math.max(c0 + 1, lowest(run.onLane, to));
  const center = run.center.slice(c0, c1 + 1), legAt = run.legAt.slice(c0, c1 + 1), away = awayFrom(center, dem);
  levelWater(dem, (x, y) => cover.at(x, y) === COVER.water, center);
  const H = groundAt(dem);

  // ---- which roads
  type Line = { e: RoadEdge; p: XY[]; half: number; /** the ends are real ends, not just cut off here */ a: boolean; b: boolean };
  const driven = new Set(legAt.map((k) => run.legs[k].e)), lines: Line[] = [], bridges = new Set<RoadEdge>();
  for (const e of net.edges) {
    if (e.bridge && (driven.has(e) || e.p.some((p) => away(...p) < ROADS_M))) bridges.add(e);
    if (driven.has(e) || e.tunnel) continue;
    const c = curve(e.p, isPath(e) ? 4 : 8);
    for (let i = 0; i < c.length;) { // a long road is only followed while it is near
      while (i < c.length && away(...c[i]) >= ROADS_M) i++;
      let j = i;
      while (j < c.length && away(...c[j]) < ROADS_M + 60) j++;
      if (j - i > 1) lines.push({ e, p: c.slice(i, j), half: halfOf(e), a: i === 0, b: j === c.length });
      i = Math.max(j, i + 1);
    }
  }
  const legs: { e: RoadEdge; w: 1 | -1; i: number; j: number }[] = []; // the driven roads: from..to in `center`
  for (let i = 0; i < center.length;) { let j = i; while (j < center.length - 1 && legAt[j + 1] === legAt[i]) j++; const l = run.legs[legAt[i]]; legs.push({ e: l.e, w: l.w, i, j: Math.min(center.length - 1, j + 1) }); i = j + 1; }

  // ---- bridge decks
  const deckH = deckHeights(net, bridges, H);
  const deckLine = (p: XY[], h0: number, h1: number, half: number) => {
    const c = lineCum(p), L = c[c.length - 1] || 1, l = shift(p, -half), r = shift(p, half);
    return p.map((q, i) => Math.max(h0 + ((h1 - h0) * c[i]) / L, H(...q), H(...l[i]), H(...r[i])));
  };
  const decks: { p: XY[]; h: number[]; half: number; e: RoadEdge }[] = [];
  for (const l of lines) if (l.e.bridge) decks.push({ p: l.p, h: deckLine(l.p, l.a ? deckH.get(l.e.a)! : H(...l.p[0]), l.b ? deckH.get(l.e.b)! : H(...l.p[l.p.length - 1]), l.half), half: l.half, e: l.e });
  const centerH = center.map((p) => H(...p)); // height of the driven line itself
  for (const l of legs) if (l.e.bridge && l.j > l.i) {
    const p = center.slice(l.i, l.j + 1), half = halfOf(l.e), ha = deckH.get(l.w > 0 ? l.e.a : l.e.b)!, hb = deckH.get(l.w > 0 ? l.e.b : l.e.a)!;
    // cut off by the end of the window: start at the right height part of the way across
    const whole = l.e.len, before = l.i === 0 ? Math.max(0, whole - (l.j - l.i)) / whole : 0, h0 = ha + (hb - ha) * before, h1 = l.j === center.length - 1 && !before ? ha + (hb - ha) * Math.min(1, (l.j - l.i) / whole) : hb;
    const h = deckLine(p, h0, h1, half);
    h.forEach((v, k) => { centerH[l.i + k] = v; });
    decks.push({ p, h, half, e: l.e });
  }

  // ---- asphalt
  const onGround = [...legs.filter((l) => !l.e.bridge && l.j > l.i).map((l) => ({ p: center.slice(l.i, l.j + 1), half: halfOf(l.e) })), ...lines.filter((l) => !l.e.bridge && !isPath(l.e) && l.e.cls !== 'track')];
  const base = wide(onGround), junctions = net.nodes.filter((n) => away(...n.p) < ROADS_M + 70 && n.edges.filter((e) => !isPath(e) && e.cls !== 'track').length > 2);
  const kerbs = overlap(grow(grow(base, 5.5), -5.5), union(...junctions.map((n) => disc(n.p, 22)))); // rounded corners where roads meet
  const asphalt = union(base, kerbs), flat: Record<'water' | 'edge' | 'dirt' | 'path' | 'road' | 'white' | 'yellow' | 'deck', number[]> = { water: [], edge: [], dirt: [], path: [], road: [], white: [], yellow: [], deck: [] };
  drape(dem, H, triangles(grow(asphalt, 0.45)), 0.03, flat.edge);
  drape(dem, H, triangles(asphalt), 0.06, flat.road);
  const groundLines = lines.filter((l) => !l.e.bridge);
  drape(dem, H, triangles(wide(groundLines.filter((l) => isPath(l.e))), asphalt), 0.045, flat.path);
  drape(dem, H, triangles(wide(groundLines.filter((l) => l.e.cls === 'track')), asphalt), 0.04, flat.dirt);

  // ---- paint
  const white: Tris = [], yellow: Tris = [], done = new Set<RoadEdge>();
  /** paint stops short of a junction, but runs on where a road only changes its name tag */
  const stop = (e: RoadEdge, node: number) => {
    const others = net.nodes[node].edges.filter((x) => x !== e && !isPath(x) && x.sub !== 'driveway' && x.cls !== 'track'), cross = others.filter((x) => x.name !== e.name || x.cls !== e.cls);
    return cross.length ? Math.max(...cross.map(halfOf)) + 5 : 0;
  };
  const paint = (e: RoadEdge, p: XY[], h: number[] | null, w: number, from0: number, to0: number) => {
    const i0 = Math.round(from0), i1 = Math.round(to0), half = halfOf(e);
    if (i1 - i0 < 4) return;
    const q = p.slice(i0, i1 + 1), hq = h?.slice(i0, i1 + 1);
    const line = (off: number, colour: 'white' | 'yellow', a = 0, b = q.length) => (hq ? ribbon(q.slice(a, b), hq.slice(a, b), off, 0.06, 0.085, flat[colour]) : strip(q.slice(a, b), off, 0.06, colour === 'white' ? white : yellow));
    const dashes = (off: number) => { for (let i = 0; i + 3 < q.length; i += 12) line(off, 'white', i, i + 4); };
    if (e.dir) { line(half - 0.4, e.dir * w > 0 ? 'white' : 'yellow'); line(-(half - 0.4), e.dir * w > 0 ? 'yellow' : 'white'); if (half > 3) dashes(half > 5 ? 1.8 : 0); if (half > 5) dashes(-1.8); }
    else { line(0.14, 'yellow'); line(-0.14, 'yellow'); line(half - 0.35, 'white'); line(-(half - 0.35), 'white'); }
  };
  for (const l of legs) if (painted(l.e) && !done.has(l.e)) {
    done.add(l.e);
    paint(l.e, center, l.e.bridge ? centerH : null, l.w, l.i + (l.i ? stop(l.e, l.w > 0 ? l.e.a : l.e.b) : 0), l.j - (l.j < center.length - 1 ? stop(l.e, l.w > 0 ? l.e.b : l.e.a) : 0));
  }
  for (const l of lines) if (painted(l.e)) paint(l.e, l.p, decks.find((d) => d.p === l.p)?.h ?? null, 1, l.a ? stop(l.e, l.e.a) : 0, l.p.length - 1 - (l.b ? stop(l.e, l.e.b) : 0));
  drape(dem, H, white, 0.075, flat.white);
  drape(dem, H, yellow, 0.075, flat.yellow);

  for (const d of decks) {
    ribbon(d.p, d.h, 0, d.half, 0.065, flat[isPath(d.e) ? 'path' : 'road']);
    for (const side of [-1, 1]) wall(d.p, d.h, side * (d.half + 0.15), -0.9, 0.75, flat.deck);
  }
  const water: Tris = [];
  for (const a of map.areas) if (a.cover === COVER.water && a.rings[0].some((p) => away(...p) < 700)) water.push(...triangles(a.rings.map((r) => polygon(r)[0]), [], true));
  drape(dem, H, water, 0.05, flat.water);
  for (const kind of ['water', 'edge', 'dirt', 'path', 'road', 'white', 'yellow', 'deck'] as const) meshes.push(...inSquares(kind, flat[kind]));

  ground(dem, H, away, cover.at, meshes);
  for (const l of [...onGround, ...decks]) for (let i = 0; i < l.p.length; i += 2) cover.take(...l.p[i], l.half + (l.half > 3 ? 3.2 : 1.5));
  for (const l of groundLines) if (isPath(l.e) || l.e.cls === 'track') for (let i = 0; i < l.p.length; i += 2) cover.take(...l.p[i], l.half + 0.8);
  houses(map.buildings.filter((b) => away(...b.p[0]) < HOUSES_M), H, cover.take, meshes);

  // ---- the car's own line
  const laneH = new Float32Array(Math.floor(to) - Math.floor(from) + 1), bridged = legs.filter((l) => l.e.bridge);
  const cs = run.onLane.subarray(c0, c1 + 1);
  for (let k = 0; k < laneH.length; k++) { const s = Math.floor(from) + k, i = interpIndex(cs, s); laneH[k] = bridged.some((l) => i >= l.i && i <= l.j) ? interp(cs, centerH, s) : H(...run.lane[Math.min(run.lane.length - 1, s)]); }
  if (bridged.length) for (let k = 0, src = laneH.slice(); k < laneH.length; k++) { let a = 0, n = 0; for (let q = Math.max(0, k - 2); q <= Math.min(src.length - 1, k + 2); q++) { a += src[q]; n++; } laneH[k] = a / n; }
  return { run: runIndex, from, to, laneH, dem, meshes, trees: woods(dem, H, away, cover) };
}

const lowest = (v: ArrayLike<number>, x: number) => { let lo = 0, hi = v.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (v[m] < x) lo = m + 1; else hi = m; } return lo; };
const interpIndex = (v: ArrayLike<number>, x: number) => Math.min(v.length - 1, lowest(v, x));

/** a flat band along a line that has its own heights (bridges) */
function ribbon(p: XY[], h: number[], off: number, half: number, up: number, out: number[]) {
  const l = shift(p, off - half), r = shift(p, off + half), keep = corners(p, h);
  for (let n = 1; n < keep.length; n++) {
    const a = keep[n - 1], b = keep[n], v = (q: XY, k: number) => [q[0], h[k] + up, -q[1]];
    out.push(...v(l[a], a), ...v(r[a], a), ...v(r[b], b), ...v(l[a], a), ...v(r[b], b), ...v(l[b], b));
  }
}
function wall(p: XY[], h: number[], off: number, lo: number, hi: number, out: number[]) {
  const s = shift(p, off), keep = corners(p, h);
  for (let n = 1; n < keep.length; n++) {
    const a = keep[n - 1], b = keep[n], v = (k: number, y: number) => [s[k][0], h[k] + y, -s[k][1]];
    out.push(...v(a, lo), ...v(b, lo), ...v(b, hi), ...v(a, lo), ...v(b, hi), ...v(a, hi));
  }
}
/** the points a band needs: where it bends, and every 10 m */
function corners(p: XY[], h: number[]): number[] {
  const bend = new Set(thin(p)), out: number[] = [];
  for (let i = 0; i < p.length; i++) if (i === 0 || i === p.length - 1 || i % 10 === 0 || bend.has(p[i]) || Math.abs(h[i] * 2 - h[i - 1] - h[i + 1]) > 0.02) out.push(i);
  return out;
}

/** in 200 m squares, so the graphics card only draws what is in view */
function inSquares(kind: MeshKind, p: number[]): MeshData[] {
  const bins = new Map<string, number[]>();
  for (let i = 0; i < p.length; i += 9) {
    const k = `${Math.floor(p[i] / 200)},${Math.floor(p[i + 2] / 200)}`;
    let b = bins.get(k);
    if (!b) bins.set(k, (b = []));
    for (let q = 0; q < 9; q++) b.push(p[i + q]);
  }
  return [...bins.values()].map((b) => {
    const pos = new Float32Array(b);
    if (kind !== 'deck') return { kind, pos };
    const nor = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 9) {
      const ax = pos[i + 3] - pos[i], az = pos[i + 5] - pos[i + 2], L = Math.hypot(ax, az) || 1;
      for (let q = 0; q < 9; q += 3) { nor[i + q] = az / L; nor[i + q + 2] = -ax / L; }
    }
    return { kind, pos, nor };
  });
}

const TINT: Record<number, [number, number, number]> = {
  [COVER.grass]: [0.235, 0.218, 0.128], [COVER.wood]: [0.15, 0.125, 0.075], [COVER.town]: [0.215, 0.215, 0.115], [COVER.shrub]: [0.21, 0.195, 0.11], [COVER.crop]: [0.27, 0.235, 0.14],
  [COVER.bare]: [0.36, 0.3, 0.22], [COVER.wetland]: [0.155, 0.145, 0.085], [COVER.park]: [0.18, 0.21, 0.1], [COVER.water]: [0.09, 0.1, 0.1],
};
function ground(dem: Dem, H: (x: number, y: number) => number, away: (x: number, y: number) => number, cover: (x: number, y: number) => number, out: MeshData[]) {
  const CH = 16;
  for (let J = 0; J < dem.ny - 1; J += CH) for (let Q = 0; Q < dem.nx - 1; Q += CH) {
    if (away(dem.x0 + (Q + CH / 2) * SQUARE, dem.y0 + (J + CH / 2) * SQUARE) > GROUND_M) continue;
    const w = Math.min(CH, dem.nx - 1 - Q), h = Math.min(CH, dem.ny - 1 - J), n = (w + 1) * (h + 1), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), index = new Uint32Array(w * h * 6);
    for (let j = 0, k = 0; j <= h; j++) for (let i = 0; i <= w; i++, k += 3) {
      const x = dem.x0 + (Q + i) * SQUARE, y = dem.y0 + (J + j) * SQUARE;
      pos[k] = x; pos[k + 1] = dem.z[(J + j) * dem.nx + Q + i]; pos[k + 2] = -y;
      for (const [u, v] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) { const c = TINT[cover(x + u, y + v)] ?? TINT[0]; for (let q = 0; q < 3; q++) col[k + q] += c[q] / 4; }
      const nx = H(x - 5, y) - H(x + 5, y), nz = H(x, y + 5) - H(x, y - 5), L = Math.hypot(nx, 10, nz);
      nor[k] = nx / L; nor[k + 1] = 10 / L; nor[k + 2] = nz / L;
    }
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++) { const a = j * (w + 1) + i, c = a + w + 1; index.set([a, a + 1, c, a + 1, c + 1, c], k); k += 6; }
    out.push({ kind: 'ground', pos, nor, col, index });
  }
}

/** sRGB hex -> the linear numbers the graphics card wants */
const linear = (hex: number): [number, number, number] => [hex >> 16, (hex >> 8) & 255, hex & 255].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
const SIDING = [0xd8d4c8, 0xb9c0c2, 0xc9bda6, 0x9aa6ac, 0xe4e2dc, 0xa89c8a, 0x8d9a90, 0xcfc9bf].map(linear);
const ROOFS = [0x4a4744, 0x57504a, 0x3d4045, 0x5f564e].map(linear), FLAT_ROOF = linear(0x77756f);

type V3 = [number, number, number];
function houses(list: Building[], H: (x: number, y: number) => number, take: (x: number, y: number, r: number) => void, out: MeshData[]) {
  type Bin = { p: number[]; n: number[]; u: number[]; c: number[] };
  const bins = new Map<string, Record<'wall' | 'wallLit' | 'roof', Bin>>(), empty = (): Bin => ({ p: [], n: [], u: [], c: [] });
  for (const b of list) {
    let P = b.p, A = 0;
    for (let i = 0; i < P.length; i++) { const q = P[(i + 1) % P.length]; A += (P[i][0] * q[1] - q[0] * P[i][1]) / 2; }
    if (A < 0) { P = [...P].reverse(); A = -A; }
    if (A < 12) continue;
    const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    take(cx, cy, Math.max(Math.max(...xs) - cx, Math.max(...ys) - cy) + 3);
    // the same house looks the same however often it is rebuilt
    const seed = Math.round(cx) * 31 + Math.round(cy), base = Math.min(...P.map((p) => H(...p))) - 0.2, house = A < 520;
    let h = b.h ?? (A < 60 ? 2.7 : A < 420 ? (rnd(seed, 1) < 0.6 ? 5.6 : 3.2) : A < 1500 ? 4.8 : 6.5);
    // the tightest box around it gives the roof its direction
    let box = { R: Infinity, c: 1, s: 0, u0: 0, u1: 0, v0: 0, v1: 0 };
    for (let i = 0; i < P.length; i++) {
      const q = P[(i + 1) % P.length], a = Math.atan2(q[1] - P[i][1], q[0] - P[i][0]), c = Math.cos(a), s = Math.sin(a);
      const us = P.map((p) => p[0] * c + p[1] * s), vs = P.map((p) => p[1] * c - p[0] * s), u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
      if ((u1 - u0) * (v1 - v0) < box.R) box = { R: (u1 - u0) * (v1 - v0), c, s, u0, u1, v0, v1 };
    }
    const pitch = house ? Math.min(2.8, Math.min(box.u1 - box.u0, box.v1 - box.v0) * 0.26) : 0;
    if (house && b.h) h = Math.max(2.6, b.h - pitch);
    const key = `${Math.floor(cx / 200)},${Math.floor(cy / 200)}`;
    let bin = bins.get(key);
    if (!bin) bins.set(key, (bin = { wall: empty(), wallLit: empty(), roof: empty() }));
    const w = bin[rnd(seed, 2) < 0.22 ? 'wallLit' : 'wall'], r = bin.roof, side = SIDING[(rnd(seed, 3) * 8) | 0].map((v) => v * 0.92) as V3, top = ROOFS[(rnd(seed, 4) * 4) | 0];
    const put = (o: Bin, pts: V3[], n: V3, uv: [number, number][], c: V3) => pts.forEach((q, i) => { o.p.push(...q); o.n.push(...n); o.u.push(...uv[i]); o.c.push(...c); });
    const quad = (o: Bin, q: V3[], n: V3, uv: [number, number][], c: V3) => put(o, [0, 1, 2, 0, 2, 3].map((i) => q[i]), n, [0, 1, 2, 0, 2, 3].map((i) => uv[i]), c);
    for (let i = 0; i < P.length; i++) {
      const a = P[i], q = P[(i + 1) % P.length], L = dist(a, q);
      if (L < 0.05) continue;
      const windows = L > 2.4 ? Math.round(L / 3.4) : 0, floors = Math.max(1, Math.round(h / 2.9)), u = windows || 0.25;
      quad(w, [[a[0], base, -a[1]], [q[0], base, -q[1]], [q[0], base + h, -q[1]], [a[0], base + h, -a[1]]], [(q[1] - a[1]) / L, 0, (q[0] - a[0]) / L], [[0, 0], [u, 0], [u, floors], [0, floors]], side);
    }
    if (!house) {
      const t = triangles(polygon(P));
      put(r, t.map((q): V3 => [q[0], base + h, -q[1]]), [0, 1, 0], t.map(() => [0, 0]), FLAT_ROOF);
      continue;
    }
    const long = box.u1 - box.u0 >= box.v1 - box.v0, o = 0.45, l0 = (long ? box.u0 : box.v0) - o, l1 = (long ? box.u1 : box.v1) + o, m0 = (long ? box.v0 : box.u0) - o, m1 = (long ? box.v1 : box.u1) + o, mm = (m0 + m1) / 2;
    const hip = rnd(seed, 5) < 0.55 ? Math.min((m1 - m0) / 2, (l1 - l0) * 0.35) : 0, y0 = base + h - 0.08, y1 = base + h + pitch;
    const at = (l: number, m: number, y: number): V3 => { const [u, v] = long ? [l, m] : [m, l]; return [u * box.c - v * box.s, y, -(u * box.s + v * box.c)]; };
    const a = at(l0, m0, y0), b2 = at(l1, m0, y0), c = at(l1, m1, y0), d = at(l0, m1, y0), R0 = at(l0 + hip, mm, y1), R1 = at(l1 - hip, mm, y1), zero: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    quad(r, [a, b2, R1, R0], up(a, b2, R1), zero, top); quad(r, [d, c, R1, R0], up(d, c, R1), zero, top);
    for (const t of [[a, d, R0], [b2, c, R1]] as V3[][]) put(r, t, up(t[0], t[1], t[2]), [[0.02, 0.02], [0.02, 0.02], [0.02, 0.02]], hip ? top : side);
  }
  for (const b of bins.values()) for (const kind of ['wall', 'wallLit', 'roof'] as const) if (b[kind].p.length) out.push({ kind, pos: new Float32Array(b[kind].p), nor: new Float32Array(b[kind].n), uv: new Float32Array(b[kind].u), col: new Float32Array(b[kind].c) });
}
function up(a: V3, b: V3, c: V3): V3 {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], L = (Math.hypot(...n) || 1) * (n[1] < 0 ? -1 : 1);
  return [n[0] / L, n[1] / L, n[2] / L];
}

export const PINE = 0, OAK = 1, BARE = 2, BUSH = 3;
function woods(dem: Dem, H: (x: number, y: number) => number, away: (x: number, y: number) => number, cover: ReturnType<typeof coverOver>): TreeChunk[] {
  const S = 5, chunks = new Map<string, { edge: boolean; list: number[][] }>(); // x, height, y, size, spin, shade
  for (let j = Math.ceil(dem.y0 / S), j1 = (dem.y0 + (dem.ny - 1) * SQUARE) / S; j < j1; j++) for (let i = Math.ceil(dem.x0 / S), i1 = (dem.x0 + (dem.nx - 1) * SQUARE) / S; i < i1; i++) {
    const x = (i + 0.15 + 0.7 * rnd(i, j, 1)) * S, y = (j + 0.15 + 0.7 * rnd(i, j, 2)) * S, d = away(x, y);
    if (d > TREES_M) continue;
    const c = cover.at(x, y);
    if ((c !== COVER.wood && c !== COVER.wetland) || cover.isTaken(x, y) || rnd(i, j, 3) > (d < 60 ? 0.95 : d < 130 ? 0.5 : 0.3)) continue;
    const r = rnd(i, j, 4), kind = c === COVER.wetland ? (r < 0.25 ? PINE : r < 0.45 ? OAK : r < 0.78 ? BARE : BUSH) : r < 0.42 ? PINE : r < 0.56 ? OAK : r < 0.66 ? BARE : BUSH;
    const k = `${kind},${Math.floor(x / 100)},${Math.floor(y / 100)}`;
    let ch = chunks.get(k);
    if (!ch) chunks.set(k, (ch = { edge: false, list: [] }));
    if (d < 60) ch.edge = true;
    ch.list.push([x, H(x, y), y, kind === BUSH ? 0.7 + 0.8 * rnd(i, j, 6) : 0.78 + 0.5 * rnd(i, j, 6), rnd(i, j, 7), rnd(i, j, 8)]);
  }
  return [...chunks].map(([key, { edge, list }]) => {
    const matrix = new Float32Array(list.length * 16), color = new Float32Array(list.length * 3), center: V3 = [0, 0, 0];
    list.forEach(([x, h, y, s, spin, shade], i) => {
      const a = spin * 6.283, w = s * (0.9 + 0.2 * spin), g = 0.62 + 0.3 * shade;
      matrix.set([w * Math.cos(a), 0, -w * Math.sin(a), 0, 0, s, 0, 0, w * Math.sin(a), 0, w * Math.cos(a), 0, x, h - 0.1, -y, 1], i * 16);
      color.set([g, g * 0.95, g * (0.84 + 0.1 * spin)], i * 3);
      center[0] += x / list.length; center[1] += h / list.length; center[2] -= y / list.length;
    });
    return { kind: +key[0], center, edge, matrix, color };
  });
}
