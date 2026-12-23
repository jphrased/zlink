// build/powertrain.raw.glb + build/tex/ao.png -> ../showroom/xray.glb, the model behind the X-Ray button in the apps.
// One mesh per draw group, whatever its materials, with the crease lines worked out in advance. Plain glTF without
// Meshopt or KTX2: their WebAssembly decoders would need a looser content security policy in ZLink Studio.
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMeshQuantization } from "@gltf-transform/extensions";
import { weld } from "@gltf-transform/functions";
import sharp from "sharp";
import { GAIN, GAIN_RANGE } from "./glass.mjs";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const raw = await io.read(at("build/powertrain.raw.glb"));
await raw.transform(weld());

const groups = new Map();
for (const node of raw.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  if (node.getMatrix().some((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) > 1e-6)) throw Error("Unexpected transform on " + node.getName());
  const name = node.getName().split(".")[0];
  if (!groups.has(name)) groups.set(name, []);
  groups.get(name).push(...mesh.listPrimitives());
}

const doc = new Document();
doc.createExtension(KHRMeshQuantization).setRequired(true);
const buffer = doc.createBuffer();
const scene = doc.createScene("XRay");
const occlusion = doc
  .createTexture("ao")
  .setImage(await sharp(at("build/tex/ao.png")).jpeg({ quality: 82 }).toBuffer())
  .setMimeType("image/jpeg");
const material = doc.createMaterial("Mat_XRay").setOcclusionTexture(occlusion);
material.getOcclusionTextureInfo().setTexCoord(1);

const COS = Math.cos((40 * Math.PI) / 180); // the same crease angle as the lab page
const attribute = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
let triangles = 0;
let creases = 0;
for (const [name, primitives] of groups) {
  const count = primitives.reduce((n, p) => n + p.getAttribute("POSITION").getCount(), 0);
  const position = new Float32Array(count * 3);
  const normal = new Int8Array(count * 3);
  const uv = new Uint16Array(count * 2);
  const gain = new Uint8Array(count);
  const index = [];
  let base = 0;
  for (const p of primitives) {
    const P = p.getAttribute("POSITION").getArray();
    const N = p.getAttribute("NORMAL").getArray();
    const U = p.getAttribute("TEXCOORD_1").getArray();
    const g = GAIN[p.getMaterial().getName()];
    if (!g) throw Error("No gain for " + p.getMaterial().getName());
    // 1/16 mm steps: invisible, and they compress well inside the APK.
    P.forEach((v, i) => (position[base * 3 + i] = Math.round(v * 16384) / 16384));
    N.forEach((v, i) => (normal[base * 3 + i] = Math.round(v * 127)));
    U.forEach((v, i) => (uv[base * 2 + i] = Math.round(Math.min(1, Math.max(0, v)) * 65535)));
    gain.fill(Math.round((g / GAIN_RANGE) * 255), base, base + P.length / 3);
    for (const i of p.getIndices().getArray()) index.push(base + i);
    base += P.length / 3;
  }
  // Crease lines reuse the mesh's own vertices.
  const spot = new Map();
  const same = Array.from({ length: count }, (_, i) => {
    const key = [0, 1, 2].map((k) => Math.round(position[i * 3 + k] * 1e4)).join();
    if (!spot.has(key)) spot.set(key, i);
    return spot.get(key);
  });
  const open = new Map();
  const lines = [];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => same[index[t + k]]);
    if (a === b || b === c || c === a) continue;
    const at3 = (i, k) => position[i * 3 + k];
    const e = [0, 1, 2].map((k) => at3(b, k) - at3(a, k));
    const f = [0, 1, 2].map((k) => at3(c, k) - at3(a, k));
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const len = Math.hypot(...n) || 1;
    n = n.map((v) => v / len);
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      const back = j + "_" + i;
      const other = open.get(back);
      if (other) {
        if (n[0] * other[0] + n[1] * other[1] + n[2] * other[2] <= COS) lines.push(i, j);
        open.set(back, null);
      } else if (!open.has(i + "_" + j)) open.set(i + "_" + j, n);
    }
  }
  for (const [key, n] of open) if (n) lines.push(...key.split("_").map(Number));
  const ids = (list) => attribute("SCALAR", count > 65535 ? new Uint32Array(list) : new Uint16Array(list));
  const points = attribute("VEC3", position);
  const solid = doc
    .createPrimitive()
    .setAttribute("POSITION", points)
    .setAttribute("NORMAL", attribute("VEC3", normal, true))
    .setAttribute("TEXCOORD_1", attribute("VEC2", uv, true))
    .setAttribute("_MIX_GAIN", attribute("SCALAR", gain, true))
    .setIndices(ids(index))
    .setMaterial(material);
  const crease = doc.createPrimitive().setMode(1).setAttribute("POSITION", points).setIndices(ids(lines)).setMaterial(material);
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(solid)));
  scene.addChild(doc.createNode(name + "_Lines").setMesh(doc.createMesh(name + "_Lines").addPrimitive(crease)));
  triangles += index.length / 3;
  creases += lines.length / 2;
}
const out = at("../showroom/xray.glb");
await io.write(out, doc);
console.log({ groups: [...groups.keys()].join(" "), triangles, creases, bytes: statSync(out).size });
