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
  if (n.translation) obj.position.fromArray(n.translation);
  return obj;
});
model.nodes.forEach((n, i) =>
  n.children?.forEach((child) => nodes[i].add(nodes[child])),
);
for (const n of nodes) if (!n.parent) root.add(n);
root.updateMatrixWorld(true);
globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      lineTo() {},
      beginPath() {},
      stroke() {},
      fillText() {},
      fillRect() {},
      translate() {},
      save() {},
      restore() {},
      rotate() {},
    }),
  }),
};
const kit = detail(root);
const find = (name) => root.getObjectByName(name);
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
  assert.equal(find("ShiftCap").visible, false);
}
kit.set(false, "all");
assert.equal(find("CabinDetail").visible, true);
assert.equal(find("Cutaway").visible, false);
assert.equal(find("ShiftCap").parent.name, "Shifter_Pivot");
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
for (const name of near) assert.equal(find(name).visible, true, name);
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
for (const name of near) assert.equal(find(name).visible, false, name);
assert.equal(find("Cabin_Far").visible, true);
assert.equal(find("FL_Tire").visible, true);
kit.dispose();
console.log(
  "Verified visibility, mount points and",
  triangleCount,
  "illustrative cutaway triangles.",
);
