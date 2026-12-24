// Node 24 smoke test. Run after geometry.mjs. The canvas stub tests the scene graph only.
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three")
      return {
        url: new URL("./dist/three.module.js", import.meta.url).href,
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});
const T = await import("three");
const { detail } = await import("./dist/details.mjs");
const bytes = readFileSync(
  new URL("./dist/zlink_nissan_z.glb", import.meta.url),
);
const model = JSON.parse(
  bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)),
);
const root = new T.Group();
const nodes = model.nodes.map((n) => {
  const obj =
    n.mesh === undefined
      ? new T.Group()
      : new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial());
  obj.name = n.name;
  Object.assign(obj.userData, n.extras);
  if (n.translation) obj.position.fromArray(n.translation);
  return obj;
});
model.nodes.forEach((n, i) =>
  n.children?.forEach((child) => nodes[i].add(nodes[child])),
);
for (const n of nodes) if (!n.parent) root.add(n);
root.updateMatrixWorld(true);
const context = new Proxy({}, { get: (o, key) => o[key] ?? (key === "measureText" ? () => ({ width: 1 }) : () => {}), set: (o, key, v) => ((o[key] = v), true) });
globalThis.document = { createElement: () => ({ getContext: () => context }) };
const renderer = { capabilities: { getMaxAnisotropy: () => 16 } };
const kit = detail(root, renderer);
const find = (name) => root.getObjectByName(name);
const labels = ["CabinLabels", "WheelLabels", "ShiftLabel"];
let triangleCount = 0;
find("Cutaway").traverse((o) => {
  if (!o.isMesh) return;
  assert.ok(o.material.name.startsWith("Mat_"), "Would be ghosted by viewer");
  assert.ok(o.geometry.attributes.position.array.every(Number.isFinite));
  triangleCount += o.geometry.index.count / 3;
});
assert.ok(triangleCount > 0);
for (const [key, name] of Object.entries({
  engine: "Engine",
  drive: "Driveline",
  chassis: "Chassis",
  all: "All",
})) {
  kit.set(true, key);
  for (const group of ["Engine", "Driveline", "Chassis"])
    assert.equal(find(group).visible, name === "All" || name === group);
  assert.equal(find("Propeller_Shaft").visible, ["all", "drive"].includes(key));
  assert.equal(find("Turbo_L").visible, ["all", "engine"].includes(key));
  assert.equal(find("CabinDetail").visible, false);
  for (const name of labels) assert.equal(find(name).visible, false);
}
kit.set(false, "all");
assert.equal(find("CabinDetail").visible, true);
assert.equal(find("Cutaway").visible, false);
assert.equal(find("ShiftLabel").parent.name, "Shifter_Pivot"); // moves with the lever
assert.equal(find("WheelLabels").parent.name, "Steering_Wheel_Pivot"); // turns with the wheel
assert.equal(find("Hub_FL").parent.name, "Wheel_FL_Spin");
for (const id of ["L", "R"]) {
  assert.equal(find("VR_AirCleaner_" + id).visible, false);
  assert.equal(find("VR_ChargeCooler_" + id).visible, false);
}
kit.set(true, "engine", "drivetrain");
for (const id of ["L", "R"]) {
  assert.equal(find("VR_AirCleaner_" + id).visible, true);
  assert.equal(find("VR_ChargeCooler_" + id).visible, true);
}
assert.equal(find("FL_Tire").visible, false);
kit.set(false, "all", "cockpit");
assert.equal(find("ConsoleV5").visible, true);
assert.equal(find("ControlPanel").visible, true);
const near = ["Dash", "Console", "CabinDetail_Trim", "CabinShell", "CabinSeat_Driver", "CabinSeat_Passenger", "CabinDoor_Driver", "CabinDoor_Passenger"];
for (const name of [...near, ...labels]) assert.equal(find(name).visible, true, name);
assert.equal(find("Cabin_Far").visible, false);
for (const name of ["ConsoleV5", "Screens", ...near])
  assert.equal(find(name).parent.name, "Chassis_Body_Pivot"); // moves with the body
// Parts nobody can see from the seats are skipped, but only while the camera is inside.
const drawn = (name) => find(name).layers.isEnabled(0);
kit.cull(new T.Vector3(0.307, 0.973, -0.448));
assert.equal(drawn("Grille"), false);
assert.equal(drawn("FL_Alloy"), false);
assert.equal(drawn("GunMetallic"), true);
assert.equal(drawn("MirrorShell"), true);
kit.cull(new T.Vector3(0.307, 0.973, -1.4));
assert.equal(drawn("Grille"), true);
kit.cull(new T.Vector3(0.307, 0.973, -0.448));
kit.set(true, "all", "drivetrain");
kit.cull(new T.Vector3(0.307, 0.973, -0.448));
assert.equal(drawn("Grille"), true);
assert.equal(drawn("FL_Alloy"), true);
kit.set(false, "all", "cockpit");
kit.update({ boostPsi: 9, voltage: 13.7 });
const needles = find("ConsoleV5")
  .children.filter((o) => o.children.length)
  .map((o) => o.children[0]);
assert.deepEqual(
  needles.map((o) => o.visible),
  [true, false, true],
);
kit.update({ boostPsi: null, voltage: null });
assert.ok(needles.every((o) => !o.visible));
kit.set(false, "all", "exterior");
assert.equal(find("ControlPanel").visible, false);
assert.equal(find("ConsoleV5").visible, false);
for (const name of [...near, ...labels]) assert.equal(find(name).visible, false, name);
assert.equal(find("Cabin_Far").visible, true);
assert.equal(find("FL_Tire").visible, true);
kit.dispose();

// Cabin camera: every point is brought into the free space, and points already in it stay put.
const { cabinCamera, confine, pace } = await import("./dist/cabin-view.mjs");
for (const p of [[0, 5, 0], [3, 0.9, 0], [0, 0, 0], [0, 0.9, -9]]) {
  const at = confine(new T.Vector3(...p));
  assert.ok(Math.abs(at.x) < 0.5 && at.y > 0.5 && at.y < 1.1 && at.z > -0.85 && at.z < 0.15);
  assert.ok(confine(at.clone()).distanceTo(at) < 1e-9);
}
const camera = new T.PerspectiveCamera(50, 1, 0.05, 50);
const controls = { target: new T.Vector3(0, 0.8, 0.3), rotateSpeed: 1, panSpeed: 1, zoomSpeed: 1, minPolarAngle: 0, maxPolarAngle: 1.5, minDistance: 0, maxDistance: Infinity, enableDamping: true, update() {} };
const free = { ...controls };
const limits = cabinCamera(camera, controls);
camera.position.set(4, 2, 4);
controls.update();
assert.equal(camera.position.x, 4); // untouched outside
limits(true);
controls.update();
assert.ok(camera.position.x < 0.5);
limits(false);
assert.equal(camera.near, 0.05);
for (const key of ["rotateSpeed", "panSpeed", "minPolarAngle", "maxPolarAngle", "maxDistance", "enableDamping"]) assert.equal(controls[key], free[key], key);

// Pixel ratio: slow frames lower it once, and it stays down.
let ratio = 1.5;
const drops = [];
const quality = pace({ getPixelRatio: () => ratio, setPixelRatio: (v) => drops.push((ratio = v)) }, () => 3);
let now = 0;
const run = (frames, ms) => { for (let i = 0; i < frames; i++) quality.frame((now += ms)); };
quality.enter(true, now);
run(600, 16.7);
assert.deepEqual(drops, [2]);
run(300, 34);
run(3000, 8);
quality.enter(false, now);
quality.enter(true, now);
assert.deepEqual(drops, [2, 1.5]);
console.log(
  "Verified visibility, mount points and",
  triangleCount,
  "illustrative cutaway triangles.",
);
