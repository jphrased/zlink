import * as T from "three";
import { damp } from "./motion.mjs";

// The see-through Z of ZLink Studio's ghost replay: an earlier drive of the same road, in the next lane. The host sends
// packet.ghost = { aheadM } (+ = in front) and prints the real gap beside it. Close up the distance is true to scale;
// further away the ghost stays at the edge of the view, because the real gap is often hundreds of metres.
const LANE = -3.05; // m, right of the car
const FAR_AHEAD = 9, FAR_BEHIND = 3.6; // m
/** Where the ghost stands beside the car for a real gap: 1:1 when level, never past the edge of the view. */
export const ghostSpot = (aheadM) => { const far = aheadM > 0 ? FAR_AHEAD : FAR_BEHIND; return far * Math.tanh(aheadM / far); };

/** Outside of the car only, in one see-through material. */
const PARTS = /^(GunMetallic|Roof|Windows|WindowTrim|Grille|GrilleChrome|BlackTrim|FrontCover|HeadLens|LampHousing|TailHousing|TailLens|TailTrim|BrakeLight|Diffuser|Tire|Alloy)$/;

export function createGhost(scene) {
  const group = new T.Group();
  group.name = "GhostZ";
  group.visible = false;
  scene.add(group);
  const glass = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { power: { value: 0 }, tint: { value: new T.Color(0x7fd6ff) } },
    vertexShader: "varying vec3 n; varying vec3 e; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.0); n = normalMatrix * normal; e = -p.xyz; gl_Position = projectionMatrix * p; }",
    fragmentShader:
      "uniform float power; uniform vec3 tint; varying vec3 n, e; void main(){ float edge = pow(1.0 - abs(dot(normalize(n), normalize(e))), 1.6); gl_FragColor = vec4(tint * (0.55 + 0.6 * edge), (0.2 + 0.6 * edge) * power); }",
  });
  // drawn first, into the depth buffer only, so the far side of the ghost doesn't show through its near side. It shares
  // the vertex shader: any other one rounds differently and the two surfaces flicker
  const solid = new T.ShaderMaterial({ vertexShader: glass.vertexShader, fragmentShader: "void main(){ gl_FragColor = vec4(0.0); }", colorWrite: false });
  let car = null, built = false, wanted = null, z = 0, power = 0;
  function build() {
    built = true;
    car.updateMatrixWorld(true);
    car.traverse((o) => {
      if (!o.isMesh || !PARTS.test([o.material].flat()[0].name.replace(/^Mat_/, ""))) return;
      for (const [i, material] of [solid, glass].entries()) {
        const part = new T.Mesh(o.geometry, material);
        part.matrixAutoUpdate = false;
        part.matrix.copy(o.matrixWorld);
        part.renderOrder = 3 + i;
        group.add(part);
      }
    });
  }
  return {
    bind(root) {
      car = root;
      built = false;
      group.clear();
    },
    /** true when the ghost has just come in */
    packet(p) {
      const before = wanted;
      wanted = Number.isFinite(p?.ghost?.aheadM) ? ghostSpot(p.ghost.aheadM) : null;
      return before === null && wanted !== null;
    },
    /** 0 = no ghost, 1 = fully there; the camera makes room for it */
    get power() { return power; },
    get busy() { return power > 0.004 && (wanted === null || power < 0.996 || Math.abs(wanted - z) > 0.004); },
    pose(dt, curve, show) {
      const on = wanted !== null && show && car;
      if (on && !built) build();
      if (wanted !== null) z = power < 0.01 ? wanted : damp(z, wanted, 6, dt);
      power = on ? damp(power, 1, 5, dt) : damp(power, 0, 8, dt);
      group.visible = power > 0.004;
      if (!group.visible) return;
      glass.uniforms.power.value = power;
      group.position.set(LANE - 0.5 * curve * z * z, 0, z); // the road bends the way the car is turning
      group.rotation.y = Math.atan(-curve * z);
    },
  };
}
