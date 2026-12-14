/**
 * RZ34 stage art: a rear three-quarter view of the 2025 Nissan Z built from a small parametric body
 * (proportions from the published dimensions: 4,380 mm long, 1,845 mm wide, 1,315 mm tall, 2,550 mm
 * wheelbase). Pure geometry, no rendering: returns SVG path strings in a fixed 820 × 420 model box,
 * which the phone stage and ZLink Studio scale to fit. Layers are painted in ART_ORDER.
 *
 * Coordinates: f = 0 front bumper … 1 rear bumper, h = height above ground (m), w = 0 near side … 1 far side.
 * The camera sits behind the car, off its near-side rear corner and a little above, so the long hood runs
 * away to the left, the fastback falls to a short deck, and the rear face (slim taillights) faces right.
 */

export const ART_W = 820;
export const ART_H = 420;

type Pt = [number, number];

// projection: length runs left→right, perspective grows towards the rear (closer to the camera)
const X0 = 140, LEN = 372, GROUND_F = 274, GROUND_R = 338, S_F = 85, S_R = 124, DX = 222, DY = -25;
const scaleAt = (f: number) => S_F + (S_R - S_F) * f;
/** Project a body point. */
export function proj(f: number, h: number, w = 0): Pt {
  const s = scaleAt(f), k = s / S_R;
  const x = X0 + LEN * f + DX * w * k;
  const y = GROUND_F + (GROUND_R - GROUND_F) * f - h * s + DY * w * k;
  return [x, y];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const ptS = (p: Pt) => `${r1(p[0])} ${r1(p[1])}`;
/** Polyline through points (closed when `close`). */
function poly(pts: Pt[], close = true) { return `M${pts.map(ptS).join('L')}${close ? 'Z' : ''}`; }
/** Smooth Catmull-Rom curve through points, as cubic Béziers. */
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
const P = (f: number, h: number, w = 0) => proj(f, h, w);
const ell = (c: Pt, rx: number, ry: number) => `M${r1(c[0] - rx)} ${r1(c[1])}a${r1(rx)} ${r1(ry)} 0 1 0 ${r1(rx * 2)} 0a${r1(rx)} ${r1(ry)} 0 1 0 ${r1(-rx * 2)} 0Z`;

// near-side profile (w = 0): nose, long hood, A-pillar base
const HOOD: [number, number][] = [[0.0, 0.56], [0.025, 0.66], [0.08, 0.7], [0.19, 0.745], [0.3, 0.775], [0.42, 0.86]];
// greenhouse (tumblehome: drawn at w = GH)
const GH = 0.1;
const ROOF: [number, number][] = [[0.43, 0.9], [0.5, 1.15], [0.56, 1.29], [0.62, 1.315], [0.68, 1.29], [0.76, 1.2], [0.85, 1.08], [0.93, 1.0], [0.985, 0.975]];
const FRONT_WHEEL = 0.195, REAR_WHEEL = 0.777, TIRE_R = 0.345;

/** Wheel ellipse helper: centre + radii in model px (side plane seen at ~45°, so x is squeezed). */
export function wheel(f: number, w = 0) {
  const c = P(f, TIRE_R, w), r = TIRE_R * scaleAt(f);
  return { c, rx: r * 0.6, ry: r };
}

function spokes(c: Pt, rx: number, ry: number, n: number, inner: number) {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.2, b = a + 0.16;
    const o1: Pt = [c[0] + Math.cos(a) * rx, c[1] + Math.sin(a) * ry], o2: Pt = [c[0] + Math.cos(b) * rx, c[1] + Math.sin(b) * ry];
    const i1: Pt = [c[0] + Math.cos(a + 0.05) * rx * inner, c[1] + Math.sin(a + 0.05) * ry * inner];
    d += `M${ptS(i1)}L${ptS(o1)}L${ptS(o2)}Z`;
  }
  return d;
}

/** 3D wireframe box (12 edges) between two corners in (f, h, w). */
function box(f0: number, f1: number, h0: number, h1: number, w0: number, w1: number) {
  const c = (f: number, h: number, w: number) => P(f, h, w);
  const a = [c(f0, h0, w0), c(f1, h0, w0), c(f1, h1, w0), c(f0, h1, w0)];
  const b = [c(f0, h0, w1), c(f1, h0, w1), c(f1, h1, w1), c(f0, h1, w1)];
  return poly(a) + poly(b) + a.map((p, i) => `M${ptS(p)}L${ptS(b[i])}`).join('');
}

export type ArtLayer =
  | 'grid' | 'shadow' | 'farTire' | 'hood' | 'cabin' | 'roof' | 'hatch' | 'rear' | 'rearLower' | 'tireBack' | 'side' | 'sideShade' | 'haunch'
  | 'glass' | 'glassHi' | 'trim' | 'mirror' | 'arches' | 'tires' | 'rims' | 'spokes' | 'calipers' | 'hubs'
  | 'garnish' | 'lampHousing' | 'lamps' | 'diffuser' | 'exhaust' | 'plate' | 'contours' | 'rim'
  | 'xEngine' | 'xIntake' | 'xDrive';

export const ART_ORDER: ArtLayer[] = [
  'grid', 'shadow', 'farTire', 'hood', 'cabin', 'roof', 'hatch', 'rear', 'rearLower', 'side', 'sideShade', 'haunch', 'glass', 'glassHi', 'trim', 'mirror',
  'arches', 'tireBack', 'tires', 'rims', 'spokes', 'calipers', 'hubs', 'plate', 'diffuser', 'exhaust', 'garnish', 'lampHousing', 'lamps', 'contours', 'rim',
  'xEngine', 'xIntake', 'xDrive',
];

let cached: Record<ArtLayer, string> | null = null;
/** All layers as SVG path data in the 820 × 420 model box. */
export function rz34Art(): Record<ArtLayer, string> {
  if (cached) return cached;
  const L = {} as Record<ArtLayer, string>;

  // floor grid: lines along and across the car on the ground plane, shown fading by the stage
  let g = '';
  for (let w = -3; w <= 4; w += 0.5) g += `M${ptS(P(-0.7, 0, w))}L${ptS(P(1.9, 0, w))}`;
  for (let f = -0.7; f <= 1.9; f += 0.2) g += `M${ptS(P(f, 0, -3))}L${ptS(P(f, 0, 4))}`;
  L.grid = g;
  L.shadow = smooth([P(-0.04, 0, -0.08), P(0.5, 0, -0.14), P(1.06, 0, -0.06), P(1.08, 0, 0.6), P(1.04, 0, 1.12), P(0.5, 0, 1.15), P(-0.02, 0, 1.05)], true);
  { const fw = wheel(REAR_WHEEL, 0.97); L.farTire = ell(fw.c, fw.rx * 0.95, fw.ry * 0.95); }

  // hood top surface (near edge → far edge)
  const hoodNear = HOOD.map(([f, h]) => P(f, h, 0));
  const hoodFar = HOOD.map(([f, h]) => P(f, h - 0.02, 1)).reverse();
  L.hood = smooth(hoodNear) + `L${hoodFar.map(ptS).join('L')}Z`;
  // windshield / cabin front block seen over the hood (dark glass)
  L.cabin = poly([P(0.42, 0.86, 0), P(0.56, 1.29, GH), P(0.56, 1.29, 1 - GH), P(0.42, 0.86, 1)]);
  // roof surface between the two roof edges
  const roofN = ROOF.filter(([f]) => f >= 0.55 && f <= 0.69).map(([f, h]) => P(f, h, GH));
  const roofF = ROOF.filter(([f]) => f >= 0.55 && f <= 0.69).map(([f, h]) => P(f, h, 1 - GH)).reverse();
  L.roof = poly([...roofN, ...roofF]);
  // fastback hatch glass from the roof to the deck
  const hatchN = ROOF.filter(([f]) => f >= 0.68 && f <= 0.93).map(([f, h]) => P(f, h, GH));
  const hatchF = ROOF.filter(([f]) => f >= 0.68 && f <= 0.93).map(([f, h]) => P(f, h, 1 - GH)).reverse();
  L.hatch = smooth(hatchN) + `L${hatchF.map(ptS).join('L')}Z`;

  // rear face: deck lip (ducktail) down to the bumper, full width
  L.rear = poly([P(0.93, 1.0, GH * 0.6), P(1, 0.975, 0.05), P(1, 0.975, 0.95), P(0.93, 1.0, 1 - GH * 0.6), P(0.995, 0.93, 1)], false)
    + `L${ptS(P(1, 0.4, 1))}Q${ptS(P(1, 0.16, 1))} ${ptS(P(0.985, 0.15, 0.93))}L${ptS(P(0.985, 0.15, 0.07))}Q${ptS(P(1, 0.16, 0))} ${ptS(P(1, 0.4, 0))}L${ptS(P(0.995, 0.93, 0))}Z`;
  L.rearLower = `M${ptS(P(1, 0.42, 0))}L${ptS(P(1, 0.42, 1))}L${ptS(P(1, 0.4, 1))}Q${ptS(P(1, 0.16, 1))} ${ptS(P(0.985, 0.15, 0.93))}L${ptS(P(0.985, 0.15, 0.07))}Q${ptS(P(1, 0.16, 0))} ${ptS(P(1, 0.4, 0))}Z`;

  // near side: nose → hood edge → A-pillar → roof edge → fastback → deck → rear corner → rocker
  const top: Pt[] = [...HOOD.map(([f, h]) => P(f, h, 0)), ...ROOF.map(([f, h]) => P(f, h, f > 0.9 ? GH * 0.6 : GH)), P(1, 0.93, 0)];
  const bottom: Pt[] = [P(1, 0.3, 0), P(0.99, 0.14, 0.02), P(0.88, 0.17, 0), P(0.66, 0.17, 0), P(0.3, 0.17, 0), P(0.06, 0.17, 0), P(0.0, 0.24, 0)];
  L.side = `${smooth(top)}L${bottom.map(ptS).join('L')}Z`;
  // lower side in shadow (below the shoulder crease)
  const crease: [number, number][] = [[0.04, 0.6], [0.19, 0.64], [0.32, 0.66], [0.5, 0.68], [0.66, 0.72], [0.78, 0.78], [0.9, 0.79], [1, 0.77]];
  L.sideShade = `${smooth(crease.map(([f, h]) => P(f, h, 0)))}L${bottom.map(ptS).join('L')}Z`;
  // rear haunch highlight over the rear wheel
  L.haunch = smooth([P(0.6, 0.7), P(0.7, 0.8), P(0.8, 0.86), P(0.9, 0.85), P(0.985, 0.82), P(0.95, 0.74), P(0.8, 0.72), P(0.68, 0.68)], true);

  // side glass (DLO) with the pointed rear quarter
  const dlo: [number, number][] = [[0.44, 0.93], [0.5, 1.12], [0.555, 1.245], [0.62, 1.27], [0.68, 1.24], [0.75, 1.15], [0.83, 1.04], [0.79, 1.02], [0.62, 0.98], [0.46, 0.94]];
  L.glass = smooth(dlo.map(([f, h]) => P(f, h, GH * 0.7)), true, 0.3);
  L.glassHi = poly([P(0.5, 1.1, GH * 0.7), P(0.555, 1.23, GH * 0.7), P(0.6, 1.25, GH * 0.7), P(0.53, 1.05, GH * 0.7)]);
  // the signature chrome line over the side glass, sweeping down into the rear quarter
  L.trim = smooth([P(0.5, 1.14, GH * 0.7), P(0.555, 1.262, GH * 0.7), P(0.62, 1.288, GH * 0.7), P(0.69, 1.255, GH * 0.7), P(0.76, 1.16, GH * 0.7), P(0.845, 1.04, GH * 0.7)]);
  L.mirror = smooth([P(0.45, 0.93, -0.02), P(0.47, 0.99, -0.08), P(0.5, 0.99, -0.09), P(0.5, 0.93, -0.03)], true);

  // wheels
  const fw = wheel(FRONT_WHEEL), rw = wheel(REAR_WHEEL);
  const tb = (f: number) => { const w = wheel(f, 0.11); return ell(w.c, w.rx, w.ry); };
  L.tireBack = tb(FRONT_WHEEL) + tb(REAR_WHEEL);
  L.arches = ell(fw.c, fw.rx * 1.14, fw.ry * 1.12) + ell(rw.c, rw.rx * 1.14, rw.ry * 1.12);
  L.tires = ell(fw.c, fw.rx, fw.ry) + ell(rw.c, rw.rx, rw.ry);
  L.rims = ell(fw.c, fw.rx * 0.74, fw.ry * 0.74) + ell(rw.c, rw.rx * 0.74, rw.ry * 0.74);
  L.spokes = spokes(fw.c, fw.rx * 0.72, fw.ry * 0.72, 10, 0.2) + spokes(rw.c, rw.rx * 0.72, rw.ry * 0.72, 10, 0.2);
  const cal = (w: { c: Pt; rx: number; ry: number }) => {
    const a0 = -2.5, a1 = -1.2, pt = (a: number, k: number): Pt => [w.c[0] + Math.cos(a) * w.rx * k, w.c[1] + Math.sin(a) * w.ry * k];
    return `M${ptS(pt(a0, 0.62))}L${ptS(pt(a1, 0.62))}L${ptS(pt(a1, 0.44))}L${ptS(pt(a0, 0.44))}Z`;
  };
  L.calipers = cal(fw) + cal(rw);
  L.hubs = ell(fw.c, fw.rx * 0.13, fw.ry * 0.13) + ell(rw.c, rw.rx * 0.13, rw.ry * 0.13);

  // rear details
  L.plate = poly([P(1, 0.62, 0.39), P(1, 0.62, 0.61), P(1, 0.47, 0.61), P(1, 0.47, 0.39)]);
  L.diffuser = poly([P(0.995, 0.27, 0.12), P(0.995, 0.27, 0.88), P(0.99, 0.14, 0.92), P(0.99, 0.14, 0.08)]);
  const ex = (w: number) => { const c = P(1, 0.22, w); return ell(c, 7.5, 5.6); };
  L.exhaust = ex(0.24) + ex(0.76);
  L.garnish = poly([P(1, 0.865, 0.27), P(1, 0.865, 0.73), P(1, 0.79, 0.73), P(1, 0.79, 0.27)]);
  // slim rectangular taillights; the near one wraps onto the side
  L.lampHousing = poly([P(0.972, 0.875, 0), P(1, 0.875, 0.015), P(1, 0.875, 0.29), P(1, 0.785, 0.29), P(1, 0.785, 0.015), P(0.975, 0.79, 0)])
    + poly([P(1, 0.875, 0.71), P(1, 0.875, 0.985), P(1, 0.785, 0.985), P(1, 0.785, 0.71)]);
  const bar = (wa: number, wb: number, h: number) => `M${ptS(P(1, h, wa))}L${ptS(P(1, h, wb))}`;
  L.lamps = bar(0.03, 0.27, 0.85) + bar(0.03, 0.27, 0.81) + bar(0.73, 0.97, 0.85) + bar(0.73, 0.97, 0.81) + `M${ptS(P(0.976, 0.85, 0))}L${ptS(P(1, 0.85, 0.02))}M${ptS(P(0.978, 0.81, 0))}L${ptS(P(1, 0.81, 0.02))}`;

  // a few crisp contours: door cut, shoulder crease, rocker, rear corner, deck lip, bumper line, hood shut line
  L.contours = smooth(crease.slice(1, -1).map(([f, h]) => P(f, h, 0)), false)
    + poly([P(0.445, 0.9), P(0.44, 0.22)], false) + smooth([P(0.66, 0.96), P(0.665, 0.6), P(0.655, 0.22)], false)
    + poly([P(0.06, 0.2), P(0.66, 0.2)], false)
    + poly([P(1, 0.93, 0), P(1, 0.3, 0)], false)
    + poly([P(1, 0.975, 0.05), P(1, 0.975, 0.95)], false)
    + poly([P(1, 0.42, 0.02), P(1, 0.42, 0.98)], false)
    + smooth([P(0.04, 0.68, 0.25), P(0.2, 0.75, 0.22), P(0.4, 0.84, 0.2)], false)
    + poly([P(0.69, 1.285, GH), P(0.69, 1.285, 1 - GH)], false);
  // rim light along the near roof edge, fastback and rear haunch
  L.rim = smooth(ROOF.slice(1).map(([f, h]) => P(f, h, f > 0.9 ? GH * 0.6 : GH)))
    + smooth([P(0.68, 0.74), P(0.78, 0.82), P(0.9, 0.82), P(1, 0.8)]);

  // x-ray components (hidden at rest; lit briefly by events)
  L.xEngine = box(0.17, 0.37, 0.36, 0.7, 0.28, 0.72) + box(0.2, 0.34, 0.7, 0.76, 0.34, 0.66);
  L.xIntake = ell(P(0.27, 0.42, 0.16), 9, 9) + ell(P(0.27, 0.42, 0.84), 9, 9) + box(0.03, 0.07, 0.26, 0.5, 0.2, 0.8)
    + `M${ptS(P(0.07, 0.4, 0.3))}L${ptS(P(0.26, 0.42, 0.16))}M${ptS(P(0.07, 0.4, 0.7))}L${ptS(P(0.26, 0.42, 0.84))}`;
  L.xDrive = box(0.37, 0.5, 0.28, 0.46, 0.4, 0.6)
    + `M${ptS(P(0.5, 0.33, 0.48))}L${ptS(P(0.74, 0.33, 0.48))}M${ptS(P(0.5, 0.29, 0.52))}L${ptS(P(0.74, 0.29, 0.52))}`
    + box(0.74, 0.81, 0.24, 0.42, 0.4, 0.6)
    + `M${ptS(P(0.777, 0.34, 0.4))}L${ptS(P(0.777, 0.345, 0.02))}M${ptS(P(0.777, 0.34, 0.6))}L${ptS(P(0.777, 0.345, 0.98))}`;
  cached = L;
  return L;
}

/** The car's own extent in the model box (the floor grid runs past it and fades). */
export const ART_CAR = { x: 132, y: 148, w: 604, h: 198 };
/** Fit the car into w × h (centred, uniform scale, `fill` of the tighter side). */
export function artFit(w: number, h: number, fill = 0.9) {
  const k = Math.min(w / ART_CAR.w, h / ART_CAR.h) * fill;
  return { k, tx: (w - ART_CAR.w * k) / 2 - ART_CAR.x * k, ty: (h - ART_CAR.h * k) / 2 - ART_CAR.y * k };
}

export type ArtFx = { drive: boolean; intake: number; engine: boolean };
export type ArtPaint = { fill?: string; fillOpacity?: number; stroke?: string; strokeOpacity?: number; strokeWidth?: number; glow?: boolean };
/** Gradient ids the renderer must define: zlSide, zlRear, zlTop, zlGlass, zlHaunch, zlShadow. */
export const ART_BOOST = '#1FD2E8';
/**
 * Paint per layer: graphite body with soft rim light and a few crisp contours. The x-ray components are
 * invisible at rest and light only while an event says so: a detected shift (drivetrain, accent),
 * measured boost (intake and turbos, boost cyan), the Thermals view (engine, accent).
 */
export function artStyle(fx: ArtFx, accent: string): Partial<Record<ArtLayer, ArtPaint>> {
  const boost = Math.max(0, Math.min(1, fx.intake));
  return {
    grid: { stroke: '#8C96A6', strokeOpacity: 0.16, strokeWidth: 0.6 },
    shadow: { fill: 'url(#zlShadow)' },
    farTire: { fill: '#050607' },
    hood: { fill: 'url(#zlTop)' }, cabin: { fill: '#0B0D10' }, roof: { fill: 'url(#zlTop)' }, hatch: { fill: 'url(#zlGlass)' },
    rear: { fill: 'url(#zlRear)' }, rearLower: { fill: '#0B0C0F', fillOpacity: 0.7 },
    side: { fill: 'url(#zlSide)' }, sideShade: { fill: '#0C0E11', fillOpacity: 0.55 }, haunch: { fill: 'url(#zlHaunch)' },
    glass: { fill: 'url(#zlGlass)' }, glassHi: { fill: '#FFFFFF', fillOpacity: 0.05 },
    trim: { stroke: '#AEB4BE', strokeOpacity: 0.8, strokeWidth: 1.3 }, mirror: { fill: '#22262C', stroke: '#3A3F48', strokeWidth: 0.6 },
    arches: { fill: '#050607' }, tireBack: { fill: '#08090A', stroke: '#16181C' }, tires: { fill: '#0A0B0D', stroke: '#1E2126' },
    rims: { fill: '#101215', stroke: '#5A616B', strokeWidth: 1.2 }, spokes: { fill: '#3A4049' }, calipers: { fill: '#2E3238' }, hubs: { fill: '#5A616B' },
    plate: { fill: '#101216', stroke: '#2A2E35', strokeWidth: 0.8 }, diffuser: { fill: '#08090B' }, exhaust: { fill: '#050607', stroke: '#7D838C', strokeWidth: 1.4 },
    garnish: { fill: '#060708' }, lampHousing: { fill: '#1A0709', stroke: '#3A1014', strokeWidth: 0.6 }, lamps: { stroke: '#FF3341', strokeWidth: 1.6, glow: true },
    contours: { stroke: '#C8D0DC', strokeOpacity: 0.22, strokeWidth: 0.7 }, rim: { stroke: '#E6ECF5', strokeOpacity: 0.55, strokeWidth: 1.1 },
    xEngine: { stroke: accent, strokeOpacity: fx.engine ? 0.85 : 0, strokeWidth: 1, glow: fx.engine },
    xIntake: { stroke: ART_BOOST, strokeOpacity: boost > 0 ? 0.35 + 0.6 * boost : 0, strokeWidth: 1, glow: boost > 0.3 },
    xDrive: { stroke: accent, strokeOpacity: fx.drive ? 0.95 : 0, strokeWidth: 1.2, glow: fx.drive },
  };
}
