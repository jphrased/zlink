import { describe, expect, test } from '@jest/globals';
import type { Sample } from '../src/telemetry/types';
import { carExtent, EXTERIOR_CAM, heroLayout } from '../src/ui/stageGeometry';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { migrateDesign, settings } from '../src/telemetry/settings';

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
  test('the whole car stays inside the stage at phone, landscape and wide shapes', () => {
    for (const aspect of [0.8, 0.9, 1.2, 1.6, 2]) {
      const e = carExtent(aspect);
      expect(e.x0).toBeGreaterThan(0.03); expect(e.x1).toBeLessThan(0.97);
      expect(e.y0).toBeGreaterThan(0.03); expect(e.y1).toBeLessThan(0.97);
    }
  });
  test('heroLayout puts the dial and badge above the roof line', () => {
    for (const sw of [292, 356, 384, 492]) {
      const h = heroLayout(sw);
      expect(carExtent(sw / h.height).y0 * h.height).toBeGreaterThanOrEqual(h.hudTop + h.dial * 0.86 + 26);
      expect(h.height).toBeLessThan(sw * 1.25);
    }
  });
  test('the layout uses the studio\'s own Exterior camera', () => {
    const studio = readFileSync('shared/showroom/studio.mjs', 'utf8');
    expect(studio).toContain(`camera.position.set(${EXTERIOR_CAM.pos.join(', ')})`);
    expect(studio).toContain(`controls.target.set(${EXTERIOR_CAM.target.join(', ')})`);
    expect(studio).toContain('Math.max(0.155, 0.326 / camera.aspect)');
  });
});

describe('studio bundle shipped in the app', () => {
  test('X-Ray V2 needs no decoder, and has every part the viewer moves or filters', () => {
    const glb = readFileSync('shared/showroom/xray.glb');
    expect(glb.readUInt32LE(8)).toBe(glb.length);
    const gltf = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
    // WebAssembly decoders (Meshopt, KTX2) are blocked by ZLink Studio's content security policy.
    expect(gltf.extensionsRequired).toEqual(['KHR_mesh_quantization']);
    const names = gltf.nodes.map((n: { name: string }) => n.name);
    for (const n of ['Engine', 'StrutBar', 'Turbos', 'ChargeCoolers', 'Exhaust', 'AirBoxes', 'Gearbox', 'Driveshaft', 'Driveline', 'Suspension', 'Brakes', 'Wheels_FL', 'Wheels_FR', 'Wheels_RL', 'Wheels_RR'])
      { expect(names).toContain(n); expect(names).toContain(n + '_Lines'); }
    expect(names).toHaveLength(30);
  });
  test('release.mjs builds a complete offline bundle with the refined car, without touching shared/viewer', () => {
    execFileSync('node', ['shared/showroom/release.mjs']);
    const dir = 'shared/showroom/app/';
    const files = readdirSync(dir);
    expect(files.filter((f) => f.endsWith('.mjs'))).toEqual([]); // the WebView can't tell a .mjs MIME type
    for (const f of files.filter((x) => x.endsWith('.js')))
      for (const m of readFileSync(dir + f, 'utf8').matchAll(/^\s*(?:import|export)[^'";]*from\s*['"]\.\/([^'"]+)['"]/gm)) expect(files).toContain(m[1]);
    expect(readFileSync(dir + 'viewer.js', 'utf8')).toContain("from './studio.js'");
    for (const f of ['viewer.js', 'studio.js', 'drive.js', 'ghost.js']) execFileSync('node', ['--input-type=module', '--check'], { input: readFileSync(dir + f) }); // throws on a syntax error
    expect(readFileSync(dir + 'zlink_nissan_z.glb').equals(readFileSync('shared/showroom/model.glb'))).toBe(true);
    expect(readFileSync(dir + 'xray.glb').equals(readFileSync('shared/showroom/xray.glb'))).toBe(true);
    for (const f of ['plugins/withViewer.js', 'desktop/vite.config.ts']) expect(readFileSync(f, 'utf8')).toContain('shared/showroom/release.mjs');
  });
});
