/**
 * Map and elevation tiles for the Road view, downloaded once and kept on this PC (IndexedDB), so a drive that was opened
 * before works offline and costs no download. When the store passes its limit, the tiles unused for longest go first.
 * The services only ever see tile numbers, never the drive.
 */
export type TileKind = 'map' | 'hill';
export const STORE_LIMIT = 150 * 1024 * 1024;
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const HILLS = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

export type Kept = { key: string; size: number; used: number };
/** which tiles to drop so the rest fits: the ones unused for longest, down to 90 % so it doesn't happen on every tile */
export function overLimit(all: Kept[], limit = STORE_LIMIT): string[] {
  let total = all.reduce((a, x) => a + x.size, 0);
  if (total <= limit) return [];
  const out: string[] = [];
  for (const x of [...all].sort((a, b) => a.used - b.used)) { if (total <= limit * 0.9) break; total -= x.size; out.push(x.key); }
  return out;
}

const req = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  return (opening ??= new Promise((ok) => {
    try {
      const r = indexedDB.open('zlink-road', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('tiles'); r.result.createObjectStore('kept', { keyPath: 'key' }); };
      r.onsuccess = () => ok(r.result);
      r.onerror = r.onblocked = () => ok(null); // no storage: it still works, it just downloads again
    } catch { ok(null); }
  }));
}
async function read(key: string): Promise<Uint8Array | null> {
  try {
    const d = await db();
    if (!d) return null;
    const t = d.transaction(['tiles', 'kept'], 'readwrite'), v = await req(t.objectStore('tiles').get(key)) as Uint8Array | undefined;
    if (!v) return null;
    t.objectStore('kept').put({ key, size: v.byteLength, used: Date.now() } satisfies Kept);
    return v;
  } catch { return null; }
}
async function keep(key: string, v: Uint8Array) {
  try {
    const d = await db();
    if (!d) return;
    const t = d.transaction(['tiles', 'kept'], 'readwrite');
    t.objectStore('tiles').put(v, key);
    t.objectStore('kept').put({ key, size: v.byteLength, used: Date.now() } satisfies Kept);
  } catch { /* disk full: go on without saving */ }
}
export async function tidy() {
  try {
    const d = await db();
    if (!d) return;
    const t = d.transaction(['tiles', 'kept'], 'readwrite');
    for (const k of overLimit(await req(t.objectStore('kept').getAll()) as Kept[])) { t.objectStore('tiles').delete(k); t.objectStore('kept').delete(k); }
  } catch { /* next time */ }
}

let mapUrl: Promise<string> | null = null;
/** the tile address changes with every map release, so it is asked for once per start */
const mapAddress = () => (mapUrl ??= fetch(TILEJSON).then((r) => { if (!r.ok) throw new Error(`map service answered ${r.status}`); return r.json(); }).then((j: { tiles: string[] }) => j.tiles[0]).catch((e) => { mapUrl = null; throw e; }));

/** One tile, from this PC if it is here. An empty tile (open sea) comes back empty. */
export async function tile(kind: TileKind, z: number, x: number, y: number): Promise<Uint8Array> {
  const key = `${kind}/${z}/${x}/${y}`, had = await read(key);
  if (had) return had;
  const url = kind === 'map' ? (await mapAddress()).replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)) : `${HILLS}/${z}/${x}/${y}.png`;
  const r = await fetch(url).catch(() => new Promise<Response>((ok, no) => { setTimeout(() => fetch(url).then(ok, no), 700); })); // one dropped connection is not a failure
  if (!r.ok && r.status !== 404 && r.status !== 204) throw new Error(`${kind === 'map' ? 'map' : 'elevation'} service answered ${r.status}`);
  const v = r.ok ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array();
  void keep(key, v);
  return v;
}

/** Runs `fn` for all items, a few at a time. */
export async function pool<T>(items: T[], fn: (x: T) => Promise<void>, wide = 6) {
  const left = [...items];
  await Promise.all(Array.from({ length: Math.min(wide, left.length) }, async () => { for (let x = left.shift(); x !== undefined; x = left.shift()) await fn(x); }));
}
