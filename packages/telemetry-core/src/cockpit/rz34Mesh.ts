/**
 * RZ34 (2025 Nissan Z) sculpted vehicle stage for the phone landscape cockpit and ZLink Studio Replay.
 *
 * Built from the published dimensions (length 4,380 mm, width 1,845 mm, height 1,315 mm, wheelbase
 * 2,550 mm): cross-sections from nose to tail give the long hood, the low fastback roof that peaks over
 * the B-pillar and slopes into a short ducktail deck, and the wide rear haunches. Sections are smoothed
 * (Catmull-Rom) into a dense shell, back faces are culled so the far side never bleeds through, and the
 * visible faces are shaded in five steps from a fixed key light. Only a few contour lines are drawn
 * (silhouette, shoulder, beltline, roof edge, the katana roof blade, deck edge). Not a licensed or scanned
 * model: an original schematic drawn as 2D SVG paths through a fixed camera, so it costs nothing per frame.
 * Renderers paint the layers in STAGE_ORDER with stageStyle(); only the highlight state changes at runtime.
 *
 * Coordinates: x along the car (0 = front bumper, 4.38 = rear), y across (+ = right side), z up, metres.
 */
type V3 = [number, number, number];
type Seg = V3[];

/** [x, sill z, body half-width, beltline z, roof z, roof half-width] */
const SECTIONS: [number, number, number, number, number, number][] = [
  [0, 0.26, 0.72, 0.55, 0.58, 0.46], [0.16, 0.18, 0.86, 0.63, 0.67, 0.56], [0.55, 0.15, 0.905, 0.7, 0.73, 0.6],
  [1.05, 0.15, 0.905, 0.77, 0.79, 0.62], [1.55, 0.155, 0.9, 0.83, 0.85, 0.64], [1.9, 0.155, 0.9, 0.86, 0.97, 0.63],
  [2.2, 0.155, 0.9, 0.875, 1.19, 0.6], [2.55, 0.155, 0.905, 0.885, 1.315, 0.565], [2.95, 0.155, 0.915, 0.895, 1.28, 0.55],
  [3.35, 0.16, 0.95, 0.905, 1.165, 0.55], [3.75, 0.19, 0.945, 0.915, 1.04, 0.58], [4.05, 0.23, 0.915, 0.93, 0.975, 0.67],
  [4.24, 0.28, 0.87, 0.95, 0.985, 0.73], [4.38, 0.34, 0.8, 0.9, 0.93, 0.7],
];
export const FRONT_AXLE_X = 0.88;
export const REAR_AXLE_X = 3.43; // 2,550 mm wheelbase

export type MeshLayer =
  | 'shadow' | 'grid0' | 'grid1' | 'grid2' | 'tireFar' | 'shell' | 'shade0' | 'shade1' | 'shade2' | 'shade3' | 'shade4'
  | 'glass' | 'sil' | 'contour' | 'katana' | 'well' | 'tire' | 'rim' | 'spoke' | 'lampfill' | 'light'
  | 'engine' | 'intake' | 'drive';
export type MeshPaths = Record<MeshLayer, string>;
/** Paint order, back to front. */
export const STAGE_ORDER: MeshLayer[] = ['shadow', 'grid2', 'grid1', 'grid0', 'tireFar', 'shell', 'shade0', 'shade1', 'shade2', 'shade3', 'shade4', 'glass', 'well', 'tire', 'rim', 'spoke', 'sil', 'contour', 'katana', 'lampfill', 'light', 'engine', 'intake', 'drive'];

export type StageFx = { drive: boolean; intake: number; wheels: boolean; engine: boolean };
export type LayerPaint = { fill?: string; fillOpacity?: number; stroke?: string; strokeOpacity?: number; strokeWidth?: number; glow?: boolean; gradient?: 'shadow' };
export const BODY = '#0D0F13';
export const LAMP = '#FF2A3D';
/**
 * How each layer is painted. Drivetrain, intake and engine accents are an x-ray visualisation drawn over
 * the shell: near-invisible at rest, lit only while a verified shift (drive), measured boost (intake) or
 * a running engine (engine) says so. Wheel rims light while the car is moving (vehicle speed, not
 * individual wheel speeds).
 */
export function stageStyle(fx: StageFx, accent: string): Partial<Record<MeshLayer, LayerPaint>> {
  const boost = Math.max(0, Math.min(1, fx.intake));
  return {
    shadow: { gradient: 'shadow' },
    grid2: { stroke: '#fff', strokeOpacity: 0.02 }, grid1: { stroke: '#fff', strokeOpacity: 0.035 }, grid0: { stroke: '#fff', strokeOpacity: 0.05 },
    tireFar: { fill: '#040506' },
    shell: { fill: BODY, stroke: BODY, strokeWidth: 0.8 },
    shade0: { fill: '#0F1217' }, shade1: { fill: '#141820' }, shade2: { fill: '#191D26' }, shade3: { fill: '#1F242F' }, shade4: { fill: '#272D3A' },
    glass: { fill: '#07080B', fillOpacity: 0.92, stroke: '#3A4150', strokeOpacity: 0.7, strokeWidth: 0.8 },
    well: { fill: '#040506' },
    tire: { fill: '#08090B', stroke: '#2A2F38', strokeWidth: 1 },
    rim: { stroke: fx.wheels ? accent : '#AEB4BE', strokeOpacity: fx.wheels ? 0.95 : 0.7, strokeWidth: 1.1 },
    spoke: { stroke: fx.wheels ? accent : '#8D94A0', strokeOpacity: fx.wheels ? 0.85 : 0.6, strokeWidth: 1 },
    sil: { stroke: '#C9CED6', strokeOpacity: 0.5, strokeWidth: 1.1 },
    contour: { stroke: '#C9CED6', strokeOpacity: 0.22, strokeWidth: 0.8 },
    katana: { stroke: '#E4E7EC', strokeOpacity: 0.75, strokeWidth: 1.6 },
    lampfill: { fill: LAMP, fillOpacity: 0.85, glow: true },
    light: { stroke: '#FF6B78', strokeWidth: 0.8 },
    engine: { stroke: accent, strokeOpacity: fx.engine ? 0.1 : 0.04, strokeWidth: 1 },
    intake: { stroke: accent, strokeOpacity: 0.06 + 0.9 * boost, strokeWidth: 1.4, glow: boost > 0.15 },
    drive: { stroke: accent, strokeOpacity: fx.drive ? 1 : 0.07, strokeWidth: fx.drive ? 2 : 1, glow: fx.drive },
  };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = (a: V3): V3 => { const l = Math.sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

type Sec = (typeof SECTIONS)[number];
/** Catmull-Rom through the sections, `per` steps per span: a smooth shell instead of 14 hard rings. */
function smoothSections(per: number): Sec[] {
  const out: Sec[] = [];
  const n = SECTIONS.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = SECTIONS[Math.max(0, i - 1)], p1 = SECTIONS[i], p2 = SECTIONS[i + 1], p3 = SECTIONS[Math.min(n - 1, i + 2)];
    for (let s = 0; s < per; s++) {
      const t = s / per, t2 = t * t, t3 = t2 * t;
      out.push(p1.map((_, k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)) as unknown as Sec);
    }
  }
  out.push(SECTIONS[n - 1]);
  return out;
}

/** Ring indices (per side, from the sill up): 0 sill, 1 rocker, 2 door, 3 shoulder, 4 belt, 5 cant, 6 roof edge. */
const BELT = 4, SHOULDER = 3, ROOF_EDGE = 6;
function ring([x, b, hw, bl, rz, rw]: Sec): V3[] {
  const side = (k: number): V3[] => [
    [x, k * hw * 0.9, b], [x, k * hw * 0.975, b + (bl - b) * 0.18], [x, k * hw, b + (bl - b) * 0.5], [x, k * hw * 0.995, b + (bl - b) * 0.8],
    [x, k * hw * 0.965, bl], [x, k * (rw + (hw - rw) * 0.45), bl + (rz - bl) * 0.22], [x, k * rw, rz - 0.015],
  ];
  return [...side(-1), [x, 0, rz + 0.025] as V3, ...side(1).reverse()];
}

export type MeshOpts = { eye?: V3; target?: V3; fill?: number; cy?: number; grid?: boolean };

/** Rear three-quarter view from the driver's side (camera behind-left, slightly above). */
export const REAR_THREE_QUARTER: Pick<MeshOpts, 'eye' | 'target'> = { eye: [7.4, -4.7, 1.75], target: [2.1, 0, 0.6] };

/** Project the stage into a width × height box. Pure and deterministic: memoise on (width, height). */
export function rz34Paths(W: number, H: number, opt: MeshOpts = {}): MeshPaths {
  const eye = opt.eye ?? REAR_THREE_QUARTER.eye!, tgt = opt.target ?? REAR_THREE_QUARTER.target!;
  const f = nrm(sub(tgt, eye)), r = nrm(cross(f, [0, 0, 1])), u = cross(r, f);
  const P = (p: V3): V3 => { const d = sub(p, eye), z = dot(d, f); return [dot(d, r) / z, -dot(d, u) / z, z]; };
  const L = Object.fromEntries(STAGE_ORDER.map((k) => [k, [] as Seg[]])) as Record<MeshLayer, Seg[]>;
  const seg = (k: MeshLayer, a: V3, b: V3) => L[k].push([a, b]);
  const poly = (k: MeshLayer, pts: V3[]) => L[k].push(pts);

  const secs = smoothSections(3);
  const rings = secs.map(ring);
  const N = rings[0].length;
  const key = nrm([0.35, -0.55, 0.75]);
  const axisZ = 0.55;
  const facing = (pts: V3[], outward: V3) => {
    const c = mul(pts.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / pts.length);
    let n = nrm(cross(sub(pts[1], pts[0]), sub(pts[pts.length - 1], pts[0])));
    if (dot(n, outward) < 0) n = mul(n, -1);
    return { n, front: dot(n, sub(eye, c)) > 0 };
  };
  // shell quads between neighbouring rings; cull the back faces, shade the rest
  const front: boolean[][] = [];
  for (let q = 0; q < rings.length - 1; q++) {
    front.push([]);
    for (let i = 0; i < N - 1; i++) {
      const a = rings[q][i], b = rings[q][i + 1], c = rings[q + 1][i + 1], d = rings[q + 1][i];
      const mid = mul(add(add(a, b), add(c, d)), 0.25);
      const { n, front: fr } = facing([a, b, c, d], [0, mid[1], mid[2] - axisZ]);
      front[q].push(fr);
      if (!fr) continue;
      poly('shell', [a, b, c, d]);
      const lit = Math.max(0, dot(n, key)) * 0.85 + 0.15 * Math.max(0, n[2]);
      poly(lit > 0.72 ? 'shade4' : lit > 0.56 ? 'shade3' : lit > 0.4 ? 'shade2' : lit > 0.24 ? 'shade1' : 'shade0', [a, b, c, d]);
    }
  }
  // tail (rear fascia) and nose caps
  const capRear = rings[rings.length - 1], capFront = rings[0];
  const rearCap = facing(capRear, [1, 0, 0]);
  if (rearCap.front) { poly('shell', capRear); poly('shade1', capRear); }
  const frontCap = facing(capFront, [-1, 0, 0]);
  if (frontCap.front) { poly('shell', capFront); poly('shade2', capFront); }

  // silhouette: edges where a visible face meets a culled one (or the open bottom / cap boundary)
  const isFront = (q: number, i: number) => q >= 0 && q < front.length && i >= 0 && i < N - 1 && front[q][i];
  for (let q = 0; q < rings.length - 1; q++) for (let i = 0; i < N - 1; i++) {
    if (!front[q][i]) continue;
    if (!isFront(q, i - 1)) seg('sil', rings[q][i], rings[q + 1][i]);
    if (!isFront(q, i + 1)) seg('sil', rings[q][i + 1], rings[q + 1][i + 1]);
    if (q === front.length - 1 && !rearCap.front) seg('sil', rings[q + 1][i], rings[q + 1][i + 1]);
    if (q === 0 && !frontCap.front) seg('sil', rings[0][i], rings[0][i + 1]);
  }
  if (rearCap.front) for (let i = 0; i < N - 1; i++) seg('contour', capRear[i], capRear[i + 1]);
  // feature lines along the body on visible faces only: shoulder, beltline, roof edge on each side
  const sideIdx = (k: number, j: number) => (k < 0 ? j : N - 1 - j);
  for (const k of [-1, 1]) for (const j of [SHOULDER, BELT, ROOF_EDGE]) {
    const i = sideIdx(k, j);
    for (let q = 0; q < rings.length - 1; q++) if (isFront(q, i) || isFront(q, i - 1)) seg('contour', rings[q][i], rings[q + 1][i]);
  }
  // ducktail deck edge: the cross-section where the deck turns down into the tail
  const deckQ = rings.findIndex((_, q) => secs[q][0] >= 4.24);
  if (deckQ > 0) for (let i = 0; i < N - 1; i++) if (isFront(Math.min(deckQ, front.length - 1), i)) seg('contour', rings[deckQ][i], rings[deckQ][i + 1]);

  // katana roof blade: the bright trim that runs along the near roof edge from the A-pillar to the hatch
  const kat: V3[] = [];
  secs.forEach((s, q) => { if (s[0] >= 1.95 && s[0] <= 3.9) { const p = rings[q][sideIdx(-1, ROOF_EDGE)]; kat.push([p[0], p[1] * 1.01, p[2] + 0.005]); } });
  for (let i = 0; i < kat.length - 1; i++) seg('katana', kat[i], kat[i + 1]);

  // side glass (the knife-shaped DLO), near side, sitting just proud of the shell
  const D: V3[] = [[1.92, -0.88, 0.885], [2.28, -0.64, 1.21], [2.72, -0.585, 1.285], [3.22, -0.57, 1.19], [3.8, -0.74, 0.975], [3.35, -0.9, 0.93]];
  poly('glass', D);

  // wheels: a dark well, the tyre, a lit rim and ten twin spokes on the near side; far tyres only peek out
  const disc = (c: V3, rad: number, n: number): V3[] => Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI; return [c[0] + rad * Math.cos(a), c[1], c[2] + rad * Math.sin(a)] as V3; });
  const arch = (c: V3, rad: number): V3[] => { const pts: V3[] = []; for (let i = 0; i <= 18; i++) { const a = Math.PI * (i / 18); pts.push([c[0] + rad * Math.cos(a), c[1], c[2] + rad * Math.sin(a) * 1.02]); } pts.push([c[0] - rad, c[1], 0.15], [c[0] + rad, c[1], 0.15]); return pts; };
  ([[FRONT_AXLE_X, 0.86, 0.34], [REAR_AXLE_X, 0.9, 0.345]] as V3[]).forEach((c) => poly('tireFar', disc(c, 0.34, 28)));
  ([[FRONT_AXLE_X, -0.865, 0.34], [REAR_AXLE_X, -0.905, 0.345]] as V3[]).forEach((c) => {
    const wellC: V3 = [c[0], c[1] - 0.005, c[2]];
    const a = arch(wellC, 0.4); poly('well', [...a.slice(0, 19), [c[0] - 0.4, c[1], 0.15], [c[0] + 0.4, c[1], 0.15]]);
    const o: V3 = [c[0], c[1] - 0.02, c[2]];
    poly('tire', disc(o, 0.335, 32));
    const rim = disc([o[0], o[1] - 0.005, o[2]], 0.235, 32); rim.push(rim[0]);
    for (let i = 0; i < rim.length - 1; i++) seg('rim', rim[i], rim[i + 1]);
    const hub = disc([o[0], o[1] - 0.01, o[2]], 0.045, 12); hub.push(hub[0]);
    for (let i = 0; i < hub.length - 1; i++) seg('rim', hub[i], hub[i + 1]);
    for (let s = 0; s < 10; s++) {
      const a = (s / 10) * 2 * Math.PI + (s % 2 ? 0.07 : -0.07);
      seg('spoke', [o[0] + 0.05 * Math.cos(a), o[1] - 0.01, o[2] + 0.05 * Math.sin(a)], [o[0] + 0.225 * Math.cos(a), o[1] - 0.006, o[2] + 0.225 * Math.sin(a)]);
    }
  });

  // signature horizontal tail-lamp blades: two slim bars per side, joined across the hatch by a thin bar
  const xT = 4.39;
  [-1, 1].forEach((k) => {
    [[0.885, 0.905], [0.85, 0.866]].forEach(([z0, z1]) => {
      const q: V3[] = [[xT, k * 0.3, z1], [xT, k * 0.79, z1 - 0.008], [xT, k * 0.79, z0 - 0.008], [xT, k * 0.3, z0]];
      poly('lampfill', q);
      for (let i = 0; i < 4; i++) seg('light', q[i], q[(i + 1) % 4]);
    });
  });
  poly('lampfill', [[xT, -0.3, 0.9], [xT, 0.3, 0.9], [xT, 0.3, 0.893], [xT, -0.3, 0.893]]);

  // x-ray accents: VR30DDTT outline, twin turbos + charge path, 6MT → propshaft → diff → half-shafts
  const ring3 = (c: V3, rad: number, n: number, plane: 'yz' | 'xz') => { const pts: V3[] = []; for (let i = 0; i <= n; i++) { const a = (i / n) * 2 * Math.PI; pts.push(plane === 'xz' ? [c[0] + rad * Math.cos(a), c[1], c[2] + rad * Math.sin(a)] : [c[0], c[1] + rad * Math.cos(a), c[2] + rad * Math.sin(a)]); } return pts; };
  const line = (k: MeshLayer, pts: V3[]) => { for (let i = 0; i < pts.length - 1; i++) seg(k, pts[i], pts[i + 1]); };
  line('engine', [[0.8, -0.28, 0.32], [0.8, -0.28, 0.62], [1.42, -0.28, 0.62], [1.42, -0.28, 0.32], [0.8, -0.28, 0.32]]);
  line('engine', [[0.8, 0.28, 0.62], [1.42, 0.28, 0.62]]); line('engine', [[0.8, -0.28, 0.62], [0.8, 0.28, 0.62]]); line('engine', [[1.42, -0.28, 0.62], [1.42, 0.28, 0.62]]);
  line('intake', ring3([1.25, -0.45, 0.42], 0.085, 14, 'xz')); line('intake', ring3([1.25, 0.45, 0.42], 0.085, 14, 'xz'));
  line('intake', [[1.25, -0.45, 0.42], [0.7, -0.42, 0.38], [0.22, -0.32, 0.36], [0.22, 0.32, 0.36], [0.7, 0.42, 0.38], [1.25, 0.45, 0.42]]);
  line('drive', [[0.9, 0, 0.45], [1.55, 0, 0.4], [2.15, 0, 0.36], [3.32, 0, 0.34]]);
  line('drive', ring3([3.43, 0, 0.34], 0.09, 16, 'yz'));
  line('drive', [[REAR_AXLE_X, -0.09, 0.345], [REAR_AXLE_X, -0.8, 0.345]]); line('drive', [[REAR_AXLE_X, 0.09, 0.345], [REAR_AXLE_X, 0.8, 0.345]]);

  // floor: a soft contact shadow under the car; a faint grid that fades with distance
  poly('shadow', Array.from({ length: 40 }, (_, i) => { const a = (i / 40) * 2 * Math.PI; return [2.2 + 2.75 * Math.cos(a), 1.35 * Math.sin(a), 0] as V3; }));

  // fit the body into the box
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  (['shell', 'tire', 'tireFar'] as MeshLayer[]).forEach((k) => L[k].forEach((s) => s.forEach((p) => { const q = P(p); bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]); bb[2] = Math.max(bb[2], q[0]); bb[3] = Math.max(bb[3], q[1]); })));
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
        const rr = Math.hypot((p[0] + q[0]) / 2 - 2.2, (p[1] + q[1]) / 2);
        if (rr > 6) continue; // radial fade: nothing past 6 m from the car
        L[rr < 3.2 ? 'grid0' : rr < 4.6 ? 'grid1' : 'grid2'].push([p, q]);
      }
    };
    for (let x = -2.5; x <= 7.01; x += 0.6) gl([x, -4.2, 0], [x, 4.2, 0]);
    for (let y = -4.2; y <= 4.21; y += 0.6) gl([-2.5, y, 0], [7, y, 0]);
  }
  const out = {} as MeshPaths;
  (Object.keys(L) as MeshLayer[]).forEach((k) => { out[k] = L[k].map((s) => 'M' + s.map(T).join('L') + (s.length > 2 ? 'Z' : '')).join(''); });
  return out;
}
