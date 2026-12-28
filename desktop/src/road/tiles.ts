/**
 * Reads the street map's own tiles (OpenFreeMap, OpenStreetMap data) into plain shapes in local metres.
 * The map is already loaded by Studio's route map; the Road view asks the same service for the same area.
 */
import { classifyRings, VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { tileCorner, type Projector, type XY } from './geo';
import type { MapLine, MapName } from './network';

export const MAP_ZOOM = 14;

/** what covers the ground */
export const COVER = { grass: 0, wood: 1, town: 2, shrub: 3, crop: 4, bare: 5, wetland: 6, park: 7, water: 9 } as const;
export type Building = { /** null = the map has no height for it */ h: number | null; p: XY[] };
export type Area = { cover: number; rings: XY[][] };
export type TileData = { lines: MapLine[]; names: MapName[]; buildings: Building[]; areas: Area[] };

/** the height the tiles give every building nobody measured */
const NO_HEIGHT = 5;

function roadLine(p: Record<string, unknown>): Omit<MapLine, 'p'> | null {
  const cls = String(p.class ?? ''), sub = String(p.subclass ?? ''), service = String(p.service ?? '');
  if (/rail|transit|ferry|aerialway|construction|raceway|pier/.test(cls)) return null;
  const kind = cls === 'minor' ? 'residential' : cls === 'path' ? (/cycleway|footway|pedestrian|steps/.test(sub) ? sub : 'path') : cls;
  return {
    cls: kind, sub: service || (p.ramp ? 'link' : ''),
    dir: Number(p.oneway ?? 0), layer: Number(p.layer ?? 0),
    bridge: p.brunnel === 'bridge', tunnel: p.brunnel === 'tunnel',
  };
}
function coverOf(layer: string, p: Record<string, unknown>): number | null {
  const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
  if (layer === 'water') return p.brunnel === 'tunnel' ? null : COVER.water;
  if (layer === 'landuse') {
    if (/residential|suburb|neighbourhood|quarter|commercial|retail|industrial|school|college|university|kindergarten|hospital/.test(cls)) return COVER.town;
    return /pitch|playground|stadium|track|cemetery/.test(cls) ? COVER.park : null;
  }
  if (cls === 'wood') return COVER.wood;
  if (cls === 'wetland') return COVER.wetland;
  if (cls === 'farmland') return COVER.crop;
  if (cls === 'rock' || cls === 'sand') return COVER.bare;
  if (/scrub|heath/.test(sub)) return COVER.shrub;
  if (/park|golf|recreation|village_green|garden/.test(sub)) return COVER.park;
  return cls === 'grass' ? COVER.grass : null;
}

/** Keeps the part of a line inside the tile: tiles overlap a little, so every road would otherwise come twice. */
function clipLine(p: XY[], size: number): XY[][] {
  const out: XY[][] = [];
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1], dx = p[i][0] - ax, dy = p[i][1] - ay;
    let lo = 0, hi = 1;
    for (const [d, from] of [[dx, ax], [dy, ay]]) {
      if (!d) { if (from < 0 || from > size) hi = -1; continue; }
      const a = -from / d, b = (size - from) / d;
      lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
    }
    if (hi <= lo) continue;
    const a: XY = [ax + dx * lo, ay + dy * lo], b: XY = [ax + dx * hi, ay + dy * hi], last = out[out.length - 1]?.at(-1);
    if (last && last[0] === a[0] && last[1] === a[1]) out[out.length - 1].push(b); else out.push([a, b]);
  }
  return out;
}

export function readTile(bytes: Uint8Array, x: number, y: number, proj: Projector): TileData {
  const vt = new VectorTile(new Pbf(bytes)), out: TileData = { lines: [], names: [], buildings: [], areas: [] };
  const each = (name: string, fn: (props: Record<string, unknown>, rings: { x: number; y: number }[][], extent: number, type: number) => void) => {
    const l = vt.layers[name];
    if (l) for (let i = 0; i < l.length; i++) { const f = l.feature(i); fn(f.properties, f.loadGeometry(), l.extent, f.type); }
  };
  const metres = (px: number, py: number, extent: number): XY => { const c = tileCorner(x + px / extent, y + py / extent, MAP_ZOOM); return proj.to(c.lon, c.lat); };
  const ring = (r: { x: number; y: number }[], e: number) => r.slice(0, -1).map((q) => metres(q.x, q.y, e));

  each('transportation', (p, parts, e, type) => {
    const line = type === 2 ? roadLine(p) : null;
    if (line) for (const part of parts) for (const c of clipLine(part.map((q) => [q.x, q.y]), e)) out.lines.push({ ...line, p: c.map((q) => metres(q[0], q[1], e)) });
  });
  each('transportation_name', (p, parts, e, type) => {
    const name = String(p.name ?? p.ref ?? '');
    if (name && type === 2) for (const part of parts) out.names.push({ name, p: part.map((q) => metres(q.x, q.y, e)) });
  });
  each('building', (p, parts, e, type) => {
    if (type !== 3) return;
    const h = Number(p.render_height ?? 0);
    for (const [outer] of classifyRings(parts as never)) {
      const xs = outer.map((q) => q.x), ys = outer.map((q) => q.y), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      // a building on the edge is in both tiles: the one that holds its middle keeps it
      if (outer.length > 3 && cx >= 0 && cy >= 0 && cx < e && cy < e) out.buildings.push({ h: h > 0 && h !== NO_HEIGHT ? h : null, p: ring(outer, e) });
    }
  });
  for (const layer of ['landuse', 'landcover', 'water']) each(layer, (p, parts, e, type) => {
    const cover = type === 3 ? coverOf(layer, p) : null;
    if (cover != null) for (const rings of classifyRings(parts as never)) out.areas.push({ cover, rings: rings.filter((r) => r.length > 3).map((r) => ring(r, e)) });
  });
  out.areas = out.areas.filter((a) => a.rings.length);
  return out;
}
