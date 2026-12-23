// Isolated X-Ray V2 preview. Reads powertrain.glb; nothing here touches ../viewer.
// ?view=1..8  ?focus=air|turbo|cooler  ?bare  ?look=metal (the solid studio materials; default is the ice-blue X-ray)
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const params = new URLSearchParams(location.search);
const METAL = params.get("look") === "metal";
const FOV = 24;
// Direction the camera looks from, in car axes (+X car left, +Z nose).
export const VIEWS = [
  ["Front 3/4 left", [1.05, 0.62, 1.25]],
  ["Front 3/4 right", [-1.05, 0.62, 1.25]],
  ["Front", [0, 0.06, 1]],
  ["Rear", [0, 0.1, -1]],
  ["Left profile", [1, 0.05, 0]],
  ["Right profile", [-1, 0.05, 0]],
  ["Top", [0, 1, 0]],
  ["Underside", [0.95, -0.62, 0.95]],
];
const FOCUS = {
  air: ["Air boxes", /^AirBoxes/, 0x38bdf8, "cyan"],
  turbo: ["Turbos", /^Turbos/, 0xf59e0b, "amber"],
  cooler: ["Charge coolers", /^ChargeCoolers/, 0x38bdf8, "cyan"],
};

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.prepend(renderer.domElement);
document.body.classList.toggle("bare", params.has("bare"));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b10);
const persp = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 40);
let camera = persp;
let controls;
let dirty = 3;
const wake = () => (dirty = 3);

function studio() {
  if (METAL) metalLighting();

  // Seamless floor: a soft pool of light that falls to the backdrop colour.
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(5, 96),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: "varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }",
      fragmentShader: `varying vec2 p; void main(){ float r = length(p*vec2(1.25,.8))/3.3; gl_FragColor = vec4(vec3(.17,.215,.26), ${METAL ? ".8" : ".22"}*pow(max(0.,1.-r),1.6)); }`,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -2;
  scene.add(floor);
}

function metalLighting() {
  // Everything the metal reflects: a dark room, one round overhead softbox, two side strips, a rear strip.
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x27303a);
  const panel = (geometry, position, power, tint = 0xffffff) => {
    const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(...position);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  panel(new THREE.CircleGeometry(4.2, 64), [0, 5, 0.4], 6.5);
  panel(new THREE.PlaneGeometry(11, 1.1), [6, 1.7, 0], 3.2);
  panel(new THREE.PlaneGeometry(11, 1.1), [-6, 1.7, 0], 3.2, 0xdcebff);
  panel(new THREE.PlaneGeometry(9, 5), [0, 1.5, 6.5], 2.6);
  panel(new THREE.PlaneGeometry(9, 1.6), [0, 2.2, -6.5], 4.2, 0xcfe6ff);
  panel(new THREE.PlaneGeometry(7, 9), [0, -5, 0], 0.22, 0xbfd2e6);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.008).texture;
  scene.environmentIntensity = 1.15;
  room.children.forEach((p) => (p.geometry.dispose(), p.material.dispose()));
  pmrem.dispose();
  const light = (color, power, ...at) => {
    const l = new THREE.DirectionalLight(color, power);
    l.position.set(...at);
    scene.add(l);
  };
  light(0xffffff, 1.9, 1.2, 5, 2.6);
  light(0xbfe3ff, 1.5, -1, 2.4, -5); // rear rim
}

const GRIME = new THREE.Color(0x2a2e33);
/** Oil and dust settle where the baked occlusion is deep; the highlight is a rim that leaves the surface readable. */
function dress(material) {
  const cast = material.name === "Cast";
  material.userData.focus = { value: new THREE.Color(0) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grime = { value: GRIME };
    shader.uniforms.focusTint = material.userData.focus;
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "uniform vec3 grime; uniform vec3 focusTint;\nvoid main() {")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float cavity = texture2D( aoMap, vAoMapUv, -1. ).r;
        ${material.name === "Core" ? "cavity = mix( .8, 1., cavity );" : ""}
        ${cast ? "diffuseColor.rgb = mix( grime, diffuseColor.rgb, smoothstep( .05, .55, cavity ) );" : ""}`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        float contact = mix( .35, 1., smoothstep( .0, .75, cavity ) );
        reflectedLight.directDiffuse *= contact;
        reflectedLight.directSpecular *= contact;
        ${material.name === "Core" ? "reflectedLight.indirectSpecular *= .55;" : ""}
        reflectedLight.indirectSpecular *= mix( .3, 1., smoothstep( .05, .7, cavity ) );
        float edge = 1. - saturate( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
        totalEmissiveRadiance += focusTint * ( 1. * pow( edge, 5. ) + .15 * pow( edge, 2.5 ) + .006 );`,
      );
  };
  material.customProgramCacheKey = () => "xray-" + (cast || material.name === "Core" ? material.name : "");
  if (material.aoMap) material.aoMap.anisotropy = 4;
  if (material.map) material.map.anisotropy = 4;
  if (material.normalMap) material.normalMap.anisotropy = 4;
}

/**
 * Ice-blue glass. Each part is drawn as a faint layer that shows through everything, then as a clear front surface
 * with thin crease lines. Screen blending cannot clip to white, and needs no sorting.
 */
const GAIN = { Badge: 3.2, Composite: 1, Rubber: 0.8, Cast: 0.85, Machined: 0.95, Core: 0.8, Shield: 0.95, Stainless: 1, Carbon: 0.9, Steel: 0.85, Alloy: 0.8, Tyre: 0.3 };
const glass = new THREE.ShaderMaterial({
  uniforms: { ao: { value: null }, strength: { value: 1 }, gain: { value: 1 }, focusTint: { value: new THREE.Color(0) }, focusOn: { value: 0 } },
  vertexShader: `attribute vec2 uv1; varying vec2 vAo; varying vec3 vN, vP; varying float vUp;
    void main(){ vAo = uv1; vN = normalMatrix * normal; vUp = normalize(mat3(modelMatrix) * normal).y;
      vec4 p = modelViewMatrix * vec4(position, 1.); vP = p.xyz; gl_Position = projectionMatrix * p; }`,
  fragmentShader: `uniform sampler2D ao; uniform float strength, gain, focusOn; uniform vec3 focusTint;
    varying vec2 vAo; varying vec3 vN, vP; varying float vUp;
    void main(){
      float edge = 1. - abs(dot(normalize(vN), normalize(vP)));
      float shade = mix(.45, 1., texture2D(ao, vAo).r);
      float glow = (.055 + .1 * max(vUp, 0.) + 1. * pow(edge, 2.2)) * shade * gain;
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
function makeGlass(mesh) {
  const source = mesh.material;
  const layer = (strength, options, order) => {
    const m = glass.clone();
    Object.assign(m, options);
    m.uniforms.ao.value = source.aoMap;
    m.uniforms.strength.value = strength;
    m.uniforms.gain.value = GAIN[source.name] ?? 1;
    const o = new THREE.Mesh(mesh.geometry, m);
    o.renderOrder = order;
    mesh.add(o);
    return m;
  };
  const inner = layer(0.15, { depthTest: false }, 1);
  layer(0, { colorWrite: false, depthWrite: true, blending: THREE.NoBlending }, 2);
  const front = layer(0.85, { depthFunc: THREE.LessEqualDepth }, 3);
  const lines = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry, 40),
    new THREE.LineBasicMaterial({ color: 0x9fd4f2, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  lines.renderOrder = 4;
  mesh.add(lines);
  mesh.userData.glass = [inner, front];
  mesh.material = new THREE.MeshBasicMaterial({ visible: false });
}

let car;
const corners = [];
function measure() {
  const v = new THREE.Vector3();
  car.updateMatrixWorld(true);
  car.traverse((o) => {
    if (!o.isMesh || o.name === "FloorShadow") return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 7) corners.push(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).clone());
  });
}

let current = 1;
function view(n) {
  current = n;
  const dir = new THREE.Vector3(...VIEWS[n - 1][1]).normalize();
  const w = innerWidth;
  const h = innerHeight;
  const margin = 1.1;
  const bars = params.has("bare") ? 1 : 1.2; // room for the two button rows
  camera = n === 7 ? ortho : persp;
  // Portrait screens show the plan view lengthwise.
  const up = n === 7 ? (w > h ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1)) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up, dir).normalize();
  const top = new THREE.Vector3().crossVectors(dir, right);
  const target = new THREE.Vector3(0, 0.45, 0);
  const tanY = Math.tan((FOV * Math.PI) / 360);
  let distance = 8;
  let size = 1;
  for (let pass = 0; pass < 12; pass++) {
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const p of corners) {
      const d = p.clone().sub(target);
      const depth = n === 7 ? 1 / tanY : distance - d.dot(dir);
      const x = d.dot(right) / (depth * tanY * (w / h));
      const y = d.dot(top) / (depth * tanY);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const reach = n === 7 ? 1 : distance * tanY;
    target.addScaledVector(right, ((x0 + x1) / 2) * reach * (w / h)).addScaledVector(top, ((y0 + y1) / 2) * reach);
    size = Math.max(x1 - x0, (y1 - y0) * bars) / 2;
    if (n !== 7) distance *= 1 + (size * margin - 1) * 0.7;
  }
  camera.up.copy(up);
  camera.position.copy(target).addScaledVector(dir, n === 7 ? 6 : distance);
  if (n === 7) {
    const half = size * margin;
    Object.assign(ortho, { left: (-half * w) / h, right: (half * w) / h, top: half, bottom: -half, zoom: 1 });
  }
  persp.aspect = w / h;
  camera.updateProjectionMatrix();
  controls?.dispose();
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.enableDamping = true;
  controls.minDistance = 0.35;
  controls.maxDistance = 30;
  controls.addEventListener("change", wake);
  controls.update();
  press("views", n);
  wake();
}

let focused = "";
function focus(key) {
  focused = key;
  const [, match, hue] = FOCUS[key] ?? [];
  car.traverse((o) => {
    const on = Boolean(match?.test(o.userData.part));
    for (const m of o.userData.glass ?? []) {
      m.uniforms.focusOn.value = Number(on);
      if (on) m.uniforms.focusTint.value.set(hue);
    }
    if (!o.isMesh || !o.userData.own) return;
    if (on && !o.userData.lit) {
      o.userData.lit = o.userData.own.clone();
      dress(o.userData.lit);
      o.userData.lit.userData.focus.value.set(hue);
    }
    if (on) o.userData.lit.userData.focus.value.set(hue);
    o.material = on ? o.userData.lit : o.userData.own;
  });
  press("focus", key);
  wake();
}

function press(id, value) {
  for (const b of document.querySelectorAll(`#${id} button`)) b.setAttribute("aria-pressed", String(b.dataset.value === String(value)));
}
function button(id, value, label, act, hue) {
  const b = document.createElement("button");
  b.textContent = label;
  b.dataset.value = value;
  if (hue) b.dataset.hue = hue;
  b.onclick = act;
  document.getElementById(id).append(b);
}
VIEWS.forEach(([label], i) => button("views", i + 1, label, () => view(i + 1)));
for (const [key, [label, , , hue]] of Object.entries(FOCUS)) button("focus", key, label, () => focus(focused === key ? "" : key), hue);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  if (car) view(current);
}
addEventListener("resize", resize);

studio();
resize();
const started = performance.now();
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
function show(gltf) {
  car = gltf.scene;
  const seen = new Set();
  const meshes = [];
  car.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material.name === "FloorShadow") {
      o.visible = METAL;
      o.name = "FloorShadow";
      o.renderOrder = -1;
      o.position.y += 0.002;
      o.material = new THREE.ShaderMaterial({
        uniforms: { light: { value: o.material.map } },
        transparent: true,
        depthWrite: false,
        vertexShader: "varying vec2 p; void main(){ p = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }",
        fragmentShader: "uniform sampler2D light; varying vec2 p; void main(){ float s = 1.-texture2D(light,p).r; vec2 e = smoothstep(vec2(0.),vec2(.12),p)*smoothstep(vec2(0.),vec2(.12),1.-p); gl_FragColor = vec4(0.004,0.006,0.009, min(1.,s*1.5)*e.x*e.y); }",
      });
      return;
    }
    let part = o;
    while (part.parent && part.parent !== car) part = part.parent;
    o.userData.part = part.name;
    if (!METAL) return void meshes.push(o);
    if (!seen.has(o.material)) dress(o.material);
    seen.add(o.material);
    o.userData.own = o.material;
  });
  scene.add(car);
  measure();
  meshes.forEach(makeGlass);
  view(Number(params.get("view")) || 1);
  focus(params.get("focus") ?? "");
  document.getElementById("status").hidden = true;
  renderer.render(scene, camera);
  window.lab = { ready: true, loadMs: Math.round(performance.now() - started), view, focus, info: () => ({ ...renderer.info.render, ...renderer.info.memory }), look, bench };
}
const fail = (error) => (document.getElementById("status").textContent = "Couldn't load the drivetrain: " + (error?.message ?? error));
if (globalThis.XRAY_MODEL) {
  // Single-file page: no fetch, worker or blob request, since Android file viewers may block them.
  loader.parse(Uint8Array.from(atob(globalThis.XRAY_MODEL), (c) => c.charCodeAt(0)).buffer, "", show, fail);
} else {
  import("three/addons/loaders/KTX2Loader.js")
    .then(({ KTX2Loader }) => {
      loader.setKTX2Loader(new KTX2Loader().setTranscoderPath("./node_modules/three/examples/jsm/libs/basis/").detectSupport(renderer));
      loader.load("./powertrain.glb", show, undefined, fail);
    })
    .catch(fail);
}

/** Close-up used by check.mjs: camera position and target in car axes, optionally without one draw group. */
function look(from, to, without) {
  for (const part of car.children) part.visible = !without || !part.name.startsWith(without);
  view(1);
  camera.position.set(...from);
  controls.target.set(...to);
  controls.update();
  wake();
}
function bench(frames = 40) {
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const t = performance.now();
  for (let i = 0; i < frames; i++) {
    renderer.render(scene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }
  return (performance.now() - t) / frames;
}

/** Turns the drivetrain once round while drawing every frame, then shows the frame rate this device reached. */
let spin;
function spinTest() {
  if (!car || spin) return;
  view(1);
  spin = { start: performance.now(), last: performance.now(), gaps: [] };
  controls.autoRotate = true;
  controls.autoRotateSpeed = 7.5;
  document.getElementById("result").textContent = "Measuring for 8 seconds…";
}
function spinStep(now) {
  spin.gaps.push(now - spin.last);
  spin.last = now;
  dirty = 1;
  if (now - spin.start < 8000) return;
  const gaps = spin.gaps.slice(5).sort((a, b) => a - b);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const slow = gaps[Math.floor(gaps.length * 0.99)];
  document.getElementById("result").textContent = `${Math.round(1000 / mean)} fps average, slowest 1% of frames ${slow.toFixed(1)} ms`;
  controls.autoRotate = false;
  spin = null;
}
button("focus", "spin", "Spin test", spinTest);

// Draw only when something moved: a still drivetrain costs no GPU time.
renderer.setAnimationLoop((now) => {
  if (spin) spinStep(now);
  controls?.update();
  if (!car || dirty <= 0) return;
  dirty--;
  renderer.render(scene, camera);
});
