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
kit.dispose();
console.log(
  "Verified visibility, mount points and",
  triangleCount,
  "illustrative cutaway triangles.",
);
