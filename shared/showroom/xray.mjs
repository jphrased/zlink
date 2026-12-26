import * as T from "three";
import { GLTFLoader } from "./GLTFLoader.js";
import { makeGlass } from "./glass.mjs";
import { TAPPABLE } from "./parts.mjs";

// X-Ray V2: the drivetrain and chassis from shared/xray-v2 (its README lists sources and what is simplified).
// xray.glb is loaded the first time X-Ray opens. Until then, or if it can't load, the first cutaway stays in place.
const SYSTEMS = {
  engine: /^(Engine|StrutBar|Turbos|ChargeCoolers|Exhaust|AirBoxes)$/,
  drive: /^(Gearbox|Driveshaft|Driveline)$/,
  chassis: /^(Suspension|Brakes|Wheels_..)$/,
};
const PAIRS = {
  "Air boxes": ["AirBoxes", 0x38bdf8, [0.512, 0.6, 1.71]],
  Turbos: ["Turbos", 0xf59e0b, [0.375, 0.5, 1.31]],
  "Charge coolers": ["ChargeCoolers", 0x38bdf8, [0.236, 0.8, 1.135]],
};
const PICKED = 0x38bdf8;
const HOT = new T.Color(0xff6a3d);
// Turning centres in metres, from shared/xray-v2/chassis.py and powertrain.py.
const wheel = (x, y, z) => [x * 0.7, y, z];
const PIVOTS = {
  Wheels_FL: wheel(1, 0.3433, 1.25),
  Wheels_FR: wheel(-1, 0.3433, 1.25),
  Wheels_RL: wheel(1, 0.33755, -1.3),
  Wheels_RR: wheel(-1, 0.33755, -1.3),
  Driveshaft: [0, 0.322, -0.165],
};
const SHAFT = new T.Vector3(0, 0.322 - 0.345, -0.165 + 1.09).normalize();

export const anchors = Object.fromEntries(
  Object.entries(PAIRS).map(([name, [, , [x, y, z]]]) => [name, [new T.Vector3(x, y, z), new T.Vector3(-x, y, z)]]),
);

export function xrayModel(scene, wake) {
  const model = new T.Group();
  model.name = "XRayV2";
  model.visible = false;
  scene.add(model);
  const parts = new Map();
  let car = null;
  let state = "waiting";
  let heat = 0;
  let discs = 0;
  let shown = { filter: "all", pair: "", part: null };

  function load(ready) {
    if (state !== "waiting") return;
    state = "loading";
    new GLTFLoader().load(
      "./xray.glb",
      (gltf) => {
        const lines = new Map();
        for (const o of gltf.scene.children) if (o.name.endsWith("_Lines")) lines.set(o.name.slice(0, -6), o.geometry);
        for (const o of [...gltf.scene.children]) {
          if (o.name.endsWith("_Lines")) continue;
          o.material.name = "Mat_XRay";
          makeGlass(o, { mixed: true, edges: lines.get(o.name) });
          const pivot = new T.Group();
          const at = PIVOTS[o.name];
          if (at) {
            pivot.position.set(...at);
            o.position.set(-at[0], -at[1], -at[2]);
          }
          pivot.rotation.order = "YXZ"; // steer first, then spin
          pivot.add(o);
          model.add(pivot);
          parts.set(o.name, { pivot, mesh: o, glass: o.userData.glass });
        }
        state = "ready";
        ready();
      },
      undefined,
      () => {
        state = "failed";
        console.warn("X-Ray V2 could not load; the first X-Ray stays");
      },
    );
  }
  function paint() {
    // a tapped part takes the highlight from the chosen pair
    const pair = shown.filter === "engine" ? PAIRS[shown.pair] : null;
    const main = shown.part ?? pair?.[0];
    const tint = main === pair?.[0] ? pair?.[1] : PICKED;
    for (const [name, { glass }] of parts) {
      const picked = main === name;
      // Turbos and charge coolers warm with the charge-air reading, or with boost and airflow without one. Brakes warm with
      // the speed they take off (an estimate, see motion.mjs).
      const warm = /^(Turbos|ChargeCoolers)$/.test(name) ? heat * 0.8 : name === "Brakes" ? discs : 0;
      for (const m of glass) {
        m.uniforms.focusOn.value = picked ? 1 : warm;
        m.uniforms.focusTint.value.copy(HOT);
        if (picked) m.uniforms.focusTint.value.setHex(tint).lerp(HOT, warm);
      }
    }
  }
  return {
    get ready() {
      return state === "ready";
    },
    load,
    /** The car whose wheel and driveshaft motion this model copies. */
    follow(root) {
      const get = (n) => root.getObjectByName(n);
      car = {
        shaft: get("Driveshaft_Spin"),
        wheels: ["FL", "FR", "RL", "RR"].map((id) => ["Wheels_" + id, get("Wheel_" + id + "_Spin"), get("Wheel_" + id + "_Steer")]),
      };
    },
    /** The part with readings under a tap, or null. The other parts are glass: a tap goes through them. */
    hit(ray) {
      if (!model.visible) return null;
      const meshes = TAPPABLE.map((name) => parts.get(name)).filter((p) => p?.pivot.visible).map((p) => p.mesh);
      return ray.intersectObjects(meshes, false)[0]?.object.name ?? null;
    },
    has: (filter, part) => filter === "all" || SYSTEMS[filter].test(part),
    pairOf: (part) => Object.keys(PAIRS).find((name) => PAIRS[name][0] === part) ?? null,
    partOf: (pair) => (TAPPABLE.includes(PAIRS[pair]?.[0]) ? PAIRS[pair][0] : null),
    show(enabled, filter, pair, part = null) {
      shown = { filter, pair, part };
      model.visible = enabled && state === "ready";
      for (const [name, { pivot }] of parts) pivot.visible = filter === "all" || SYSTEMS[filter].test(name);
      paint();
      wake();
    },
    update(s, m) {
      const working = m ? Math.min(1, m.air * Math.max(0, m.boost / 14)) : 0;
      const next = s.heatPct == null ? working : Math.min(1, Math.max(0, s.heatPct / 100)) || 0;
      const worn = m?.rotorHeat ?? 0;
      if (Math.abs(next - heat) < 0.01 && Math.abs(worn - discs) < 0.01) return;
      heat = next;
      discs = worn;
      paint();
    },
    move() {
      if (!model.visible || !car) return;
      for (const [name, spin, steer] of car.wheels)
        if (spin) parts.get(name).pivot.rotation.set(spin.rotation.x, steer?.rotation.y ?? 0, 0);
      if (car.shaft) parts.get("Driveshaft").pivot.quaternion.setFromAxisAngle(SHAFT, car.shaft.rotation.z);
    },
  };
}
