// Rebuild the disposable copy first. The V2 check verifies identity before refinement.
import "./check.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

execFileSync(
  "blender",
  [
    "-b",
    "-t",
    "4",
    "--python-exit-code",
    "1",
    "-P",
    fileURLToPath(new URL("refine.py", import.meta.url)),
  ],
  { stdio: "inherit" },
);
function inspect(path) {
  const bytes = readFileSync(new URL(path, import.meta.url));
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
}
const base = inspect("../viewer/zlink_nissan_z.glb");
const model = inspect("dist/zlink_nissan_z.glb");
for (const key of [
  "accessors",
  "bufferViews",
  "textures",
  "materials",
  "images",
]) {
  assert.deepEqual(model[key].slice(0, base[key].length), base[key]);
}
for (const [i, node] of base.nodes.entries()) {
  const updated = { ...model.nodes[i] };
  if (updated.children)
    updated.children = updated.children.filter((id) => id < base.nodes.length);
  assert.deepEqual(updated, node);
}
const nodes = new Map(model.nodes.map((n, i) => [n.name, i]));
for (const id of ["FL", "FR", "RL", "RR"]) {
  const spin = model.nodes[nodes.get("Wheel_" + id + "_Spin")];
  const mount = id.startsWith("F")
    ? model.nodes[nodes.get("Wheel_" + id + "_Steer")].children
    : model.scenes[model.scene].nodes;
  assert.ok(mount.includes(nodes.get("Caliper_" + id)));
  assert.ok(!spin.children.includes(nodes.get("Caliper_" + id)));
  for (const part of ["RotorEdge_", "TireRib_"])
    assert.ok(spin.children.includes(nodes.get(part + id)));
}
const count = (data) =>
  data.meshes
    .flatMap((m) => m.primitives)
    .reduce((sum, p) => sum + data.accessors[p.indices].count / 3, 0);
console.log(
  "Verified original hierarchy and brake mounts. Triangles:",
  count(base),
  "->",
  count(model),
);
