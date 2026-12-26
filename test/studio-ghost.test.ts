import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
/** ZLink Studio's ghost Z: who it is, where it is, and that it only appears on road both drives took. The road is made up. */
import type { TripBundle } from '../packages/telemetry-core/src/bundle';
import { roadTrack } from '../packages/telemetry-core/src/roads';
import type { Sample } from '../src/telemetry/types';
import { gapText, makeGhost, type Ghost } from '../desktop/src/ghost';

const LAT = 45.4321, LON = -100.1234, M = 1 / 111195, B = {} as TripBundle;
/** Along a 5 km road with one bend. `kmh` may change with the distance; `stopAt` metres = a wait of `stopSec`. */
function drive(o: { kmh: (m: number) => number; from?: number; to?: number; side?: number; stopAt?: number; stopSec?: number; north?: number }): Sample[] {
  const out: Sample[] = [];
  let t = 1_000_000, m = o.from ?? 0, waited = false;
  const put = (v: number) => {
    const x = Math.min(m, 2500), y = Math.max(0, m - 2500) + (o.side ?? 0) + (o.north ?? 0);
    out.push({ t, lat: LAT + y * M, lon: LON + (x * M) / Math.cos((LAT * Math.PI) / 180), alt: 0, heading: 0, speed: v, rpm: 2500, throttle: 20, boost: 0, gear: 4, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: {} });
    t += 200;
  };
  while (m < (o.to ?? 5000)) {
    if (o.stopAt != null && !waited && m >= o.stopAt) { waited = true; for (let k = 0; k < (o.stopSec ?? 0) * 5; k++) put(0); }
    const v = o.kmh(m);
    put(v); m += v / 18;
  }
  return out;
}
const ghost = (a: Sample[], b: Sample[]) => makeGhost(roadTrack(a), a, B, roadTrack(b), b);
/** at `s` seconds into the shared stretch */
const at = (g: Ghost, s: number) => g.at(g.from + s * 1000)!;
const steady = (v: number) => () => v;

describe('ghost Z', () => {
  test('a quicker earlier drive pulls ahead by the right metres and seconds', () => {
    const g = ghost(drive({ kmh: steady(60) }), drive({ kmh: steady(72), side: 6 }))!;
    expect(Math.abs(at(g, 0).aheadM)).toBeLessThan(5);
    const x = at(g, 60); // 1000 m against 1200 m; the ghost was at the 1000 m mark after 50 s
    expect(x.aheadM).toBeGreaterThan(192); expect(x.aheadM).toBeLessThan(208);
    expect(x.aheadS).toBeGreaterThan(9.4); expect(x.aheadS).toBeLessThan(10.6);
    expect(x.kmh).toBe(72);
  });
  test('a slower one falls behind', () => {
    const x = at(ghost(drive({ kmh: steady(72) }), drive({ kmh: steady(60) }))!, 60);
    expect(x.aheadM).toBeLessThan(-190); expect(x.aheadS).toBeLessThan(-11);
  });
  test('standing at a light counts for neither car', () => {
    const plain = drive({ kmh: steady(60) }), stopped = drive({ kmh: steady(60), stopAt: 1500, stopSec: 40 });
    for (const s of [30, 80, 100, 180]) expect(Math.abs(at(ghost(plain, stopped)!, s).aheadM)).toBeLessThan(12);
    const g = ghost(stopped, plain)!;
    expect(at(g, 95).idx).toBe(at(g, 125).idx); // this car waits, so the ghost does too
    expect(Math.abs(at(g, 200).aheadM)).toBeLessThan(12);
  });
  test('only on the road both took, wherever each drive began', () => {
    const g = ghost(drive({ kmh: steady(60) }), drive({ kmh: steady(60), from: 1000, to: 4000 }))!;
    expect(g.km).toBeGreaterThan(2.85); expect(g.km).toBeLessThan(3.05);
    expect(g.from / 1000).toBeGreaterThan(57); expect(g.from / 1000).toBeLessThan(64);
    expect(g.at(g.from - 1000)).toBeNull(); expect(g.at(g.to + 1000)).toBeNull();
    expect(g.at(g.from)).not.toBeNull(); expect(g.at(g.to)).not.toBeNull();
    expect(ghost(drive({ kmh: steady(60) }), drive({ kmh: steady(60), north: 900 }))).toBeNull();
  });
  test('once the ghost has finished it waits at the end and keeps its lead', () => {
    const g = ghost(drive({ kmh: steady(60) }), drive({ kmh: steady(90) }))!, end = g.at(g.to)!;
    expect(end.done).toBe(true); expect(at(g, 60).done).toBe(false);
    expect(Math.abs(end.aheadM)).toBeLessThan(5);
    expect(end.aheadS).toBeGreaterThan(97); expect(end.aheadS).toBeLessThan(103);
  });
  test('the ghost never goes back along the road', () => {
    const g = ghost(drive({ kmh: (m) => 40 + (m % 700) / 20 }), drive({ kmh: (m) => 75 - (m % 900) / 25, side: -7 }))!;
    let last = -1;
    for (let ms = g.from; ms <= g.to; ms += 200) { const x = g.at(ms)!; expect(x.idx).toBeGreaterThanOrEqual(last); last = x.idx; }
  });
  test('in 3D the distance is true close up and stops at the edge of the view', () => {
    const line = /ghostSpot = \(aheadM\) => (\{.*\});/.exec(readFileSync('shared/showroom/ghost.mjs', 'utf8'))![1];
    const spot = new Function('aheadM', 'FAR_AHEAD', 'FAR_BEHIND', line.slice(1, -1)) as (m: number, a: number, b: number) => number;
    expect(spot(0, 9, 3.6)).toBe(0); expect(spot(2, 9, 3.6)).toBeCloseTo(2, 0); expect(spot(-1, 9, 3.6)).toBeCloseTo(-1, 0);
    expect(spot(900, 9, 3.6)).toBeCloseTo(9); expect(spot(-900, 9, 3.6)).toBeCloseTo(-3.6);
  });
  test('gap in whole seconds', () => {
    expect([gapText(0.4), gapText(-0.4), gapText(12.3), gapText(-7.6), gapText(125)]).toEqual(['level', 'level', '12 s ahead', '8 s behind', '2:05 min ahead']);
  });
});
