// Builds the bundle that ships in the Android app (assets/viewer) into shared/showroom/app.
// plugins/withViewer.js runs this from Gradle, so it must work with plain Node and no Blender:
// the refined car is committed as model.glb (made by geometry.mjs). shared/viewer stays untouched.
import "./build.mjs";
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const app = join(here, "app");

const model = readFileSync(join(here, "model.glb"));
if (model.readUInt32LE(8) !== model.length) throw Error("model.glb is truncated");
const gltf = JSON.parse(model.toString("utf8", 20, 20 + model.readUInt32LE(12)));
const names = new Set(gltf.nodes.map((n) => n.name));
// Without these nodes details.mjs quietly skips the cutaway, console and engine pins.
for (const name of ["Chassis_Body_Pivot", "ProjectorBezels", "ControlPanel", "VR_AirCleaner_L", "VR_AirCleaner_R"])
  if (!names.has(name)) throw Error("model.glb is not the refined car: no " + name);

rmSync(app, { recursive: true, force: true });
cpSync(join(here, "dist"), app, { recursive: true, filter: (f) => !/\.(glb|html)$/.test(f) || /(zlink-viewer\.html|xray\.glb)$/.test(f) });
writeFileSync(join(app, "zlink_nissan_z.glb"), model);
// The WebView refuses a module script whose MIME type it can't tell, so ship .js names only.
for (const file of readdirSync(app)) {
  if (!/\.m?js$/.test(file)) continue;
  const text = readFileSync(join(app, file), "utf8");
  const fixed = text.replace(/(from\s*['"]\.\/(?:studio|details|cabin-view|cockpit|drive|ghost|hud|labels|motion|parts|xray|glass))\.mjs/g, "$1.js");
  if (file.endsWith(".mjs")) rmSync(join(app, file));
  if (file.endsWith(".mjs") || fixed !== text) writeFileSync(join(app, file.replace(/\.mjs$/, ".js")), fixed);
}
console.log("Studio viewer bundle ready: shared/showroom/app");
