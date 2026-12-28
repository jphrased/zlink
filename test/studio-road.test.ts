import { describe, expect, test } from '@jest/globals';
/**
 * ZLink Studio's Road view, the parts that decide where the car is: joining map lines into roads, finding the roads a
 * drive took, moving the car along them, heights, sunlight and the storage limit. Every road here is made up.
 */
import { carAt, driveInput, placeDrive, type DriveInput } from '../desktop/src/road/drive';
import { curve, dist, lineCum, projector, tileAt, tileCorner, type XY } from '../desktop/src/road/geo';
import { demOver, groundAt, heightsFrom, levelWater, SQUARE, type Dem } from '../desktop/src/road/heights';
import { makeNetwork, type MapLine } from '../desktop/src/road/network';
import { airFrom, lightAt, sunAt } from '../desktop/src/road/sky';
import { overLimit } from '../desktop/src/road/store';

const road = (p: XY[], more: Partial<MapLine> = {}): MapLine => ({ p, cls: 'residential', sub: '', dir: 0, layer: 0, bridge: false, tunnel: false, ...more });
const P = projector(10, 20);

/** A drive along `path` at a steady speed, a reading every 100 ms and a GPS point every second, off by up to `noise` metres. */
function drive(path: XY[], kmh = 60, { noise = 0, wheels = 1, gps = () => true }: { noise?: number; wheels?: number; gps?: (sec: number) => boolean } = {}): DriveInput {
  const cum = lineCum(path), total = cum[cum.length - 1], n = Math.floor((total / (kmh / 3.6)) * 10);
  const at = (s: number): XY => { let i = 1; while (i < cum.length - 1 && cum[i] < s) i++; const f = (s - cum[i - 1]) / (cum[i] - cum[i - 1]); return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f]; };
  const samples = Array.from({ length: n }, (_, i) => {
    const sec = Math.floor(i / 10), q = at((sec * kmh) / 3.6), off = (k: number) => Math.sin(sec * 12.9898 + k) * noise, on = gps(sec), [lon, lat] = P.from(q[0] + off(0), q[1] + off(2));
    return { t: 5000 + i * 100, lat: on ? lat : null, lon: on ? lon : null };
  });
  return driveInput(samples, samples.map(() => kmh * wheels), 5000);
}
const place = (lines: MapLine[], d: DriveInput) => { const net = makeNetwork(lines); return { net, runs: placeDrive(net, d, P.to) }; };

// two long east-west streets 60 m apart, joined at both ends
const town = [road([[0, 0], [500, 0], [1000, 0]], { cls: 'primary' }), road([[0, 60], [1000, 60]]), road([[0, 0], [0, 60]]), road([[1000, 0], [1000, 60]])];

describe('map lines become roads', () => {
  test('a road that ends on another one joins it, and one cut by a tile edge is whole again', () => {
    const net = makeNetwork([road([[0, 0], [200, 0]]), road([[200.4, 0], [400, 0]]), road([[100, 80], [100, 0.5]])]);
    expect(net.edges).toHaveLength(3); // left half, right half, side street
    expect(net.edges.map((e) => Math.round(e.len)).sort((a, b) => a - b)).toEqual([80, 100, 300]);
    expect(net.nodes.filter((n) => n.edges.length === 3)).toHaveLength(1);
  });
  test('roads crossing on the same level meet; a bridge passes over', () => {
    const cross = (more: Partial<MapLine>) => makeNetwork([road([[-100, 0], [100, 0]]), road([[0, -100], [0, 100]], more)]).nodes.some((n) => n.edges.length === 4);
    expect(cross({})).toBe(true);
    expect(cross({ bridge: true, layer: 1 })).toBe(false);
  });
  test('a bridge still joins the road at its ends', () => {
    const net = makeNetwork([road([[-100, 0], [0, 0]]), road([[0, 0], [60, 0]], { bridge: true, layer: 1 }), road([[60, 0], [200, 0]])]);
    expect(net.edges).toHaveLength(3);
    expect(net.nodes.filter((n) => n.edges.length === 2)).toHaveLength(2);
  });
  test('names are taken from the name line lying on the road, not from the one crossing it', () => {
    const net = makeNetwork([road([[0, 0], [200, 0]])], [{ name: 'Crossing', p: [[100, -50], [100, 50]] }, { name: 'Made Up Road', p: [[0, 1], [200, 1]] }]);
    expect(net.edges[0].name).toBe('Made Up Road');
  });
});

describe('finding the roads driven', () => {
  test('GPS that wanders 8 m stays on the right street, one run, right length', () => {
    const { runs } = place(town, drive([[0, 0], [1000, 0]], 60, { noise: 8 }));
    expect(runs).toHaveLength(1);
    expect(runs[0].legs.every((l) => l.e.cls === 'primary')).toBe(true);
    expect(runs[0].lane.every((p) => Math.abs(p[1]) < 4)).toBe(true);
    expect(runs[0].s[runs[0].s.length - 1]).toBeGreaterThan(970);
  });
  test('wheels that read 3 % high are pulled back onto the GPS', () => {
    const d = drive([[0, 0], [1000, 0]], 60, { wheels: 1.03 }), { runs } = place(town, d), k = 300; // 30 s: 500 m
    expect(Math.abs(runs[0].s[k] - 500)).toBeLessThan(6);
  });
  test('a turn is followed round the corner', () => {
    const { runs } = place(town, drive([[300, 0], [1000, 0], [1000, 60], [500, 60]], 40, { noise: 4 }));
    expect(runs).toHaveLength(1);
    expect(runs[0].legs.map((l) => Math.round(l.e.len))).toEqual([1000, 1120]); // the main street, then round by the side streets
  });
  test('the car keeps to the right of a two-way road, whichever way it goes', () => {
    const y = (path: XY[]) => { const d = drive(path), { runs } = place(town, d); return runs[0].lane[Math.round(carAt(runs, d.t, 30_000)!.s)][1]; };
    expect(y([[0, 0], [1000, 0]])).toBeCloseTo(-1.85, 1);
    expect(y([[1000, 0], [0, 0]])).toBeCloseTo(1.85, 1);
  });
  test('it never goes back, and moves without steps between readings', () => {
    const d = drive([[0, 0], [1000, 0]], 60, { noise: 8 }), { runs } = place(town, d);
    let last = -1, most = 0;
    for (let ms = 1000; ms < 50_000; ms += 20) { const c = carAt(runs, d.t, ms)!; if (last >= 0) { expect(c.s).toBeGreaterThanOrEqual(last - 1e-6); most = Math.max(most, c.s - last); } last = c.s; }
    expect(most).toBeLessThan(0.5); // 60 km/h is 0.33 m in 20 ms
  });
  test('a recording gap makes two runs and shows no car inside it', () => {
    const d = drive([[0, 0], [1000, 0]]), cut = { ...d, t: d.t.map((t, i) => (i > 300 ? t + 20_000 : t)) }, { runs } = place(town, cut);
    expect(runs).toHaveLength(2);
    expect(carAt(runs, cut.t, 40_000)).toBeNull();
    expect(carAt(runs, cut.t, 10_000)?.run).toBe(0);
    expect(carAt(runs, cut.t, 60_000)?.run).toBe(1);
  });
  test('without GPS for a long way it shows nothing instead of guessing', () => {
    const line = [road([[0, 0], [6000, 0]], { cls: 'primary' })], d = drive([[0, 0], [6000, 0]], 100, { gps: (s) => s < 60 }), { runs } = place(line, d); // GPS dies after 1.7 km
    expect(runs).toHaveLength(1);
    expect(carAt(runs, d.t, 50_000)).not.toBeNull();
    expect(carAt(runs, d.t, 150_000)).toBeNull();
  });
  test('no road near the points, or no GPS: no run', () => {
    expect(place(town, drive([[0, 900], [1000, 900]])).runs).toEqual([]);
    expect(place(town, drive([[0, 0], [1000, 0]], 60, { gps: () => false })).runs).toEqual([]);
  });
  test('a position repeated by a frozen GPS counts once', () => {
    expect(driveInput([0, 1, 2, 3].map((i) => ({ t: i, lat: i < 3 ? 1 : 2, lon: 5 })), [0, 0, 0, 0], 0).gps).toEqual([[0, 5, 1], [3, 5, 2]]);
  });
});

describe('shapes, heights, light', () => {
  test('curve rounds a gentle bend and leaves a street corner sharp', () => {
    const near = (p: XY[], q: XY) => Math.min(...curve(p).map((c) => dist(c, q)));
    expect(near([[0, 0], [100, 0], [195, 25]], [100, 0])).toBeGreaterThan(0.3);
    expect(near([[0, 0], [100, 0], [100, 100]], [100, 0])).toBeLessThan(0.01);
  });
  test('tile numbers and corners undo each other', () => {
    const c = tileCorner(...tileAt(20.123, 10.456, 14), 14);
    expect(c.lon).toBeCloseTo(20.123, 9); expect(c.lat).toBeCloseTo(10.456, 9);
  });
  test('elevation pictures decode to metres, below sea level too', () => {
    expect([...heightsFrom([128, 100, 128, 255, 127, 246, 0, 255])]).toEqual([100.5, -10]);
  });
  test('the ground is the same for neighbouring stretches, and flat where there is no elevation', () => {
    const [tx, ty] = tileAt(20, 10, 14).map(Math.floor), tiles = new Map<string, Float32Array>();
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) tiles.set(`${tx + i}/${ty + j}`, Float32Array.from({ length: 65536 }, (_, k) => (k % 256) * 0.1 + i * 25.6 + (k >> 8) * 0.05 + j * 12.8));
    const a = groundAt(demOver({ x0: -200, y0: -200, x1: 200, y1: 200 }, P, tiles)), b = groundAt(demOver({ x0: -63, y0: -87, x1: 431, y1: 300 }, P, tiles));
    for (const [x, y] of [[0, 0], [33.3, 71.2], [120, -40]]) expect(a(x, y)).toBeCloseTo(b(x, y), 4);
    expect(groundAt(demOver({ x0: 0, y0: 0, x1: 50, y1: 50 }, P, new Map()))(20, 20)).toBe(0);
  });
  test('water that climbs a bank is levelled; the road on the shore is not', () => {
    const nx = 40, dem: Dem = { x0: 0, y0: 0, nx, ny: 20, z: Float32Array.from({ length: nx * 20 }, (_, k) => Math.max(5, ((k % nx) - 18) * 2)) };
    const shore = 22 * SQUARE, road: XY[] = Array.from({ length: 190 }, (_, y) => [shore + 15, y]);
    const before = dem.z[10 * nx + 24];
    levelWater(dem, (x) => x < shore, road);
    expect(dem.z[10 * nx + 21]).toBeLessThan(5.5);
    expect(dem.z[10 * nx + 24]).toBe(before);
  });
  test('the sun is up at noon and down at midnight, high in June and in the south at noon', () => {
    const noon = sunAt(Date.UTC(2026, 5, 21, 12), 40, 0), night = sunAt(Date.UTC(2026, 5, 21, 0), 40, 0);
    expect((noon.alt * 180) / Math.PI).toBeCloseTo(73.4, 0);
    expect(Math.abs((noon.az * 180) / Math.PI)).toBeGreaterThan(170);
    expect(night.alt).toBeLessThan(0);
    const air = airFrom({ weatherCode: 0, surface: 'dry' });
    expect(lightAt(noon, air).lamps).toBe(false); expect(lightAt(noon, air).day).toBe(1);
    expect(lightAt(night, air).lamps).toBe(true); expect(lightAt(night, air).day).toBe(0);
  });
  test('sky and road follow the recorded weather', () => {
    expect(airFrom({ weatherCode: 3, surface: 'damp' })).toEqual({ cloud: 1, wet: 0.6 });
    expect(airFrom({ weatherCode: 53, surface: 'wet' })).toEqual({ cloud: 1, wet: 1 });
    expect(airFrom(null).wet).toBe(0);
  });
  test('the store drops what was unused longest, and only when it is over its limit', () => {
    const kept = [{ key: 'new', size: 40, used: 3 }, { key: 'old', size: 40, used: 1 }, { key: 'mid', size: 40, used: 2 }];
    expect(overLimit(kept, 120)).toEqual([]);
    expect(overLimit(kept, 100)).toEqual(['old']);
    expect(overLimit(kept, 50)).toEqual(['old', 'mid']);
  });
});
