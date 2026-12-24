import * as T from "three";
import { DIALS, dialAngle, labels } from "./labels.mjs";
// Cabin materials, live gauge needles, and which cabin parts are drawn. Shapes, colours and textures come from cabin.py.

// textures/light.webp, baked by cabin_light.py: red = open sky, green = light from the two screens, blue = light from the map lamps (both as square roots).
const GLOW = new T.Color(0x9cc4ff).multiplyScalar(0.55),
  LAMPS = new T.Color(0xffe9d2).multiplyScalar(0.8);
const AUTHORED = /^Mat_Interior_(Soft_Touch|Nappa_|Micro_Suede|Perforated|Carpet|Fine_Plastic|Piano_Black|Stitch|Brushed_)/;

/** Baked light for an authored cabin material: costs one texture read and no light source. */
function bake(material, renderer) {
  for (const key of ["map", "normalMap", "aoMap"]) if (material[key]) material[key].anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // Neighbours in the light sheet are unrelated surfaces, so smaller copies of it would only mix them.
  Object.assign(material.aoMap, { generateMipmaps: false, minFilter: T.LinearFilter });
  material.aoMapIntensity = 0.72;
  const shine = material.name.endsWith("Piano_Black") ? 0.3 : 1; // bright reflections would wash out the printing on black gloss
  material.onBeforeCompile = (shader) => {
    shader.uniforms.cabinGlow = { value: GLOW };
    shader.uniforms.cabinLamps = { value: LAMPS };
    shader.uniforms.cabinShine = { value: shine };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 cabinGlow;\nuniform vec3 cabinLamps;\nuniform float cabinShine;")
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        #ifdef USE_AOMAP
        {
          vec3 baked = texture2D( aoMap, vAoMapUv ).rgb;
          baked.gb *= baked.gb;
          float open = mix( 0.32, 1.0, baked.r ); // some light always finds its way under the dash
          vec3 light = cabinGlow * baked.g + cabinLamps * baked.b + 0.11;
          light += 0.35 * max( 0.0, - inverseTransformDirection( normal, viewMatrix ).y ); // returned by the seats and floor
          reflectedLight.directDiffuse *= open;
          reflectedLight.directSpecular *= open * cabinShine;
          reflectedLight.indirectSpecular *= sqrt( cabinShine );
          reflectedLight.indirectDiffuse += material.diffuseContribution * light;
          reflectedLight.indirectSpecular += material.specularColorBlended * light * ( 0.1 + 0.25 * metalnessFactor );
        }
        #endif`,
      );
  };
  material.customProgramCacheKey = () => "cabin";
}

/** The readouts keep a soft reflection of the room but no spot of light on the glass. */
function glass(material) {
  Object.assign(material, { roughness: 0.2, envMapIntensity: 0.3 });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <aomap_fragment>", "reflectedLight.directSpecular *= 0.0;");
  };
  material.customProgramCacheKey = () => "readout";
  material.needsUpdate = true;
}

/** Orange pointer with its dark hub, one mesh. */
function pointer() {
  const at = [], color = [];
  const add = (points, hex) => {
    const c = new T.Color(hex);
    for (const [x, y, z] of points) at.push(x, y, z), color.push(c.r, c.g, c.b);
  };
  const quad = (a, b, c, d) => [a, b, c, a, c, d];
  add(quad([-0.0011, -0.005, 0.0016], [0.0011, -0.005, 0.0016], [0.0005, 0.0235, 0.0016], [-0.0005, 0.0235, 0.0016]), 0xff4a1c);
  for (let k = 0; k < 20; k++) {
    const [a, b] = [k, k + 1].map((i) => (i / 20) * Math.PI * 2);
    add([[0, 0, 0.0024], [Math.cos(a) * 0.0042, Math.sin(a) * 0.0042, 0.0022], [Math.cos(b) * 0.0042, Math.sin(b) * 0.0042, 0.0022]], 0x17191c);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(at, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  return g;
}

export function cockpit(root, renderer) {
  const group = new T.Group();
  group.name = "ConsoleV5";
  const body = root.getObjectByName("Chassis_Body_Pivot");
  body.add(group);
  const marks = labels(root, renderer);
  const inside = [
    root.getObjectByName("ControlPanel"),
    ...body.children.filter((o) => /^(Cabin(Detail|Seat|Door)_.*|CabinShell|Dash|Console)$/.test(o.name)),
    ...marks.nodes,
  ];
  const far = body.getObjectByName("Cabin_Far"); // coarse dash for the outside views
  const light = root.getObjectByName("CabinDetail")?.children.find((o) => o.isLight);
  const oldLight = light?.intensity;
  const authored = new Set();
  root.traverse((o) => {
    if (o.isMesh && AUTHORED.test(o.material.name)) authored.add(o.material);
  });
  for (const m of authored) bake(m, renderer);

  const shape = pointer(),
    paint = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const needles = Object.keys(DIALS).map((name) => {
    const anchor = body.getObjectByName("Face_" + name),
      pivot = new T.Group();
    pivot.position.copy(anchor.position);
    pivot.quaternion.copy(anchor.quaternion);
    const turn = new T.Group();
    turn.add(new T.Mesh(shape, paint));
    pivot.add(turn);
    group.add(pivot);
    return { name, turn };
  });

  const kept = new Map();
  /** What is left of the first cabin mesh (door frames, pillars, rear trim) was drawn for daylight; only it is toned down inside. */
  function tone(value) {
    if (!value) {
      for (const [m, old] of kept) Object.assign(m, old);
      kept.clear();
      return;
    }
    root.getObjectByName("Cabin").traverse((o) => {
      const m = o.material;
      if (!m?.isMeshStandardMaterial || kept.has(m)) return;
      kept.set(m, { roughness: m.roughness, metalness: m.metalness, envMapIntensity: m.envMapIntensity, emissiveIntensity: m.emissiveIntensity });
      Object.assign(m, { roughness: 0.8, metalness: 0, envMapIntensity: 0.28 });
      if (m.name === "Mat_Cabin") m.emissiveIntensity = 1.7;
    });
    // Screens are bound after this object is made, so their live materials are looked up here.
    root.getObjectByName("Screens").traverse((o) => {
      const m = o.material;
      if (!m || kept.has(m)) return;
      kept.set(m, { roughness: m.roughness, envMapIntensity: m.envMapIntensity });
      glass(m);
    });
  }
  let on;
  function enable(value) {
    if (value === on) return;
    on = value;
    group.visible = value;
    for (const o of inside) o.visible = value;
    far.visible = !value;
    if (light) light.intensity = value ? 0 : oldLight;
    tone(value);
  }
  enable(false);
  return {
    enable,
    update(s) {
      if (!on) return;
      // There is no turbo speed channel, so that gauge stays without a pointer.
      const values = { Boost: s.boostPsi, Volt: s.voltage };
      for (const { name, turn } of needles) {
        const v = values[name];
        turn.visible = Number.isFinite(v);
        if (turn.visible) turn.rotation.z = dialAngle(name, v) - Math.PI / 2;
      }
    },
    dispose() {
      marks.dispose();
      shape.dispose();
      paint.dispose();
    },
  };
}
