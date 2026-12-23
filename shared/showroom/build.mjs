import { readFileSync, writeFileSync, mkdirSync, cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const source = join(here, "../viewer");
const out = join(here, "dist");
let js = readFileSync(join(source, "viewer.js"), "utf8");
function patch(anchor, replacement) {
  if (js.split(anchor).length !== 2) throw Error("Viewer changed at " + anchor);
  js = js.replace(anchor, () => replacement);
}
// Build a disposable copy so telemetry and cockpit stay on the production implementation.
patch(
  "scene.add(grid);",
  `const studio = createStudio(THREE, scene, camera, controls, renderer, pmrem, keyLight, fillLight);`,
);
patch("pmrem.fromScene(new RoomEnvironment(), 0.04).texture", "null");
patch("bindScreens(carRoot);", "studio.finish(carRoot); bindScreens(carRoot);");
patch(
  "const mode = btn.dataset.cam;",
  "const mode = btn.dataset.cam; studio.mode(mode);",
);
patch(
  "setXRayMode(false);\n          camera.position.set(3.4, 1.55, 3.6);\n          controls.target.set(0, 0.65, 0);",
  "setXRayMode(false); studio.frame();",
);
patch(
  "window.updateZLinkTelemetry = packet => {",
  "window.updateZLinkTelemetry = packet => { studio.wake();",
);
patch(
  "camera.position.set(2.35, 1.05, -2.15);",
  "camera.position.set(3.6, 1.45, -3.35);",
);
patch("state.xray = enabled;", "state.xray = enabled; studio.xray(enabled);");
patch(
  "camera.aspect = container.clientWidth / container.clientHeight;",
  "camera.aspect = container.clientWidth / container.clientHeight; studio.resize();",
);
patch(
  "if (dock.hidden) renderer.render(scene, camera);",
  "if (dock.hidden && studio.shouldDraw(now,state,speedMps)) renderer.render(scene, camera);",
);
mkdirSync(out, { recursive: true });
cpSync(source, out, { recursive: true });
cpSync(join(here, "studio.mjs"), join(out, "studio.mjs"));
writeFileSync(
  join(out, "viewer.js"),
  "import {createStudio} from './studio.mjs';\n" + js,
);
