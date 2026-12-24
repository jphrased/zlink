// 1. Rebuild the refined car from the viewer model and prove the rig is intact (refine.py).
// 2. Rebuild the cabin on the committed car (cabin.py) and prove nothing else changed. dist/ keeps this result.
import "./check.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const blender = (script) =>
  execFileSync(
    "blender",
    [
      "-b",
      "-t",
      "4",
      "--python-exit-code",
      "1",
      "-P",
      fileURLToPath(new URL(script, import.meta.url)),
    ],
    { stdio: "inherit" },
  );
blender("refine.py");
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

blender("cabin.py");
/** Reads a GLB so parts can be compared by what they contain, not by index: compaction renumbers everything. */
function open(bytes) {
  const size = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.toString("utf8", 20, 20 + size));
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  const view = (i) => {
    const v = doc.bufferViews[i];
    const at = 28 + size + (v.byteOffset ?? 0);
    return bytes.subarray(at, at + v.byteLength);
  };
  const wide = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, 5123: 2, 5125: 4, 5126: 4 };
  const accessor = (i) => {
    const { bufferView, byteOffset = 0, ...rest } = doc.accessors[i];
    const length = rest.count * wide[rest.type] * wide[rest.componentType];
    return { ...rest, data: hash(view(bufferView).subarray(byteOffset, byteOffset + length)) };
  };
  const texture = (i) => {
    const { source, sampler, ...rest } = doc.textures[i];
    const { bufferView, ...image } = doc.images[source ?? rest.extensions.EXT_texture_webp.source];
    return { ...rest, sampler: doc.samplers?.[sampler], image: { ...image, data: hash(view(bufferView)) } };
  };
  const material = (value) =>
    Array.isArray(value)
      ? value.map(material)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value).map(([k, v]) =>
              k.endsWith("Texture") ? [k, { ...material(v), index: texture(v.index) }] : [k, material(v)],
            ),
          )
        : value;
  const primitive = ({ attributes, indices, material: m, ...rest }) => ({
    ...rest,
    indices: accessor(indices),
    material: doc.materials[m].name,
    attributes: Object.fromEntries(Object.entries(attributes).map(([k, i]) => [k, accessor(i)])),
  });
  const parents = new Map();
  doc.nodes.forEach((n) => n.children?.forEach((c) => parents.set(doc.nodes[c].name, n.name)));
  const nodes = new Map(
    doc.nodes.map(({ mesh, children, ...n }) => [
      n.name,
      { ...n, parent: parents.get(n.name), mesh: mesh === undefined ? undefined : { ...doc.meshes[mesh], primitives: doc.meshes[mesh].primitives.map(primitive) } },
    ]),
  );
  assert.equal(nodes.size, doc.nodes.length, "Node names must be unique");
  return { doc, nodes, materials: new Map(doc.materials.map((m) => [m.name, material(m)])) };
}
// The only nodes cabin.py may change. Every other node, mesh, material and texture must be identical.
const REMOVED = [
  "Dial_Boost",
  "Dial_TurboSpeed",
  "Dial_Volt",
  "Gauge_Boost_Needle",
  "Gauge_TurboSpeed_Needle",
  "Gauge_Volt_Needle",
  "Gauge_1_Needle",
  "Gauge_2_Needle",
  "Gauge_3_Needle",
  "Pin_1",
  "Pin_2",
  "Pin_3",
  "Pointer_1",
  "Pointer_2",
  "Pointer_3",
  "Center_Vent_Bezel",
  "Boot_Red_Seam",
  "ControlBezels",
  // Picture labels, now cells of one sheet
  "Audio_Controls",
  "Cruise_Controls",
  // Steering wheel parts, now one node: Steering_Wheel
  "Airbag",
  "Grip_1",
  "Grip_-1",
  "HornPad",
  "Hub_Bar",
  "Hub_Emblem",
  "Inlay_1",
  "Inlay_-1",
  "Leather_Rim",
  "Lower_Spoke",
  "Lower_Spoke_Inset",
  "Lower_Spoke_Leather",
  "Rim_Red_CrossStitch",
  "Rocker_1",
  "Rocker_-1",
  "Spoke_Edge_1",
  "Spoke_Edge_-1",
  "Switch_Bezel_1",
  "Switch_Bezel_-1",
  "Z_Medallion",
  // Pedal parts, now Pedal_Clutch, Pedal_Brake and Pedal_Throttle
  "Firewall_Rail",
  "Arm_Clutch",
  "Pad_Clutch",
  "Treads_Clutch",
  "Arm_Brake",
  "Pad_Brake",
  "Treads_Brake",
  "Arm_Throttle",
  "Pad_Throttle",
  "Treads_Throttle",
];
const REPLACED = ["ControlPanel", "SixSpeed_Lever"]; // same names, new shape
const ADDED = [
  "Screens",
  "Dash",
  "Console",
  "Cabin_Far",
  "CabinDetail_Trim",
  "CabinShell",
  "CabinSeat_Driver",
  "CabinSeat_Passenger",
  "CabinDoor_Driver",
  "CabinDoor_Passenger",
  "Steering_Wheel",
  "Pedal_Clutch",
  "Pedal_Brake",
  "Pedal_Throttle",
  "CabinLabels",
  "WheelLabels",
  "ShiftLabel",
  "Face_Boost",
  "Face_TurboSpeed",
  "Face_Volt",
];
// Same mesh, name and parent; only the listed placement values may differ.
const MOVED = {
  Steering_Column: ["translation"],
  Shift_Light_Bar: ["translation", "scale"],
  Pedal_Bracket: ["translation"],
  Pedal_Clutch_Pivot: ["translation"],
  Pedal_Throttle_Pivot: ["translation"],
};
const TRIMMED = ["Cabin", "MirrorGlass"]; // may only lose triangles, see below
const ADDED_MATERIALS = [
  "Mat_RearView_Glass",
  "Mat_Interior_Labels",
  "Mat_Interior_Soft_Touch",
  "Mat_Interior_Nappa_Black",
  "Mat_Interior_Nappa_Red",
  "Mat_Interior_Micro_Suede",
  "Mat_Interior_Perforated_Suede",
  "Mat_Interior_Carpet",
  "Mat_Interior_Fine_Plastic",
  "Mat_Interior_Piano_Black",
  "Mat_Interior_Stitch",
  "Mat_Interior_Brushed_Gunmetal",
  "Mat_Interior_Brushed_Satin",
  "Mat_Interior_Brushed_Aluminium",
];
// Materials only the removed parts used.
const RETIRED = [
  "Mat_Needle",
  "Mat_Satin",
  "Mat_RZ34_Boost",
  "Mat_RZ34_TurboSpeed",
  "Mat_RZ34_Volt",
  "Mat_RZ34_Start",
  "Mat_Shift_Bezel",
  "Mat_Interior_Red_Stitch",
  "Mat_Interior_Vent_Satin",
  "Mat_Wheel_Nappa",
  "Mat_Wheel_Switches",
  "Mat_Wheel_Bright_Aluminium",
  "Mat_ControlSatin",
];
const original = execFileSync("git", ["show", "e04d107:./model.glb"], { cwd: fileURLToPath(new URL(".", import.meta.url)), maxBuffer: 1 << 26 });
const rebuilt = readFileSync(new URL("dist/zlink_nissan_z.glb", import.meta.url));
const before = open(original);
const after = open(rebuilt);
assert.deepEqual([...before.nodes.keys()].filter((n) => !after.nodes.has(n)).sort(), [...REMOVED].sort());
assert.deepEqual([...after.nodes.keys()].filter((n) => !before.nodes.has(n)).sort(), [...ADDED].sort());
for (const [name, node] of before.nodes) {
  if (REMOVED.includes(name) || REPLACED.includes(name)) continue;
  const now = { ...after.nodes.get(name) };
  const was = { ...node };
  for (const key of [...(MOVED[name] ?? []), ...(TRIMMED.includes(name) ? ["mesh"] : [])]) {
    delete now[key];
    delete was[key];
  }
  assert.deepEqual(now, was, name);
}
assert.deepEqual([...before.materials.keys()].filter((n) => !after.materials.has(n)).sort(), [...RETIRED].sort());
assert.deepEqual([...after.materials.keys()].filter((n) => !before.materials.has(n)).sort(), [...ADDED_MATERIALS].sort());
for (const [name, m] of after.materials) if (!ADDED_MATERIALS.includes(name)) assert.deepEqual(m, before.materials.get(name), name);
// The trimmed meshes may only lose triangles: every one left must exist, corner for corner, in the original.
function corners({ doc }, bytes, name) {
  const at = 28 + bytes.readUInt32LE(12);
  const data = (i, Type) => {
    const a = doc.accessors[i];
    const start = at + doc.bufferViews[a.bufferView].byteOffset + (a.byteOffset ?? 0);
    const count = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    return new Type(bytes.buffer.slice(bytes.byteOffset + start, bytes.byteOffset + start + count * Type.BYTES_PER_ELEMENT));
  };
  const found = new Map();
  for (const p of doc.meshes[doc.nodes.find((n) => n.name === name).mesh].primitives) {
    const index = data(p.indices, doc.accessors[p.indices].componentType === 5125 ? Uint32Array : Uint16Array);
    const all = Object.keys(p.attributes).sort().map((k) => [data(p.attributes[k], Float32Array), k.startsWith("TEXCOORD") ? 2 : 3]);
    for (let i = 0; i < index.length; i += 3) {
      const key = [0, 1, 2].map((j) => all.map(([v, w]) => v.subarray(index[i + j] * w, index[i + j] * w + w).join()).join("|"));
      const id = doc.materials[p.material].name + ">" + key.join(">");
      found.set(id, (found.get(id) ?? 0) + 1);
    }
  }
  return found;
}
for (const name of TRIMMED) {
  const old = corners(before, original, name);
  let kept = 0;
  for (const [id, n] of corners(after, rebuilt, name)) {
    assert.ok((old.get(id) ?? 0) >= n, name + " gained or changed a triangle");
    kept += n;
  }
  console.log(`${name} keeps ${kept} of ${[...old.values()].reduce((a, b) => a + b, 0)} triangles.`);
}
console.log(`Verified the new cabin. The car has ${count(after.doc)} triangles.`);
