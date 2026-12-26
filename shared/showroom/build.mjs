import { readFileSync, writeFileSync, mkdirSync, cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const source = join(here, "../viewer");
const out = join(here, "dist");
// Windows checkouts may have CRLF line endings; the anchors below are LF.
let js = readFileSync(join(source, "viewer.js"), "utf8").replace(/\r\n/g, "\n");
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
  "const mode = btn.dataset.cam; studio.mode(mode); document.querySelectorAll('[data-cam]').forEach(item=>item.setAttribute('aria-pressed',String(item===btn)));",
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
  "  demoMode(false);\n  const heart",
  "  demoMode(false); studio.packet(packet);\n  const heart",
);
// The scripted drive in motion.mjs instead of unrelated sine waves: gear, rpm, speed and G fit each other.
patch(
  "smoothTelemetry(frameDt);",
  "if (state.demo) Object.assign(targetState, studio.demo(elapsed));\n      smoothTelemetry(frameDt);",
);
patch(
  "controls.update();\n      if (dock.hidden)",
  "studio.pose(mats, state, dt, now);\n      controls.update();\n      if (dock.hidden)",
);
patch(
  "camera.position.set(2.35, 1.05, -2.15);",
  "camera.position.set(5.4, 3.35, 3.1);",
);
patch("state.xray = enabled;", "state.xray = enabled; studio.xray(enabled);");
patch(
  "camera.aspect = container.clientWidth / container.clientHeight;",
  "camera.aspect = container.clientWidth / container.clientHeight; studio.resize();",
);
patch(
  "if (dock.hidden) renderer.render(scene, camera);",
  "if (dock.hidden && studio.shouldDraw(now,state)) renderer.render(scene, camera);",
);
patch(
  "controls.target.set(0, 0.48, -0.2);",
  "controls.target.set(0,.29,0);studio.resize();",
);
patch(
  "camera.position.set(0.319, 0.952, -0.386);",
  "camera.position.set(.232,1.015,-.462);",
);
patch(
  "controls.target.set(0.083, 0.778, 0.27);",
  "controls.target.set(.206,.760,.27);",
);
patch(
  "if(value?.isTexture&&!value.isCanvasTexture)",
  "if(value?.isTexture&&!value.isCanvasTexture&&value!==scene.environment)",
);
patch(
  "} else if (mode === 'drivetrain') {",
  ` } else if(mode==="chase"){
  setXRayMode(false);
  studio.chase();
} else if(mode==="console"){
  setXRayMode(false);
  camera.position.set(.003,1.069,-.392);
  controls.target.set(.003,.762,.223);
  studio.resize();
} else if(mode==="wheel"){
  setXRayMode(false);
  camera.position.set(1.98,.55,1.64);
  controls.target.set(.737,.365,1.25);
  studio.resize();
} else if (mode === 'drivetrain') {`,
);
patch(
  "updateDisplays(now);",
  "updateDisplays(now); studio.update(displayState);",
);

patch(
  "document.getElementById('status').textContent = `Loaded",
  "if(document.body.dataset.start==='xray'||new URLSearchParams(location.search).get('start')==='xray')window.zlinkViewer.camera('drivetrain');document.getElementById('status').textContent = `Loaded",
);
mkdirSync(out, { recursive: true });
cpSync(source, out, { recursive: true });
for (const file of ["cabin-view.mjs", "cockpit.mjs", "drive.mjs", "ghost.mjs", "hud.mjs", "labels.mjs", "motion.mjs", "parts.mjs"]) cpSync(join(here, file), join(out, file));
cpSync(join(here, "details.mjs"), join(out, "details.mjs"));
cpSync(join(here, "studio.mjs"), join(out, "studio.mjs"));
cpSync(join(here, "xray.mjs"), join(out, "xray.mjs"));
cpSync(join(here, "xray.glb"), join(out, "xray.glb"));
cpSync(join(here, "../xray-v2/glass.mjs"), join(out, "glass.mjs"));
writeFileSync(
  join(out, "viewer.js"),
  "import {createStudio} from './studio.mjs';\n" + js,
);
