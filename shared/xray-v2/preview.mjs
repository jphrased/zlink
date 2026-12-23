// Bundles the lab into one offline HTML file: build/ZLink-XRay-V2.html
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const basis = "node_modules/three/examples/jsm/libs/basis/";
const data = (type, path) => `data:${type};base64,${readFileSync(at(path)).toString("base64")}`;
const files = {
  "powertrain.glb": data("model/gltf-binary", "powertrain.glb"),
  "basis_transcoder.js": data("text/javascript", basis + "basis_transcoder.js"),
  "basis_transcoder.wasm": data("application/wasm", basis + "basis_transcoder.wasm"),
};
const js = buildSync({
  entryPoints: [at("lab.mjs")],
  alias: { three: at("../viewer/three.module.js"), "three/addons": at("node_modules/three/examples/jsm") },
  bundle: true,
  minify: true,
  format: "esm",
  legalComments: "inline",
  write: false,
}).outputFiles[0].text;
const page = readFileSync(at("lab.html"), "utf8")
  .replace(/\s*<script type="importmap">[\s\S]*?<\/script>/, "")
  .replace(/<script type="module".*?<\/script>/, () => `<script>globalThis.XRAY_FILES=${JSON.stringify(files)}</script>\n<script type="module">${js.replace(/<\/script/g, "<\\/script")}</script>`);
writeFileSync(at("build/ZLink-XRay-V2.html"), page);
console.log((page.length / 1048576).toFixed(1) + " MB");
