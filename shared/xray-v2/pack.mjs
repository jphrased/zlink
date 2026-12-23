// build/powertrain.raw.glb + build/tex -> powertrain.glb (PBR materials, KTX2 textures, Meshopt geometry).
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Logger, NodeIO, Verbosity } from "@gltf-transform/core";
import {
  ALL_EXTENSIONS,
  KHRMaterialsAnisotropy,
  KHRMaterialsClearcoat,
} from "@gltf-transform/extensions";
import { dedup, meshopt, prune, weld } from "@gltf-transform/functions";
import { ktx2 } from "ktx2-encoder/gltf-transform";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const png = (name) => readFileSync(at(`build/tex/${name}.png`));
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  "meshopt.decoder": MeshoptDecoder,
  "meshopt.encoder": MeshoptEncoder,
});
const quiet = new Logger(Verbosity.ERROR);
const doc = await io.read(at("build/powertrain.raw.glb"));
doc.setLogger(quiet);
const clearcoat = doc.createExtension(KHRMaterialsClearcoat);
const anisotropy = doc.createExtension(KHRMaterialsAnisotropy);

const textures = new Map();
function texture(name, bytes) {
  if (!textures.has(name))
    textures.set(name, doc.createTexture(name).setImage(bytes ?? png(name)).setMimeType("image/png"));
  return textures.get(name);
}

// Badge: bright raised lettering on the cover's black plastic, from one mask.
const mask = await sharp(at("badge.png")).resize(512, 180).removeAlpha().greyscale().raw().toBuffer();
async function badge(pick) {
  const out = Buffer.alloc(512 * 180 * 3);
  for (let i = 0; i < mask.length; i++) pick(mask[i] / 255, i).forEach((v, k) => (out[i * 3 + k] = Math.round(v)));
  return sharp(out, { raw: { width: 512, height: 180, channels: 3 } }).png().toBuffer();
}
const mix = (a, b, t) => a + (b - a) * t;
texture("badge_c", await badge((t) => [mix(20, 205, t), mix(23, 210, t), mix(27, 216, t)]));
texture("badge_r", await badge((t) => [255, mix(166, 82, t), mix(0, 235, t)]));
const height = (i) => (mask[i] ?? 0) / 255;
texture(
  "badge_n",
  await badge((_, i) => {
    const x = (height(i - 1) - height(i + 1)) * 0.8;
    const y = (height(i + 512) - height(i - 512)) * 0.8;
    const l = Math.hypot(x, y, 1);
    return [x, y, 1].map((v) => (v / l + 1) * 127.5);
  }),
);

// colour, metalness, roughness ceiling (maps only lower it), maps. Values are from the V2 material spec.
const SPEC = {
  Cast: { c: "A6ACB2", m: 0.85, r: 0.46, n: "cast_n", ns: 0.55, rt: "cast_r" },
  Machined: { c: "B2B8BE", m: 0.92, r: 0.34, n: "brush_n", ns: 0.5, rt: "brush_r" },
  Core: { c: "C8CDD2", m: 0.95, r: 0.28, n: "fin_n", ns: 1, ct: "fin_c", aniso: 0.7 },
  Composite: { c: "1C1F24", m: 0, r: 0.68, n: "grain_n", ns: 0.35 },
  Rubber: { c: "181A1E", m: 0, r: 0.84, n: "grain_n", ns: 0.18 },
  Shield: { c: "A59E94", m: 0.9, r: 0.38, n: "dimple_n", ns: 0.7, rt: "brush_r" },
  Stainless: { c: "B59A7A", m: 0.92, r: 0.36, n: "brush_n", ns: 0.6, rt: "brush_r" },
  Carbon: { c: "FFFFFF", m: 0.15, r: 0.24, n: "weave_n", ns: 0.35, ct: "weave_c", tint: "343A42", coat: 0.6 },
  Steel: { c: "70757B", m: 0.9, r: 0.42, n: "brush_n", ns: 0.4, rt: "brush_r" },
  Badge: { c: "FFFFFF", m: 1, r: 1, n: "badge_n", ns: 1, ct: "badge_c", rt: "badge_r" },
};
const linear = (hex) => [0, 2, 4].map((i) => ((parseInt(hex.slice(i, i + 2), 16) / 255 + 0.055) / 1.055) ** 2.4);
for (const mat of doc.getRoot().listMaterials()) {
  const s = SPEC[mat.getName()];
  if (!s) throw Error("No material spec for " + mat.getName());
  mat
    .setBaseColorFactor([...linear(s.tint ?? s.c), 1])
    .setMetallicFactor(s.m)
    .setRoughnessFactor(s.r)
    .setDoubleSided(false)
    .setNormalTexture(texture(s.n))
    .setNormalScale(s.ns)
    .setOcclusionTexture(texture("ao"));
  mat.getOcclusionTextureInfo().setTexCoord(1);
  if (s.ct) mat.setBaseColorTexture(texture(s.ct));
  if (s.rt) mat.setMetallicRoughnessTexture(texture(s.rt));
  if (s.coat)
    mat.setExtension("KHR_materials_clearcoat", clearcoat.createClearcoat().setClearcoatFactor(s.coat).setClearcoatRoughnessFactor(0.08));
  if (s.aniso)
    mat.setExtension("KHR_materials_anisotropy", anisotropy.createAnisotropy().setAnisotropyStrength(s.aniso).setAnisotropyRotation(Math.PI / 2));
}
// Keep the floor shadow in the same file so it is compressed with the rest.
const shadow = doc.createMaterial("FloorShadow").setBaseColorTexture(texture("shadow"));
doc.getRoot().getDefaultScene().addChild(
  doc.createNode("FloorShadow").setMesh(
    doc.createMesh("FloorShadow").addPrimitive(
      doc
        .createPrimitive()
        .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array([-1.2, 0, 2.5, 1.2, 0, 2.5, 1.2, 0, -2.7, -1.2, 0, -2.7])))
        .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])))
        .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])))
        .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array([0, 1, 2, 0, 2, 3])))
        .setMaterial(shadow),
    ),
  ),
);

const imageDecoder = async (buffer) => {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
// ETC1S for soft or low-frequency maps; UASTC where block artefacts would show in reflections.
const small = /^(ao|shadow|cast_r|brush_r|fin_c|badge_r)$/;
const base = { generateMipmap: true, imageDecoder, enableDebug: false };
// The encoder prints a table per mip level.
const log = console.log;
console.log = () => {};
await doc.transform(
  dedup({ propertyTypes: ["Accessor", "Mesh"] }),
  weld(),
  prune({ keepAttributes: true, keepSolidTextures: true }),
  ktx2({ ...base, isUASTC: false, qualityLevel: 200, compressionLevel: 2, pattern: small }),
  ktx2({ ...base, isUASTC: true, needSupercompression: true, pattern: /^(?!(ao|shadow|cast_r|brush_r|fin_c|badge_r)$).*/ }),
  meshopt({ encoder: MeshoptEncoder, level: "medium", quantizePosition: 14, quantizeTexcoord: 14 }),
);
console.log = log;
mkdirSync(at("build"), { recursive: true });
const out = at("powertrain.glb");
await io.write(out, doc);

let triangles = 0;
let draws = 0;
for (const mesh of doc.getRoot().listMeshes())
  for (const p of mesh.listPrimitives()) {
    draws++;
    if (mesh.getName() !== "FloorShadow") triangles += p.getIndices().getCount() / 3;
  }
console.log({ triangles, draws, bytes: statSync(out).size });
for (const t of doc.getRoot().listTextures()) console.log(t.getName().padEnd(10), t.getMimeType(), t.getSize()?.join("x"), (t.getImage().byteLength / 1024).toFixed(0) + " KB");
