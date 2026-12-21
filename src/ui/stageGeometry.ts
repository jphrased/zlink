/**
 * Showroom floor ring for the 3D twin, drawn by the mobile host OVER the viewer (shared/viewer stays untouched,
 * and its WebGL scene is opaque, so nothing can be drawn underneath it).
 *
 * The ring lies on the viewer's ground plane (y = 0, where the tyres touch) and is projected with the viewer's
 * own Exterior camera, so in Exterior it sits exactly where a real floor ring would. Only the parts of the ring
 * the car does not hide are returned: each point is ray-tested against the car's bounding box, so the overlay
 * never paints across the body. After the user orbits the car, the camera no longer matches and the host fades
 * the ring out until Exterior is picked again.
 */

export type V3 = [number, number, number];
export type Cam = { pos: V3; target: V3; fovDeg: number };

/** shared/viewer/viewer.js Exterior preset (camera.position / controls.target / fov 42). */
export const EXTERIOR_CAM: Cam = { pos: [3.4, 1.55, 3.6], target: [0, 0.65, 0], fovDeg: 42 };
type Box = { min: V3; max: V3 };
/** Car bounds from zlink_nissan_z.glb (metres; tyres touch y = 0; nose at +z). */
export const CAR_BOX: Box = { min: [-0.922, 0, -2.19], max: [0.922, 1.316, 2.189] };
/** Occluders: lower body (bumpers, sills, hood height) and the cabin, a little tighter than the full bounds so
 *  the ring can show in front of the low nose. */
export const CAR_OCCLUDERS: Box[] = [
  { min: [-0.922, 0, -2.19], max: [0.922, 0.8, 2.189] },
  { min: [-0.8, 0.8, -1.6], max: [0.8, 1.316, 0.9] },
];
/** Tyre contact centres (FL, FR, RL, RR), from the GLB tyre meshes. */
export const TYRES: V3[] = [[0.71, 0, 1.25], [-0.72, 0, 1.25], [0.71, 0, -1.3], [-0.72, 0, -1.3]];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** World point -> viewport fraction (0..1, x right, y down), or null behind the camera. */
export function project(p: V3, cam: Cam, aspect: number): { x: number; y: number } | null {
  const f = norm(sub(cam.target, cam.pos));
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub(p, cam.pos);
  const z = dot(d, f);
  if (z <= 0.01) return null;
  const t = Math.tan((cam.fovDeg * Math.PI) / 360);
  const nx = dot(d, r) / (z * t * aspect), ny = dot(d, u) / (z * t);
  return { x: (nx + 1) / 2, y: (1 - ny) / 2 };
}

/** True when the segment camera -> p passes through the box (slab test), i.e. the car hides p. */
export function hidden(p: V3, cam: Cam, boxes: Box[] = CAR_OCCLUDERS): boolean {
  return boxes.some((b) => hitsBox(p, cam, b));
}

function hitsBox(p: V3, cam: Cam, box: Box, pad = 0): boolean {
  const o = cam.pos, d = sub(p, o);
  let t0 = 0, t1 = 0.999; // stop just short of p itself (p lies on the ground, the box touches the ground)
  for (let k = 0; k < 3; k++) {
    const lo = box.min[k] - pad, hi = box.max[k] + pad;
    if (Math.abs(d[k]) < 1e-9) { if (o[k] < lo || o[k] > hi) return false; continue; }
    let a = (lo - o[k]) / d[k], b = (hi - o[k]) / d[k];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * Visible arcs of a ground ring of `radius` metres around the car, as polylines in viewport fractions.
 * `from`/`to` (degrees, 0 = toward +x, counter-clockwise seen from above) limit it to a partial arc (dashes).
 */
export function ringArcs(radius: number, aspect: number, opts: { cam?: Cam; steps?: number; from?: number; to?: number; y?: number } = {}): { x: number; y: number }[][] {
  const cam = opts.cam ?? EXTERIOR_CAM, steps = opts.steps ?? 120, y = opts.y ?? 0;
  const a0 = opts.from ?? 0, a1 = opts.to ?? 360;
  const out: { x: number; y: number }[][] = [];
  let cur: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    const p: V3 = [radius * Math.cos(a), y, -radius * Math.sin(a)];
    const s = hidden(p, cam) ? null : project(p, cam, aspect);
    if (s) cur.push(s);
    else if (cur.length) { if (cur.length > 1) out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  // a full ring that wraps past 0° is one arc, not two
  if (a1 - a0 >= 360 && out.length > 1) {
    const first = out[0][0], last = out[out.length - 1][out[out.length - 1].length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) out[0] = [...out.pop()!, ...out[0]];
  }
  return out;
}

/** Polyline in viewport fractions -> SVG path in pixels. */
export const arcPath = (pts: { x: number; y: number }[], w: number, h: number) =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${(p.x * w).toFixed(1)} ${(p.y * h).toFixed(1)}`).join(' ');

/** The Exterior preset pulled back (k > 1) or pushed in along its own line of sight, like the viewer's wheel zoom
 *  (OrbitControls dolly: only the distance to the target changes). */
export function dollyCam(k: number, cam: Cam = EXTERIOR_CAM): Cam {
  const pos = [0, 1, 2].map((i) => cam.target[i] + (cam.pos[i] - cam.target[i]) * k) as V3;
  return { ...cam, pos };
}

/** Raised turntable the car stands on: top at the viewer's ground (y = 0), lit rim of radius r, side h deep. */
export const PEDESTAL = { r: 2.5, h: 0.3 };

export type Margins = { left: number; right: number; top: number; bottom: number };

/**
 * Smallest dolly factor that keeps the whole car (both bumpers, roof, every tyre: all 8 corners of its bounds)
 * and the pedestal's lit rim and front edge inside the viewport, leaving the given margins (viewport fractions).
 */
export function fitFor(aspect: number, m: Margins = { left: 0.04, right: 0.04, top: 0.06, bottom: 0.04 }): number {
  const pts: V3[] = [];
  for (const x of [CAR_BOX.min[0], CAR_BOX.max[0]]) for (const y of [CAR_BOX.min[1], CAR_BOX.max[1]]) for (const z of [CAR_BOX.min[2], CAR_BOX.max[2]]) pts.push([x, y, z]);
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push([PEDESTAL.r * Math.cos(a), 0, -PEDESTAL.r * Math.sin(a)], [PEDESTAL.r * Math.cos(a), -PEDESTAL.h, -PEDESTAL.r * Math.sin(a)]);
  }
  const fits = (k: number) => {
    const cam = dollyCam(k);
    return pts.every((p) => {
      const s = project(p, cam, aspect);
      return !!s && s.x >= m.left && s.x <= 1 - m.right && s.y >= m.top && s.y <= 1 - m.bottom;
    });
  };
  let lo = 0.5, hi = 4;
  if (fits(lo)) return lo;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  return Math.round(hi * 1000) / 1000;
}

/** Car outline extent in viewport fractions for a camera (from its 8 bound corners). */
export function carExtent(cam: Cam, aspect: number) {
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
  for (const x of [CAR_BOX.min[0], CAR_BOX.max[0]]) for (const y of [CAR_BOX.min[1], CAR_BOX.max[1]]) for (const z of [CAR_BOX.min[2], CAR_BOX.max[2]]) {
    const s = project([x, y, z], cam, aspect);
    if (!s) continue;
    x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y);
  }
  return { x0, x1, y0, y1 };
}

/**
 * Front face of the pedestal (the part of its side facing the camera) as one closed polygon in viewport fractions:
 * the lit rim on top, the floor edge below.
 */
export function pedestalFace(aspect: number, cam: Cam = EXTERIOR_CAM, steps = 96): { x: number; y: number }[] {
  const top: { x: number; y: number }[] = [], bot: { x: number; y: number }[] = [];
  const c = Math.atan2(-cam.pos[2], cam.pos[0]); // ring angle facing the camera; walk the near half from there
  for (let i = 0; i <= steps; i++) {
    const a = c - Math.PI / 2 + (i / steps) * Math.PI;
    const n: V3 = [Math.cos(a), 0, -Math.sin(a)];
    const p: V3 = [PEDESTAL.r * n[0], 0, PEDESTAL.r * n[2]];
    if (dot(n, sub(cam.pos, p)) <= 0) continue; // side faces away from the camera
    const s0 = project(p, cam, aspect), s1 = project([p[0], -PEDESTAL.h, p[2]], cam, aspect);
    if (s0 && s1) { top.push(s0); bot.push(s1); }
  }
  return [...top, ...bot.reverse()];
}

/**
 * Portrait hero composition. The viewer box is a wide strip at the bottom of the stage, with the Exterior camera
 * pulled back (fitFor) until both bumpers, the roof, every tyre and the pedestal rim fit inside it; the band above
 * holds the overhead halo, and the speed dial and engine badge, which end above the car's roof line.
 */
export function heroLayout(sw: number) {
  const vh = Math.round(sw / 1.5);
  const aspect = sw / vh;
  const fit = fitFor(aspect, { left: 0.05, right: 0.05, top: 0.06, bottom: 0.03 });
  const roof = carExtent(dollyCam(fit), aspect).y0 * vh;
  const dial = Math.round(Math.min(118, sw * 0.31));
  const hudTop = 30; // below the halo
  const hudBottom = hudTop + dial * 0.86 + 26; // dial + gear plate (the engine badge is shorter)
  const viewerTop = Math.max(0, Math.round(hudBottom + 4 - roof));
  return { fit, dial, hudTop, viewerTop, height: viewerTop + vh, badgeW: Math.round(Math.min(150, sw * 0.4)) };
}

/**
 * Portrait Live white bloom (Jay 2026-12-20): the overhead spotlight "cone" was a full-stage radial wash of near-white
 * #BAE6FD (16 % at the top centre, reaching 80 % of the stage height), drawn OVER the opaque 3D view, so it greyed the
 * car's roof, glass and bonnet. The cone now stops at the top of the viewer box (it lights the halo band only) and
 * never covers the car. The device probe can draw the old cone for the before/after screenshot (Showroom setShowroomProbe).
 */
/** how far down the stage the spotlight cone may reach: never into the viewer box (the car) */
export function coneHeight(height: number, topInset: number, viewerTop: number, legacy = false): number {
  // landscape cockpit / replay (no hero band, viewerTop 0) keep their lighting as it was: only Portrait Live changed
  if (legacy || viewerTop <= 0) return height - topInset;
  return Math.max(0, viewerTop - topInset);
}
