// Bundles the lab into one offline HTML file: build/ZLink-XRay-V2.html
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const js = buildSync({
  entryPoints: [at("lab.mjs")],
  alias: { three: at("../viewer/three.module.js"), "three/addons": at("node_modules/three/examples/jsm") },
  bundle: true,
  minify: true,
  external: ["three/addons/loaders/KTX2Loader.js"], // only the served page loads compressed textures
  format: "iife",
  target: "es2020",
  legalComments: "inline",
  write: false,
}).outputFiles[0].text;
const page = readFileSync(at("lab.html"), "utf8")
  .replace(/\s*<script type="importmap">[\s\S]*?<\/script>/, "")
  .replace(/\s*<script type="module".*?<\/script>/, "")
  // Plain <img> decoding works in every Android file viewer; ImageBitmap decoding needs fetch.
  .replace("</body>", () => `<script>globalThis.createImageBitmap = undefined; globalThis.XRAY_MODEL = "${readFileSync(at("build/preview.glb")).toString("base64")}";</script>
<script>
addEventListener("error", (e) => { const s = document.getElementById("status"); if (!s.hidden) s.textContent = "Couldn't start the 3D view: " + e.message; });
${js.replace(/<\/script/g, "<\\/script")}</script>
</body>`);
writeFileSync(at("build/ZLink-XRay-V2.html"), page);
console.log((page.length / 1048576).toFixed(1) + " MB");
