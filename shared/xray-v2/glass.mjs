// The ice-blue X-ray look, shared by the lab page and the app's X-Ray (shared/showroom/xray.mjs).
import * as THREE from "three";

export const GAIN = { Badge: 3.2, Composite: 1, Rubber: 0.8, Cast: 0.85, Machined: 0.95, Core: 0.8, Shield: 0.95, Stainless: 1, Carbon: 0.9, Steel: 0.85, Alloy: 0.8, Tyre: 0.3 };
/** gain is stored in a 0..1 vertex colour when several materials share a mesh. */
export const GAIN_RANGE = 4;

const glass = new THREE.ShaderMaterial({
  uniforms: { ao: { value: null }, strength: { value: 1 }, gain: { value: 1 }, focusTint: { value: new THREE.Color(0) }, focusOn: { value: 0 } },
  vertexShader: `attribute vec2 uv1; varying vec2 vAo; varying vec3 vN, vP; varying float vUp, vGain; uniform float gain;
    #ifdef MIXED
      attribute float _mix_gain;
    #endif
    void main(){ vAo = uv1; vN = normalMatrix * normal; vUp = normalize(mat3(modelMatrix) * normal).y; vGain = gain;
      #ifdef MIXED
        vGain *= _mix_gain * float(MIXED);
      #endif
      vec4 p = modelViewMatrix * vec4(position, 1.); vP = p.xyz; gl_Position = projectionMatrix * p; }`,
  fragmentShader: `uniform sampler2D ao; uniform float strength, focusOn; uniform vec3 focusTint;
    varying vec2 vAo; varying vec3 vN, vP; varying float vUp, vGain;
    void main(){
      float edge = 1. - abs(dot(normalize(vN), normalize(vP)));
      float shade = mix(.45, 1., texture2D(ao, vAo).r);
      float glow = (.055 + .1 * max(vUp, 0.) + 1. * pow(edge, 2.2)) * shade * vGain;
      vec3 ice = mix(vec3(.24, .5, .72), vec3(.82, .95, 1.), clamp(glow * 1.3, 0., 1.));
      ice = mix(ice, focusTint, focusOn * .75);
      gl_FragColor = vec4(ice * min(glow * (1. + focusOn * .6), 1.) * strength, 1.);
      #include <colorspace_fragment>
    }`,
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneMinusDstColorFactor,
  blendDst: THREE.OneFactor,
});

/**
 * Each part is drawn as a faint layer that shows through everything, then as a clear front surface with thin crease
 * lines. Screen blending cannot clip to white, and needs no sorting.
 * edges: crease lines prepared by pack.mjs --app; without them they are found here, which takes longer.
 */
export function makeGlass(mesh, { gain = 1, edges, mixed = false } = {}) {
  const source = mesh.material;
  const layer = (strength, options, order) => {
    const m = glass.clone();
    Object.assign(m, options);
    if (mixed) m.defines = { MIXED: GAIN_RANGE.toFixed(1) };
    m.uniforms.ao.value = source.aoMap;
    m.uniforms.strength.value = strength;
    m.uniforms.gain.value = gain;
    const o = new THREE.Mesh(mesh.geometry, m);
    o.renderOrder = order;
    mesh.add(o);
    return m;
  };
  const inner = layer(0.15, { depthTest: false }, 1);
  layer(0, { colorWrite: false, depthWrite: true, blending: THREE.NoBlending }, 2);
  const front = layer(0.85, { depthFunc: THREE.LessEqualDepth }, 3);
  const lines = new THREE.LineSegments(
    edges ?? new THREE.EdgesGeometry(mesh.geometry, 40),
    new THREE.LineBasicMaterial({ color: 0x9fd4f2, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  lines.renderOrder = 4;
  mesh.add(lines);
  mesh.userData.glass = [inner, front];
  mesh.material = new THREE.MeshBasicMaterial({ visible: false });
}
