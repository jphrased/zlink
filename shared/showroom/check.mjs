import "./build.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const read = (name) => readFileSync(new URL(name, import.meta.url));
const model = read("../viewer/zlink_nissan_z.glb");
assert.deepEqual(read("dist/zlink_nissan_z.glb"), model);
const gltf = JSON.parse(
  model.toString("utf8", 20, 20 + model.readUInt32LE(12)),
);
for (const name of [
  "GunMetallic",
  "Windows",
  "Alloy",
  "HeadLens",
  "Tire",
  "BrakeRotor",
  "Grille",
  "GrilleChrome",
  "Roof",
  "BlackTrim",
]) {
  assert.ok(
    gltf.materials.some((m) => m.name === "Mat_" + name),
    name,
  );
}
assert.equal(gltf.nodes.filter((n) => n.name?.endsWith("_Tire")).length, 4);
assert.equal(
  gltf.nodes.filter((n) => n.name?.startsWith("Contact_Ring_")).length,
  4,
);
execFileSync(process.execPath, ["--input-type=module", "--check"], {
  input: read("dist/viewer.js"),
});
console.log(
  "GLB identity, material names, contact nodes and generated module syntax passed.",
);
