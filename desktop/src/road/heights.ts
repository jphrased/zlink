/**
 * The height of the ground, from open elevation tiles (Terrain Tiles on AWS: USGS and others). A grid of 10 m squares
 * that always sits on the same corners, whatever part of the drive is being built, so neighbouring pieces fit.
 */
import { clamp, tileAt, type Projector, type XY } from './geo';

export const HILL_ZOOM = 14;
export const TILE_PX = 256;
export const SQUARE = 10;

/** One elevation tile as metres, from its picture: red, green and blue together hold the height. */
export function heightsFrom(rgba: ArrayLike<number>): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;
  return out;
}

export type Dem = { x0: number; y0: number; nx: number; ny: number; z: Float32Array };

/** Heights over a rectangle; a place without a tile gets `none` (the ground is flat there). */
export function demOver(box: { x0: number; y0: number; x1: number; y1: number }, proj: Projector, tiles: Map<string, Float32Array>, none = 0): Dem {
  const i0 = Math.floor(box.x0 / SQUARE), j0 = Math.floor(box.y0 / SQUARE), nx = Math.ceil(box.x1 / SQUARE) - i0 + 1, ny = Math.ceil(box.y1 / SQUARE) - j0 + 1, z = new Float32Array(nx * ny);
  const pixel = (px: number, py: number) => { // pixels counted over the whole world
    const t = tiles.get(`${Math.floor(px / TILE_PX)}/${Math.floor(py / TILE_PX)}`);
    return t ? t[(((py % TILE_PX) + TILE_PX) % TILE_PX) * TILE_PX + (((px % TILE_PX) + TILE_PX) % TILE_PX)] : none;
  };
  const cols = Array.from({ length: nx }, (_, i) => tileAt(proj.from((i0 + i) * SQUARE, 0)[0], proj.lat0, HILL_ZOOM)[0] * TILE_PX - 0.5);
  for (let j = 0; j < ny; j++) {
    const py = tileAt(proj.lon0, proj.from(0, (j0 + j) * SQUARE)[1], HILL_ZOOM)[1] * TILE_PX - 0.5, b = Math.floor(py), g = py - b;
    for (let i = 0; i < nx; i++) {
      const a = Math.floor(cols[i]), f = cols[i] - a;
      z[j * nx + i] = (pixel(a, b) * (1 - f) + pixel(a + 1, b) * f) * (1 - g) + (pixel(a, b + 1) * (1 - f) + pixel(a + 1, b + 1) * f) * g;
    }
  }
  return { x0: i0 * SQUARE, y0: j0 * SQUARE, nx, ny, z: calm(z, nx, ny) };
}

/** one light pass over the measuring noise */
function calm(z: Float32Array, nx: number, ny: number): Float32Array {
  const out = z.slice();
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i;
    out[k] = z[k] / 4 + (z[k - 1] + z[k + 1] + z[k - nx] + z[k + nx]) / 8 + (z[k - nx - 1] + z[k - nx + 1] + z[k + nx - 1] + z[k + nx + 1]) / 16;
  }
  return out;
}

/** Water lies flat. Where the map's shore and the measured ground disagree, the lake would otherwise climb the bank. */
export function levelWater(dem: Dem, isWater: (x: number, y: number) => boolean, road: XY[] = []) {
  const { nx, ny, z } = dem, wet: number[] = [], R = 15, S = 8;
  const dry = new Set<number>(); // the road along the shore keeps its height
  for (const p of road) { const i = Math.floor((p[0] - dem.x0) / SQUARE), j = Math.floor((p[1] - dem.y0) / SQUARE); for (let v = -1; v <= 2; v++) for (let u = -1; u <= 2; u++) dry.add((j + v) * nx + i + u); }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = dem.x0 + i * SQUARE, y = dem.y0 + j * SQUARE, water = (u: number, v: number) => isWater(x + u * SQUARE, y + v * SQUARE);
    // the corners just outside the shore come along, or the edge of the water would be a saw blade
    if (water(0, 0) || (!dry.has(j * nx + i) && (water(1, 0) || water(-1, 0) || water(0, 1) || water(0, -1) || water(1, 1) || water(-1, -1) || water(1, -1) || water(-1, 1)))) wet.push(j * nx + i);
  }
  if (!wet.length) return;
  const near = (from: Float32Array, r: number, step: number, pick: (v: number[]) => number) => {
    const out = new Float32Array(from.length).fill(Infinity), v: number[] = [];
    for (const k of wet) {
      v.length = 0;
      for (let q = -r; q <= r; q++) { const o = k + q * step; if (o >= 0 && o < from.length && (step !== 1 || Math.floor(o / nx) === Math.floor(k / nx)) && from[o] < Infinity) v.push(from[o]); }
      out[k] = pick(v);
    }
    return out;
  };
  const only = new Float32Array(z.length).fill(Infinity);
  for (const k of wet) only[k] = z[k];
  const least = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity), mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const level = near(near(near(near(only, R, 1, least), R, nx, least), S, 1, mean), S, nx, mean);
  for (const k of wet) z[k] = Math.min(z[k], level[k]);
}

/** Height at any point, on the same two triangles per square the ground is drawn with, so roads lie exactly on it. */
export function groundAt({ x0, y0, nx, ny, z }: Dem): (x: number, y: number) => number {
  return (x, y) => {
    const c = clamp((x - x0) / SQUARE, 0, nx - 1.0001), r = clamp((y - y0) / SQUARE, 0, ny - 1.0001), i = c | 0, j = r | 0, f = c - i, g = r - j;
    const a = z[j * nx + i], b = z[j * nx + i + 1], e = z[(j + 1) * nx + i], q = z[(j + 1) * nx + i + 1];
    return f + g <= 1 ? a + (b - a) * f + (e - a) * g : q + (e - q) * (1 - f) + (b - q) * (1 - g);
  };
}
