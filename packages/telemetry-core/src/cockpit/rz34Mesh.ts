/**
 * RZ34 (2025 Nissan Z) low-poly wireframe for the landscape cockpit and replay stage.
 *
 * Hand-built from the published dimensions (length 4,380 mm, width 1,845 mm, height 1,315 mm,
 * wheelbase 2,550 mm): 14 cross-sections from nose to tail give the long hood, the fastback roof
 * that peaks over the B-pillar and slopes into a short ducktail deck, and the wide rear haunches.
 * Not a licensed or scanned model: it is a schematic, drawn as 2D SVG paths through a fixed
 * perspective camera, so it costs nothing per frame. Only the highlight colours change at runtime.
 *
 * Coordinates: x along the car (0 = front bumper, 4.38 = rear), y across (+ = right side), z up, metres.
 */
type V3 = [number, number, number];
type Seg = V3[];

/** [x, sill z, body half-width, beltline z, roof z, roof half-width] */
const SECTIONS: [number, number, number, number, number, number][] = [
  [0, 0.24, 0.74, 0.56, 0.6, 0.48], [0.18, 0.17, 0.86, 0.64, 0.68, 0.56], [0.55, 0.14, 0.91, 0.71, 0.74, 0.6],
  [1.05, 0.14, 0.91, 0.78, 0.8, 0.62], [1.55, 0.15, 0.9, 0.84, 0.86, 0.64], [1.9, 0.15, 0.9, 0.87, 0.98, 0.63],
  [2.2, 0.15, 0.9, 0.88, 1.2, 0.6], [2.55, 0.15, 0.9, 0.89, 1.315, 0.57], [2.95, 0.15, 0.91, 0.9, 1.28, 0.56],
  [3.35, 0.16, 0.93, 0.91, 1.17, 0.55], [3.75, 0.19, 0.93, 0.92, 1.04, 0.58], [4.05, 0.23, 0.91, 0.93, 0.97, 0.66],
  [4.24, 0.28, 0.87, 0.95, 0.985, 0.72], [4.38, 0.34, 0.8, 0.9, 0.93, 0.7],
];
export const FRONT_AXLE_X = 0.88;
export const REAR_AXLE_X = 3.43; // 2,550 mm wheelbase

export type MeshLayer = 'fill0' | 'fill1' | 'fill2' | 'near' | 'far' | 'arch' | 'wheel' | 'dlo' | 'lampfill' | 'light' | 'drive' | 'engine' | 'intake' | 'grid0' | 'grid1' | 'grid2';
export type MeshPaths = Record<MeshLayer, string>;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = (a: V3): V3 => { const l = Math.sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function ring([x, b, hw, bl, rz, rw]: (typeof SECTIONS)[number]): V3[] {
  const side = (k: number): V3[] => [[x, k * hw * 0.9, b], [x, k * hw, b + (bl - b) * 0.45], [x, k * hw * 0.97, bl], [x, k * (rw + (hw - rw) * 0.35), bl + (rz - bl) * 0.18], [x, k * rw, rz]];
  return [...side(1), [x, 0, rz + 0.03] as V3, ...side(-1).reverse()];
}

export type MeshOpts = { eye?: V3; target?: V3; fill?: number; cy?: number; grid?: boolean };

/** Rear three-quarter view from the driver's side (camera behind-left, slightly above). */
export const REAR_THREE_QUARTER: Pick<MeshOpts, 'eye' | 'target'> = { eye: [7.4, -4.7, 1.75], target: [2.1, 0, 0.6] };

/** Project the mesh into a width × height box. Pure and deterministic: memoise on (width, height). */
export function rz34Paths(W: number, H: number, opt: MeshOpts = {}): MeshPaths {
  const eye = opt.eye ?? REAR_THREE_QUARTER.eye!, tgt = opt.target ?? REAR_THREE_QUARTER.target!;
  const f = nrm(sub(tgt, eye)), r = nrm(cross(f, [0, 0, 1])), u = cross(r, f);
  const P = (p: V3): V3 => { const d = sub(p, eye), z = dot(d, f); return [dot(d, r) / z, -dot(d, u) / z, z]; };
  const L: Record<MeshLayer, Seg[]> = { fill0: [], fill1: [], fill2: [], near: [], far: [], arch: [], wheel: [], dlo: [], lampfill: [], light: [], drive: [], engine: [], intake: [], grid0: [], grid1: [], grid2: [] };
  const seg = (k: MeshLayer, a: V3, b: V3) => L[k].push([a, b]);
  const rings = SECTIONS.map(ring);
  const light = nrm([0.3, -0.5, 0.8]);
  // body shading: quads between neighbouring rings, three brightness steps from a fixed light
  for (let q = 0; q < rings.length - 1; q++) for (let i = 0; i < rings[q].length - 1; i++) {
    const a = rings[q][i], b = rings[q][i + 1], c = rings[q + 1][i + 1], d = rings[q + 1][i];
    let n = nrm(cross(sub(b, a), sub(d, a)));
    const cen: V3 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2];
    if (dot(n, sub(eye, cen)) < 0) n = [-n[0], -n[1], -n[2]];
    const k = Math.max(0, dot(n, light));
    L[k > 0.75 ? 'fill2' : k > 0.45 ? 'fill1' : 'fill0'].push([a, b, c, d]);
  }
  const body = (a: V3, b: V3) => seg((a[1] + b[1]) / 2 <= 0.15 || (a[0] > 4.3 && b[0] > 4.3) ? 'near' : 'far', a, b);
  rings.forEach((rg) => { for (let i = 0; i < rg.length - 1; i++) body(rg[i], rg[i + 1]); });
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < rings[k].length; i++) body(rings[k][i], rings[k + 1][i]);
  const circ = (c: V3, rad: number, n: number, a0: number, a1: number, k: MeshLayer) => {
    const pts: V3[] = [];
    for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; pts.push([c[0] + rad * Math.cos(a), c[1], c[2] + rad * Math.sin(a)]); }
    for (let j = 0; j < n; j++) seg(k, pts[j], pts[j + 1]);
  };
  ([[FRONT_AXLE_X, -0.86, 0.34], [FRONT_AXLE_X, 0.86, 0.34], [REAR_AXLE_X, -0.88, 0.345], [REAR_AXLE_X, 0.88, 0.345]] as V3[]).forEach((c) => {
    const far = c[1] > 0, k: MeshLayer = far ? 'far' : 'wheel';
    circ(c, 0.34, 28, 0, 2 * Math.PI, k); circ(c, 0.23, 22, 0, 2 * Math.PI, k);
    for (let s = 0; s < 5; s++) { const a = (s * 2 * Math.PI) / 5; seg(k, [c[0] + 0.05 * Math.cos(a), c[1], c[2] + 0.05 * Math.sin(a)], [c[0] + 0.23 * Math.cos(a), c[1], c[2] + 0.23 * Math.sin(a)]); }
    circ([c[0], c[1] * 1.04, c[2]], 0.4, 16, 0.15, Math.PI - 0.15, far ? 'far' : 'arch');
  });
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, k: MeshLayer) => {
    const p: V3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].forEach(([a, b]) => seg(k, p[a], p[b]));
  };
  // VR30DDTT block, its two turbos and the front intercooler / intake path (boost visualisation only)
  box(0.75, 1.45, -0.32, 0.32, 0.28, 0.68, 'engine');
  circ([1.25, -0.45, 0.42], 0.09, 12, 0, 2 * Math.PI, 'intake'); circ([1.25, 0.45, 0.42], 0.09, 12, 0, 2 * Math.PI, 'intake');
  seg('intake', [1.25, -0.45, 0.42], [0.25, -0.35, 0.36]); seg('intake', [1.25, 0.45, 0.42], [0.25, 0.35, 0.36]); box(0.12, 0.24, -0.55, 0.55, 0.24, 0.48, 'intake');
  // drivetrain centreline: engine → 6MT → propshaft → rear diff → half-shafts
  seg('drive', [0.9, 0, 0.45], [1.55, 0, 0.4]); box(1.55, 2.15, -0.13, 0.13, 0.28, 0.44, 'drive'); seg('drive', [2.15, 0, 0.34], [3.32, 0, 0.34]);
  box(3.32, 3.54, -0.13, 0.13, 0.26, 0.42, 'drive'); seg('drive', [REAR_AXLE_X, -0.13, 0.345], [REAR_AXLE_X, -0.8, 0.345]); seg('drive', [REAR_AXLE_X, 0.13, 0.345], [REAR_AXLE_X, 0.8, 0.345]);
  // slim rectangular tail-lamp blades, two per side
  [-1, 1].forEach((k) => {
    const x = 4.385;
    [[0.885, 0.905], [0.845, 0.865]].forEach(([z0, z1]) => {
      const q: V3[] = [[x, k * 0.34, z1], [x, k * 0.8, z1 - 0.01], [x, k * 0.8, z0 - 0.01], [x, k * 0.34, z0]];
      L.lampfill.push(q);
      for (let i = 0; i < 4; i++) seg('light', q[i], q[(i + 1) % 4]);
    });
  });
  // side window outline (the knife-shaped DLO)
  const D: V3[] = [[1.9, -0.87, 0.88], [2.3, -0.62, 1.24], [2.75, -0.575, 1.3], [3.25, -0.56, 1.2], [3.82, -0.72, 0.975], [3.35, -0.89, 0.925], [1.9, -0.87, 0.88]];
  for (let i = 0; i < D.length - 1; i++) seg('dlo', D[i], D[i + 1]);

  // fit the body into the box
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  (['near', 'far', 'wheel', 'arch'] as MeshLayer[]).forEach((k) => L[k].forEach((s) => s.forEach((p) => { const q = P(p); bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]); bb[2] = Math.max(bb[2], q[0]); bb[3] = Math.max(bb[3], q[1]); })));
  const fill = opt.fill ?? 0.84;
  const sc = Math.min((W * fill) / (bb[2] - bb[0]), (H * fill * 0.92) / (bb[3] - bb[1]));
  const ox = W / 2 - (sc * (bb[0] + bb[2])) / 2, oy = H * (opt.cy ?? 0.5) - (sc * (bb[1] + bb[3])) / 2;
  const T = (p: V3) => { const q = P(p); return `${(ox + sc * q[0]).toFixed(1)} ${(oy + sc * q[1]).toFixed(1)}`; };

  if (opt.grid !== false) {
    const gl = (a: V3, b: V3) => {
      const steps = 10;
      for (let i = 0; i < steps; i++) {
        const p: V3 = [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps, 0];
        const q: V3 = [a[0] + ((b[0] - a[0]) * (i + 1)) / steps, a[1] + ((b[1] - a[1]) * (i + 1)) / steps, 0];
        const zp = P(p)[2], zq = P(q)[2];
        if (zp < 1.2 || zq < 1.2) continue;
        const d = (zp + zq) / 2;
        L[d < 7 ? 'grid0' : d < 10 ? 'grid1' : 'grid2'].push([p, q]);
      }
    };
    for (let x = -3; x <= 8.01; x += 0.55) gl([x, -4.4, 0], [x, 4.4, 0]);
    for (let y = -4.4; y <= 4.41; y += 0.55) gl([-3, y, 0], [8, y, 0]);
  }
  const out = {} as MeshPaths;
  (Object.keys(L) as MeshLayer[]).forEach((k) => { out[k] = L[k].map((s) => 'M' + s.map(T).join('L') + (s.length > 2 ? 'Z' : '')).join(''); });
  return out;
}
