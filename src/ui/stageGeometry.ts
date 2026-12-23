/**
 * Portrait hero layout for the 3D twin. The studio (shared/showroom/studio.mjs) draws its own turntable, halo and
 * backdrop and frames the car itself; the host only needs to know where the roof lands, so the speed dial and the
 * engine badge sit above it.
 */

export type V3 = [number, number, number];

/** shared/showroom/studio.mjs Exterior preset: frame() and resize(). The view widens as the stage gets narrower. */
export const EXTERIOR_CAM = { pos: [7.15, 1.85, 5.05] as V3, target: [0, 0.64, 0] as V3 };
export const exteriorTan = (aspect: number) => Math.max(0.155, 0.326 / aspect);
/** Car bounds from the GLB (metres; tyres touch y = 0; nose at +z). */
export const CAR_BOX: { min: V3; max: V3 } = { min: [-0.922, 0, -2.19], max: [0.922, 1.316, 2.189] };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** World point -> stage fraction (0..1, x right, y down) through the Exterior camera. */
export function project(p: V3, aspect: number): { x: number; y: number } {
  const f = norm(sub(EXTERIOR_CAM.target, EXTERIOR_CAM.pos));
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub(p, EXTERIOR_CAM.pos);
  const k = dot(d, f) * exteriorTan(aspect);
  return { x: (dot(d, r) / (k * aspect) + 1) / 2, y: (1 - dot(d, u) / k) / 2 };
}

/** Car outline extent in stage fractions (from its 8 bound corners, so slightly generous). */
export function carExtent(aspect: number) {
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
  for (const x of [CAR_BOX.min[0], CAR_BOX.max[0]]) for (const y of [CAR_BOX.min[1], CAR_BOX.max[1]]) for (const z of [CAR_BOX.min[2], CAR_BOX.max[2]]) {
    const s = project([x, y, z], aspect);
    x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y);
  }
  return { x0, x1, y0, y1 };
}

/** Stage height at which the car's roof line clears the speed dial and engine badge. */
export function heroLayout(sw: number) {
  const dial = Math.round(Math.min(118, sw * 0.31));
  const hudTop = 12;
  const hudBottom = hudTop + dial * 0.86 + 26; // dial + gear plate (the engine badge is shorter)
  let height = Math.round(sw * 0.9);
  while (carExtent(sw / height).y0 * height < hudBottom && height < sw * 1.6) height += 2;
  return { dial, hudTop, height, badgeW: Math.round(Math.min(150, sw * 0.4)) };
}
