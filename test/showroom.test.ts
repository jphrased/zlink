import { describe, expect, test } from '@jest/globals';
import type { Sample } from '../src/telemetry/types';
import { CAR_BOX, carExtent, dollyCam, EXTERIOR_CAM, fitFor, heroLayout, hidden, pedestalFace, project, ringArcs, TYRES } from '../src/ui/stageGeometry';
import { migrateDesign, settings } from '../src/telemetry/settings';

describe('showroom floor ring (host-drawn over the 3D twin)', () => {
  test('Exterior camera looks at the car: tyre contacts land in the lower half of the stage', () => {
    for (const aspect of [1.04, 1.2, 1.6]) {
      for (const t of TYRES) {
        const p = project(t, EXTERIOR_CAM, aspect)!;
        expect(p.x).toBeGreaterThan(0); expect(p.x).toBeLessThan(1);
        expect(p.y).toBeGreaterThan(0.5); expect(p.y).toBeLessThan(0.9);
      }
    }
  });
  test('ring points under the car are hidden, points beside it are not', () => {
    expect(hidden([0, 0, 1.5], EXTERIOR_CAM)).toBe(true); // under the nose
    expect(hidden([2.3 * Math.cos(Math.PI / 4), 0, 2.3 * Math.sin(Math.PI / 4)], EXTERIOR_CAM)).toBe(false); // front-right, toward the camera
    expect(hidden([0, 0, -2.6], EXTERIOR_CAM)).toBe(true); // behind the car
  });
  test('visible arcs never pass through the car footprint', () => {
    const arcs = ringArcs(2.3, 1.1, { steps: 240 });
    expect(arcs.length).toBeGreaterThan(0);
    const fp = (x: number, z: number) => Math.abs(x) <= CAR_BOX.max[0] && z <= CAR_BOX.max[2] && z >= CAR_BOX.min[2];
    for (let a = 0; a < 360; a += 3) {
      const r = (a * Math.PI) / 180, p: [number, number, number] = [2.3 * Math.cos(r), 0, -2.3 * Math.sin(r)];
      if (fp(p[0], p[2])) expect(hidden(p, EXTERIOR_CAM)).toBe(true);
    }
  });
});

describe('slate-glass migration', () => {
  test('old default Z-Yellow moves to Ice Cyan once; a later pick sticks', () => {
    const old = { ...settings(), accent: 'zYellow' as const, design: undefined };
    const m = migrateDesign(old);
    expect(m.accent).toBe('ice');
    expect(m.design).toBe(2);
    expect(migrateDesign({ ...m, accent: 'zYellow' }).accent).toBe('zYellow');
    expect(migrateDesign({ ...old, accent: 'nismoRed' }).accent).toBe('nismoRed');
  });
});

import { traceSeries } from '../src/ui/trace';
describe('rolling 60 s trace', () => {
  const smp = (t: number, boost: number | null): Sample => ({ t, lat: null, lon: null, alt: null, heading: null, speed: 50, rpm: 3000, throttle: 50, boost: boost ?? 0, gear: 3, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: boost == null ? {} : { b: boost } as Record<string, number> });
  test('a hole in the samples breaks the line instead of bridging it', () => {
    const now = 100000;
    const h = [...Array.from({ length: 10 }, (_, i) => smp(now - 30000 + i * 200, 50)), ...Array.from({ length: 10 }, (_, i) => smp(now - 20000 + i * 200, 60))];
    expect(traceSeries(h, now, (s) => s.v.b, 0, 100, 300, 100)).toHaveLength(2);
  });
  test('missing values break the line; samples older than 60 s are dropped', () => {
    const now = 100000;
    const h = [smp(now - 70000, 10), smp(now - 2000, 10), smp(now - 1800, 12), smp(now - 1600, null), smp(now - 1400, 12), smp(now - 1200, 14)];
    const s = traceSeries(h, now, (x) => x.v.b, 0, 100, 300, 100);
    expect(s).toHaveLength(2);
    expect(s.every((p) => p.split(' ').every((xy) => Number(xy.split(',')[0]) >= 0))).toBe(true);
  });
});

describe('portrait hero framing', () => {
  test('fitFor pulls the Exterior camera back until the whole car and the pedestal rim fit a wide strip', () => {
    const aspect = 1.5, k = fitFor(aspect);
    expect(k).toBeGreaterThan(1);
    const cam = dollyCam(k);
    for (const x of [CAR_BOX.min[0], CAR_BOX.max[0]]) for (const y of [CAR_BOX.min[1], CAR_BOX.max[1]]) for (const z of [CAR_BOX.min[2], CAR_BOX.max[2]]) {
      const s = project([x, y, z], cam, aspect)!;
      expect(s.x).toBeGreaterThan(0.03); expect(s.x).toBeLessThan(0.97);
      expect(s.y).toBeGreaterThan(0.03); expect(s.y).toBeLessThan(0.97);
    }
    // dolly keeps the target and the viewing direction (the viewer's own wheel zoom)
    expect(cam.target).toEqual(EXTERIOR_CAM.target);
    const d0 = EXTERIOR_CAM.pos.map((v, i) => v - EXTERIOR_CAM.target[i]), d1 = cam.pos.map((v, i) => v - cam.target[i]);
    d1.forEach((v, i) => expect(v / d0[i]).toBeCloseTo(k, 6));
  });

  test('the pedestal front face is one contiguous band below the rim', () => {
    const k = fitFor(1.5), face = pedestalFace(1.5, dollyCam(k));
    expect(face.length).toBeGreaterThan(40);
    const half = face.length / 2;
    for (let i = 1; i < half; i++) expect(Math.hypot(face[i].x - face[i - 1].x, face[i].y - face[i - 1].y)).toBeLessThan(0.05);
  });

  test('heroLayout puts the dial and badge above the roof line', () => {
    for (const sw of [292, 356, 384]) {
      const h = heroLayout(sw);
      const vh = h.height - h.viewerTop;
      const roof = h.viewerTop + carExtent(dollyCam(h.fit), sw / vh).y0 * vh;
      expect(roof).toBeGreaterThanOrEqual(h.hudTop + h.dial * 0.86 + 26);
    }
  });
});
