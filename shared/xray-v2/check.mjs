// Renders the eight audit views (and close-ups) of the real lab page in headless Chromium.
// node check.mjs [output folder] [--quick]
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import sharp from "sharp";
import { serve } from "./serve.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const out = process.argv[2] ?? "build/views";
const quick = process.argv.includes("--quick");
const W = 1280;
const H = 720;
const CLOSE = {
  "engine-front": [[0.75, 1.0, 2.75], [0, 0.55, 1.35]],
  "belt-drive-without-cooling-loop": [[0.1, 0.5, 2.9], [0, 0.45, 1.5], "ChargeCoolers"],
  "turbo-left": [[1.55, 0.72, 1.35], [0.28, 0.48, 1.18]],
  "top-end": [[0, 2.6, 2.6], [0, 0.75, 1.3]],
  "engine-cover": [[0.7, 1.75, 2.25], [0, 0.82, 1.17]],
  gearbox: [[1.15, 0.85, -0.55], [0, 0.36, 0.3]],
  "y-pipe": [[0.75, -0.55, 0.75], [0, 0.22, 0.15]],
  driveshaft: [[0.6, 0.62, -1.25], [0, 0.32, -0.62]],
  rear: [[0.95, 0.8, -2.95], [0, 0.3, -1.55]],
  "front-suspension": [[0.15, 1.15, 2.75], [0.6, 0.38, 1.25], "Wheels"],
  "front-brake": [[1.9, 0.62, 1.75], [0.68, 0.36, 1.25], "Wheels"],
  "rear-suspension": [[0.75, 1.0, -2.75], [0.45, 0.36, -1.3], "Wheels"],
  "rear-brake": [[1.85, 0.7, -0.75], [0.62, 0.36, -1.3], "Wheels"],
  "front-axle-below": [[0.55, -0.85, 2.0], [0.3, 0.3, 1.25], "Wheels"],
};
mkdirSync(out, { recursive: true });
const server = await serve();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: quick ? 1 : 2 });
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/xray-v2/lab.html?bare${process.argv.includes("--metal") ? "&look=metal" : ""}`);
try {
  await page.waitForFunction(() => window.lab?.ready, null, { timeout: 60000 });
} catch {
  console.log(await page.textContent("#status"), errors);
  process.exit(1);
}
const shot = async (name) => {
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(out, name + ".png"), timeout: 60000 });
};
const names = ["1-front-left", "2-front-right", "3-front", "4-rear", "5-left-profile", "6-right-profile", "7-top", "8-underside"];
for (const [i, name] of names.entries()) {
  await page.evaluate((n) => window.lab.view(n), i + 1);
  await shot(name);
}
for (const [name, pose] of Object.entries(CLOSE)) {
  await page.evaluate((p) => window.lab.look(...p), pose);
  await shot("detail-" + name);
}
for (const key of ["air", "turbo", "cooler"]) {
  await page.evaluate((k) => (window.lab.look([1.5, 1.15, 2.9], [0, 0.55, 1.35]), window.lab.focus(k)), key);
  await shot("focus-" + key);
}
await page.evaluate(() => (window.lab.focus(""), window.lab.view(1)));
await page.waitForTimeout(300);
console.log({ loadMs: await page.evaluate(() => window.lab.loadMs), info: await page.evaluate(() => window.lab.info()), softwareMsPerFrame: await page.evaluate(() => window.lab.bench(8)), errors });
await browser.close();
server.close();

async function sheet(list, file, columns) {
  const w = 960;
  const h = 540;
  const rowsNeeded = Math.ceil(list.length / columns);
  const tiles = await Promise.all(
    list.map(async (name, i) => ({
      input: await sharp(join(out, name + ".png")).resize(w, h).composite([{ input: Buffer.from(`<svg width="${w}" height="40"><text x="18" y="28" font-family="Inter,sans-serif" font-size="20" fill="#c1d8e8">${name.replace(/^(detail|focus)-/, "").replace(/-/g, " ")}</text></svg>`), left: 0, top: 0 }]).png().toBuffer(),
      left: (i % columns) * w,
      top: Math.floor(i / columns) * h,
    })),
  );
  await sharp({ create: { width: w * columns, height: h * rowsNeeded, channels: 3, background: "#070B10" } }).composite(tiles).png().toFile(join(out, file));
}
await sheet(names, "eight-views.png", 2);
await sheet([...Object.keys(CLOSE).map((n) => "detail-" + n), "focus-air", "focus-turbo", "focus-cooler"], "details.png", 2);
process.exit(errors.length ? 1 : 0);
