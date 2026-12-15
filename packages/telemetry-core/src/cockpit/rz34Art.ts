/**
 * RZ34 stage art: the 2025 Nissan Z (Performance) as layered vector paths, built from one body model and
 * drawn through a fixed camera. Pure geometry, no rendering: returns SVG path strings in an 820 × 420 model
 * box, which the phone stage and ZLink Studio scale to fit. Layers are painted in ART_ORDER.
 *
 * Proportions are traced from a straight side-profile photo (wheelbase, overhangs, long hood, fastback
 * roofline, hatch angle, rear fender) and a rear three-quarter photo (rear deck, paired taillamps inside a
 * full-width dark band, bumper depth, haunches), scaled to the published size (4,380 mm long, 1,845 mm wide,
 * about 1,315 mm tall).
 *
 * Body coordinates: f = 0 front bumper … 1 rear bumper, h = height above ground (m), w = 0 near side … 1 far side.
 * Cameras: 'rear34' (the cockpit stage: rear face on the left, hood running away to the right, seen from a
 * little above) and 'side' (orthographic straight profile, front on the right, for the silhouette check).
 */

export const ART_W = 820;
export const ART_H = 420;
export type ArtCam = 'rear34' | 'side';

type Pt = [number, number];
type Cam = { x0: number; len: number; gF: number; gR: number; sF: number; sR: number; dx: number; dy: number };
const CAM: Record<ArtCam, Cam> = {
  // x0 = near rear corner; len = projected length; g* = ground y at front/rear; s* = px per metre of height
  rear34: { x0: 250, len: 330, gF: 300, gR: 345, sF: 90, sR: 165, dx: -215, dy: -13 },
  side: { x0: 90, len: 640, gF: 340, gR: 340, sF: 146, sR: 146, dx: 0, dy: 0 },
};

/** Project a body point through a camera (perspective along the length: the rear is nearer). */
export function proj(f: number, h: number, w = 0, cam: ArtCam = 'rear34'): Pt {
  const c = CAM[cam];
  const p = c.sR / c.sF - 1; // perspective strength
  const u = 1 - f; // 0 at the rear bumper, 1 at the nose
  const t = (u * (1 + p)) / (1 + p * u); // 0 at the rear, 1 at the nose, compressed towards the nose
  const s = c.sR / (1 + p * u), k = s / c.sR;
  const x = c.x0 + c.len * t + c.dx * w * k;
  const y = c.gR + (c.gF - c.gR) * t - h * s + c.dy * w * k;
  return [x, y];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const ptS = (p: Pt) => `${r1(p[0])} ${r1(p[1])}`;
function poly(pts: Pt[], close = true) { return `M${pts.map(ptS).join('L')}${close ? 'Z' : ''}`; }
/** Smooth Catmull-Rom curve through points, as cubic Béziers (absolute commands only). */
function smooth(pts: Pt[], close = false, tension = 0.5): string {
  if (pts.length < 3) return poly(pts, close);
  const n = pts.length, at = (i: number) => (close ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  let d = `M${ptS(pts[0])}`;
  const segs = close ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2), t = tension / 3;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];
    d += `C${ptS(c1)} ${ptS(c2)} ${ptS(p2)}`;
  }
  return close ? `${d}Z` : d;
}
/** Continue a path with a smooth curve (drops the curve's own M). */
const cont = (pts: Pt[]) => smooth(pts).replace(/^M[^C]*/, 'L' + ptS(pts[0]));

// ---- body model (traced) ---------------------------------------------------------------------------------
const LEN_M = 4.38;
const HOOD: [number, number][] = [[0, 0.52], [0.012, 0.6], [0.05, 0.67], [0.13, 0.78], [0.235, 0.86], [0.35, 0.895]];
const SHOULDER: [number, number][] = [[0.35, 0.895], [0.5, 0.9], [0.66, 0.905], [0.78, 0.9], [0.88, 0.885], [0.95, 0.868]];
const ROOF: [number, number][] = [[0.36, 0.91], [0.42, 1.06], [0.49, 1.2], [0.58, 1.25], [0.66, 1.225], [0.71, 1.185], [0.77, 1.11], [0.83, 1.035], [0.88, 0.96], [0.92, 0.905], [0.96, 0.87], [0.985, 0.858]];
const GH = 0.19; // greenhouse tumblehome (w inset of the roof edges)
const WHEELS = { front: 0.2, rear: 0.795, r: 0.335 };
const ARCH_R = 0.372;
/** Near rear edge, top → bottom: deck corner, shoulder, widest at the lamps and bumper, tucked lower corner. */
const REAR_EDGE: [number, number, number][] = [[0.982, 0.862, 0.17], [0.99, 0.82, 0.07], [0.998, 0.74, 0.015], [1, 0.62, 0], [1, 0.47, 0.005], [0.992, 0.3, 0.03], [0.975, 0.17, 0.1]];
const farW = (e: [number, number, number]): [number, number, number] => [e[0], e[1], 1 - e[2]];

/** A circle in the near side plane (f along the length, h up), sampled so perspective stays correct. */
function sideCircle(P: (f: number, h: number, w?: number) => Pt, fc: number, hc: number, r: number, w: number, a0 = 0, a1 = Math.PI * 2, n = 40): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push(P(fc + (r / LEN_M) * Math.cos(a), hc + r * Math.sin(a), w)); }
  return out;
}
const deg = (d: number) => (d * Math.PI) / 180;

export type ArtLayer =
  | 'floor' | 'grid' | 'shadow' | 'farTire' | 'top' | 'greenhouse' | 'roof' | 'rear' | 'bumper' | 'diffuser' | 'exhaust' | 'band' | 'lamps'
  | 'pillar' | 'wells' | 'side' | 'sideShade' | 'haunch' | 'glass' | 'trim' | 'mirror' | 'tires' | 'rims' | 'spokes' | 'hubs'
  | 'contours' | 'rim' | 'xDrive';

export const ART_ORDER: ArtLayer[] = [
  'floor', 'grid', 'shadow', 'farTire', 'top', 'greenhouse', 'roof', 'rear', 'bumper', 'diffuser', 'exhaust', 'band', 'lamps',
  'pillar', 'wells', 'side', 'sideShade', 'haunch', 'glass', 'trim', 'mirror', 'tires', 'rims', 'spokes', 'hubs', 'contours', 'rim', 'xDrive',
];
/** Layers that make up the body outline (used for the flat silhouette and the fit box). */
export const BODY_LAYERS: ArtLayer[] = ['top', 'greenhouse', 'roof', 'rear', 'bumper', 'pillar', 'wells', 'side', 'glass', 'mirror', 'tires'];

const cache: Partial<Record<ArtCam, Record<ArtLayer, string>>> = {};
/** All layers as SVG path data in the 820 × 420 model box. */
export function rz34Art(cam: ArtCam = 'rear34'): Record<ArtLayer, string> {
  const hit = cache[cam]; if (hit) return hit;
  const P = (f: number, h: number, w = 0) => proj(f, h, w, cam);
  const L = {} as Record<ArtLayer, string>;

  // floor: a soft pool under the car; a very faint grid on the ground plane; contact shadow
  L.floor = smooth([P(-0.25, 0, -0.5), P(0.5, 0, -0.9), P(1.25, 0, -0.5), P(1.35, 0, 0.5), P(1.25, 0, 1.5), P(0.5, 0, 1.9), P(-0.25, 0, 1.5), P(-0.35, 0, 0.5)], true);
  let g = '';
  for (let w = -1.5; w <= 2.5; w += 0.5) g += `M${ptS(P(-0.3, 0, w))}L${ptS(P(1.3, 0, w))}`;
  for (let f = -0.3; f <= 1.31; f += 0.2) g += `M${ptS(P(f, 0, -1.5))}L${ptS(P(f, 0, 2.5))}`;
  L.grid = g;
  L.shadow = smooth([P(-0.02, 0, 0.05), P(0.5, 0, -0.06), P(1.02, 0, 0.0), P(1.04, 0, 0.5), P(1.02, 0, 1.0), P(0.5, 0, 1.06), P(-0.02, 0, 0.95)], true);

  // far-side tyres (only the bottoms show under the body)
  L.farTire = poly(sideCircle(P, WHEELS.rear, WHEELS.r, WHEELS.r, 0.9)) + poly(sideCircle(P, WHEELS.front, WHEELS.r, WHEELS.r, 0.9));

  // top: hood + fender tops + rear deck between the two shoulder lines
  const nearTop: Pt[] = [...HOOD, ...SHOULDER.slice(1)].map(([f, h]) => P(f, h, 0));
  const farTop: Pt[] = [...HOOD, ...SHOULDER.slice(1)].map(([f, h]) => P(f, h, 1)).reverse();
  L.top = smooth(nearTop) + `L${ptS(P(...REAR_EDGE[0]))}L${ptS(P(...farW(REAR_EDGE[0])))}` + cont(farTop) + 'Z';

  // greenhouse: windshield, roof and hatch between the roof edges (dark glass), roof panel over it
  const roofN = ROOF.map(([f, h]) => P(f, h, GH)), roofF = ROOF.map(([f, h]) => P(f, h, 1 - GH)).reverse();
  L.greenhouse = smooth(roofN) + cont(roofF) + 'Z';
  const mid = ROOF.filter(([f]) => f >= 0.49 && f <= 0.71);
  L.roof = smooth(mid.map(([f, h]) => P(f, h + 0.004, GH + 0.01))) + cont(mid.map(([f, h]) => P(f, h + 0.004, 1 - GH - 0.01)).reverse()) + 'Z';

  // rear face: near edge down, across the bottom, far edge up, deck lip back
  const rn = REAR_EDGE.map((e) => P(...e)), rf = REAR_EDGE.map((e) => P(...farW(e))).reverse();
  L.rear = smooth(rn) + cont(rf) + 'Z';
  // lower bumper (dark), diffuser and twin exits
  const bump = (h: number, w: number): Pt => P(h > 0.32 ? 1 : 0.992 - (0.32 - h) * 0.14, h, w);
  L.bumper = poly([bump(0.36, 0.03), bump(0.36, 0.97), bump(0.18, 0.9), bump(0.18, 0.1)]);
  L.diffuser = poly([P(0.99, 0.29, 0.17), P(0.99, 0.29, 0.83), P(0.976, 0.17, 0.86), P(0.976, 0.17, 0.14)]);
  const exit = (w: number) => { const pts: Pt[] = []; for (let i = 0; i <= 24; i++) { const a = (i / 24) * Math.PI * 2; pts.push(P(0.992, 0.255 + 0.036 * Math.sin(a), w + (0.042 / 1.845) * Math.cos(a))); } return poly(pts); };
  L.exhaust = exit(0.22) + exit(0.78);
  // full-width dark band with the paired three-bar lamps at each end (and the short wrap onto the side)
  L.band = poly([P(1, 0.748, 0.015), P(1, 0.748, 0.985), P(1, 0.632, 0.985), P(1, 0.632, 0.015)]);
  const bar = (wa: number, wb: number, h: number) => `M${ptS(P(1, h, wa))}L${ptS(P(1, h, wb))}`;
  L.lamps = [0.715, 0.69, 0.665].map((h) => bar(0.035, 0.23, h) + bar(0.77, 0.965, h)).join('')
    + `M${ptS(P(1, 0.705, 0))}L${ptS(P(0.972, 0.705, 0))}M${ptS(P(1, 0.675, 0))}L${ptS(P(0.976, 0.675, 0))}`;

  // cabin side (C-pillar and sail panel), the side glass sits on it
  L.pillar = smooth(ROOF.map(([f, h]) => P(f, h, GH))) + cont(SHOULDER.map(([f, h]) => P(f, h, GH * 0.4)).reverse()) + 'Z';

  // wheel wells, then the near side with real arch cut-outs
  L.wells = poly(sideCircle(P, WHEELS.rear, WHEELS.r, ARCH_R, 0.07)) + poly(sideCircle(P, WHEELS.front, WHEELS.r, ARCH_R, 0.07));
  const rearArch = sideCircle(P, WHEELS.rear, WHEELS.r, ARCH_R, 0, deg(-26), deg(206), 30);
  const frontArch = sideCircle(P, WHEELS.front, WHEELS.r, ARCH_R, 0, deg(-33), deg(213), 30);
  const nose: Pt[] = [P(0.045, 0.14), P(0.014, 0.24), P(0.0, 0.38)];
  L.side = smooth([...HOOD, ...SHOULDER.slice(1)].map(([f, h]) => P(f, h, 0)))
    + cont(rn) + `L${ptS(P(0.93, 0.17))}` + rearArch.map((p) => `L${ptS(p)}`).join('')
    + frontArch.map((p) => `L${ptS(p)}`).join('') + `L${ptS(P(0.1, 0.13))}` + nose.map((p) => `L${ptS(p)}`).join('') + 'Z';
  // lower body below the shoulder crease (darker), rear haunch highlight over the rear wheel
  const crease: Pt[] = [[0.03, 0.6], [0.12, 0.7], [0.24, 0.74], [0.38, 0.75], [0.55, 0.745], [0.68, 0.765], [0.8, 0.8], [0.9, 0.795], [0.97, 0.76]].map(([f, h]) => P(f, h));
  L.sideShade = smooth(crease) + `L${ptS(P(0.97, 0.3))}L${ptS(P(0.93, 0.17))}` + rearArch.map((p) => `L${ptS(p)}`).join('')
    + frontArch.map((p) => `L${ptS(p)}`).join('') + `L${ptS(P(0.1, 0.13))}L${ptS(P(0.045, 0.14))}Z`;
  L.haunch = smooth([P(0.64, 0.8), P(0.72, 0.87), P(0.84, 0.885), P(0.95, 0.865), P(0.985, 0.8), P(0.95, 0.74), P(0.84, 0.78), P(0.72, 0.765)], true);

  // side glass (DLO) and the silver sword line sweeping from the window top down to the deck
  const dlo: [number, number][] = [[0.47, 0.905], [0.488, 1.17], [0.58, 1.215], [0.69, 1.15], [0.748, 1.03], [0.67, 0.905]];
  L.glass = smooth(dlo.map(([f, h]) => P(f, h, GH * 0.5)), true, 0.25);
  L.trim = smooth([[0.49, 1.19], [0.58, 1.235], [0.69, 1.17], [0.8, 1.03], [0.9, 0.93], [0.955, 0.885]].map(([f, h]) => P(f, h, GH * 0.5)));
  L.mirror = poly([P(0.44, 0.95, -0.02), P(0.452, 1.02, -0.09), P(0.495, 1.015, -0.1), P(0.5, 0.955, -0.03)]);

  // near wheels: tyre, rim, eight spokes, hub
  const tire = (f: number) => poly(sideCircle(P, f, WHEELS.r, WHEELS.r, 0.01));
  const rimC = (f: number) => poly(sideCircle(P, f, WHEELS.r, 0.245, 0.0));
  L.tires = tire(WHEELS.rear) + tire(WHEELS.front);
  L.rims = rimC(WHEELS.rear) + rimC(WHEELS.front);
  const spokes = (fc: number) => {
    let d = '';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.3, b = 0.11;
      const at = (ang: number, r: number) => P(fc + (r / LEN_M) * Math.cos(ang), WHEELS.r + r * Math.sin(ang), 0);
      d += poly([at(a - 0.18, 0.05), at(a - b, 0.225), at(a + b, 0.225), at(a + 0.18, 0.05)]);
    }
    return d;
  };
  L.spokes = spokes(WHEELS.rear) + spokes(WHEELS.front);
  L.hubs = poly(sideCircle(P, WHEELS.rear, WHEELS.r, 0.045, 0, 0, Math.PI * 2, 16)) + poly(sideCircle(P, WHEELS.front, WHEELS.r, 0.045, 0, 0, Math.PI * 2, 16));

  // sparse silver contours: shoulder crease, door cuts, rocker, rear corner, deck lip
  L.contours = smooth(crease.slice(1, -1))
    + smooth([[0.375, 0.88], [0.385, 0.6], [0.39, 0.3]].map(([f, h]) => P(f, h)))
    + smooth([[0.675, 0.9], [0.68, 0.6], [0.66, 0.3], [0.64, 0.22]].map(([f, h]) => P(f, h)))
    + poly([P(0.29, 0.16), P(0.7, 0.16)], false)
    + smooth(rn.slice(0, 5))
    + poly([P(...REAR_EDGE[0]), P(...farW(REAR_EDGE[0]))], false);
  // restrained neutral rim light: near roofline, hood edge, haunch top
  L.rim = smooth(ROOF.slice(1).map(([f, h]) => P(f, h, GH)))
    + smooth(HOOD.slice(1).map(([f, h]) => P(f, h, 0)))
    + smooth([P(0.7, 0.895), P(0.82, 0.895), P(0.93, 0.875), P(0.985, 0.858, 0.12)]);

  // drivetrain path (hidden at rest): gearbox → propshaft → differential → half-shafts. No boxes.
  const diff: Pt[] = []; for (let i = 0; i <= 20; i++) { const a = (i / 20) * Math.PI * 2; diff.push(P(WHEELS.rear + (0.1 / LEN_M) * Math.cos(a), 0.33, 0.5 + (0.1 / 1.845) * Math.sin(a))); }
  L.xDrive = poly([P(0.4, 0.36, 0.5), P(0.5, 0.33, 0.5), P(WHEELS.rear - 0.025, 0.33, 0.5)], false)
    + poly(diff)
    + poly([P(WHEELS.rear, 0.335, 0.45), P(WHEELS.rear, WHEELS.r, 0.06)], false)
    + poly([P(WHEELS.rear, 0.335, 0.55), P(WHEELS.rear, WHEELS.r, 0.94)], false);

  cache[cam] = L;
  return L;
}

/** Bounding box of the body (not the floor) in the model box, from the path coordinates. */
export function artBox(cam: ArtCam = 'rear34') {
  const L = rz34Art(cam);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of BODY_LAYERS) {
    const nums = (L[k].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) { x0 = Math.min(x0, nums[i]); x1 = Math.max(x1, nums[i]); y0 = Math.min(y0, nums[i + 1]); y1 = Math.max(y1, nums[i + 1]); }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** The car's own extent in the cockpit camera (the floor runs past it and fades). */
export const ART_CAR = artBox('rear34');
/** Fit the car into w × h (centred, uniform scale, `fill` of the tighter side). */
export function artFit(w: number, h: number, fill = 0.9, cam: ArtCam = 'rear34') {
  const b = cam === 'rear34' ? ART_CAR : artBox(cam);
  const k = Math.min(w / b.w, h / b.h) * fill;
  return { k, tx: (w - b.w * k) / 2 - b.x * k, ty: (h - b.h * k) / 2 - b.y * k };
}

export type ArtFx = { drive: boolean; intake?: number; engine?: boolean };
export type ArtPaint = { fill?: string; fillOpacity?: number; stroke?: string; strokeOpacity?: number; strokeWidth?: number; glow?: boolean };
export const ART_BOOST = '#1FD2E8';
/** Gradient ids the renderer must define: zlFloor, zlShadow, zlSide, zlRear, zlTop, zlGlass, zlHaunch. */
export const ART_GRADIENTS = ['zlFloor', 'zlShadow', 'zlSide', 'zlRear', 'zlTop', 'zlGlass', 'zlHaunch'] as const;

/**
 * Paint per layer: graphite body, sparse silver contours, a restrained neutral rim light and a subdued floor.
 * The only event colour is the drivetrain path, lit briefly in the accent for a confirmed shift.
 * `plain` turns the taillights, floor grid and highlight off (recognition check).
 */
export function artStyle(fx: ArtFx, accent: string, plain = false): Partial<Record<ArtLayer, ArtPaint>> {
  return {
    floor: { fill: 'url(#zlFloor)' },
    grid: plain ? undefined : { stroke: '#8C96A6', strokeOpacity: 0.07, strokeWidth: 0.6 },
    shadow: { fill: 'url(#zlShadow)' },
    farTire: { fill: '#050607' },
    top: { fill: 'url(#zlTop)' }, greenhouse: { fill: 'url(#zlGlass)' }, roof: { fill: '#2A2E35' },
    rear: { fill: 'url(#zlRear)' }, bumper: { fill: '#1D2025' }, diffuser: { fill: '#0A0B0D' },
    exhaust: { fill: '#050607', stroke: '#8A9099', strokeWidth: 0.9 },
    band: { fill: '#07080A' },
    lamps: plain ? undefined : { stroke: '#D9303B', strokeWidth: 1.2, glow: true },
    pillar: { fill: '#2C3138' }, wells: { fill: '#040506' },
    side: { fill: 'url(#zlSide)' }, sideShade: { fill: '#0B0D10', fillOpacity: 0.5 }, haunch: { fill: 'url(#zlHaunch)' },
    glass: { fill: 'url(#zlGlass)' },
    trim: { stroke: '#B8BEC8', strokeOpacity: 0.7, strokeWidth: 1.1 },
    mirror: { fill: '#1E2227', stroke: '#3A3F48', strokeWidth: 0.6 },
    tires: { fill: '#0A0B0D', stroke: '#1C1F24' }, rims: { fill: '#101215', stroke: '#646B75', strokeWidth: 1 },
    spokes: { fill: '#3A4049' }, hubs: { fill: '#5A616B' },
    contours: { stroke: '#C8D0DC', strokeOpacity: 0.2, strokeWidth: 0.7 },
    rim: { stroke: '#DCE2EA', strokeOpacity: 0.42, strokeWidth: 1 },
    xDrive: plain ? undefined : { stroke: accent, strokeOpacity: fx.drive ? 0.85 : 0, strokeWidth: 1.2, glow: fx.drive },
  };
}

/** One flat colour for every body layer: the bare silhouette, nothing else. */
export function artSilhouette(color = '#C8CDD4'): Partial<Record<ArtLayer, ArtPaint>> {
  const out: Partial<Record<ArtLayer, ArtPaint>> = {};
  for (const k of BODY_LAYERS) out[k] = { fill: color };
  return out;
}
