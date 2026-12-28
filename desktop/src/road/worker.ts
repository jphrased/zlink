/** The Road view's heavy work, off the screen's thread: load the map, find the roads driven, build the scenery. */
import { clamp, projector, tileAt, type Projector, type XY } from './geo';
import { placeDrive, type DriveInput, type RoadRun } from './drive';
import { demOver, heightsFrom, HILL_ZOOM, TILE_PX } from './heights';
import { makeNetwork } from './network';
import { pool, tidy, tile } from './store';
import { MAP_ZOOM, readTile, type TileData } from './tiles';
import { boxOf, buildWorld, windowOf, type MapData, type World } from './world';

export type OpenRun = { i0: number; i1: number; lane: Float32Array; s: Float64Array; offM: number };
export type Ask = { type: 'open'; id: number; drive: DriveInput } | { type: 'build'; id: number; job: number; run: number; at: number };
export type Answer =
  | { type: 'step'; id: number; text: string }
  | { type: 'opened'; id: number; lat: number; lon: number; runs: OpenRun[] }
  | { type: 'world'; id: number; job: number; world: World; hills: boolean }
  | { type: 'failed'; id: number; job: number; reason: string };

const NEAR_M = 500; // map wanted around every GPS point
const post = (a: Answer, move: Transferable[] = []) => (self as unknown as Worker).postMessage(a, move);
let open: { id: number; proj: Projector; map: MapData; runs: RoadRun[] } | null = null;
const hills = new Map<string, Float32Array>();

async function openDrive(id: number, drive: DriveInput) {
  const lat = drive.gps.map((g) => g[2]), lon = drive.gps.map((g) => g[1]);
  const mid = (v: number[]) => { let a = Infinity, b = -Infinity; for (const x of v) { a = Math.min(a, x); b = Math.max(b, x); } return (a + b) / 2; };
  const proj = projector(mid(lat), mid(lon)), want = new Set<string>();
  for (const [, lo, la] of drive.gps) {
    const p = proj.to(lo, la);
    for (const u of [-NEAR_M, 0, NEAR_M]) for (const v of [-NEAR_M, 0, NEAR_M]) { const t = tileAt(...proj.from(p[0] + u, p[1] + v), MAP_ZOOM); want.add(`${Math.floor(t[0])}/${Math.floor(t[1])}`); }
  }
  const all: TileData = { lines: [], names: [], buildings: [], areas: [] };
  let got = 0;
  post({ type: 'step', id, text: 'Loading the map' });
  await pool([...want], async (k) => {
    if (latest !== id) return;
    const [x, y] = k.split('/').map(Number), bytes = await tile('map', MAP_ZOOM, x, y);
    if (bytes.length) { const d = readTile(bytes, x, y, proj); for (const l of d.lines) all.lines.push(l); for (const l of d.names) all.names.push(l); for (const l of d.buildings) all.buildings.push(l); for (const l of d.areas) all.areas.push(l); }
    if (++got % 5 === 0) post({ type: 'step', id, text: `Loading the map · ${Math.round((got / want.size) * 100)} %` });
  });
  if (latest !== id) return;
  post({ type: 'step', id, text: 'Finding the roads you drove' });
  const net = makeNetwork(all.lines, all.names), runs = placeDrive(net, drive, proj.to);
  hills.clear();
  open = { id, proj, map: { net, buildings: all.buildings, areas: all.areas }, runs };
  post({ type: 'opened', id, lat: proj.lat0, lon: proj.lon0, runs: runs.map((r) => ({ i0: r.i0, i1: r.i1, lane: new Float32Array(r.lane.flat()), s: r.s, offM: r.check.offM })) });
  void tidy();
}

/** An elevation picture -> metres. */
async function hillTile(x: number, y: number) {
  const key = `${x}/${y}`;
  if (hills.has(key)) return;
  const png = await tile('hill', HILL_ZOOM, x, y);
  if (!png.length) return;
  const pic = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(TILE_PX, TILE_PX).getContext('2d', { willReadFrequently: true })!;
  c.drawImage(pic, 0, 0);
  hills.set(key, heightsFrom(c.getImageData(0, 0, TILE_PX, TILE_PX).data));
}

async function build(id: number, job: number, k: number, at: number) {
  if (!open || open.id !== id) return;
  const { proj, map, runs } = open, run = runs[k], box = boxOf(run, windowOf(run, at).from, windowOf(run, at).to);
  const a = tileAt(...proj.from(box.x0 - 40, box.y1 + 40), HILL_ZOOM), b = tileAt(...proj.from(box.x1 + 40, box.y0 - 40), HILL_ZOOM), want: XY[] = [];
  for (let x = Math.floor(a[0]); x <= b[0]; x++) for (let y = Math.floor(a[1]); y <= b[1]; y++) want.push([x, y]);
  // no elevation: the drive still plays, on flat ground, and the screen says so
  let missed = 0;
  await pool(want, ([x, y]) => hillTile(x, y).catch(() => { missed++; }));
  if (open?.id !== id) return;
  const some = missed === 0, world = buildWorld(map, run, k, clamp(at, 0, run.lane.length - 1), demOver(box, proj, some ? hills : new Map()));
  const move: Transferable[] = [world.laneH.buffer, world.dem.z.buffer];
  for (const m of world.meshes) for (const v of [m.pos, m.nor, m.col, m.uv, m.index]) if (v) move.push(v.buffer as ArrayBuffer);
  for (const t of world.trees) move.push(t.matrix.buffer as ArrayBuffer, t.color.buffer as ArrayBuffer);
  post({ type: 'world', id, job, world, hills: some }, move);
  if (hills.size > 60) for (const key of [...hills.keys()].slice(0, hills.size - 60)) hills.delete(key);
}

let latest = 0;
self.onmessage = async (e: MessageEvent<Ask>) => {
  const m = e.data, job = m.type === 'build' ? m.job : 0;
  try { if (m.type === 'open') { latest = m.id; await openDrive(m.id, m.drive); } else await build(m.id, m.job, m.run, m.at); }
  catch (err) { post({ type: 'failed', id: m.id, job, reason: String((err as Error)?.message ?? err) }); }
};
