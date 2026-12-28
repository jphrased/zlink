#!/usr/bin/env node
/**
 * Map probe (CI, real network): loads the phone's Trip Replay map page (src/map/mapHtml.ts, MapLibre inlined) in
 * headless Chromium the way the Android WebView does (an opaque-origin page with no base URL), draws a short
 * route, and checks that the street map (OpenFreeMap) and satellite (keyless Esri, and the token path if
 * ARCGIS_TOKEN is set) actually load tiles. Also checks the tile hosts ZLink Studio uses.
 * Writes map-probe/*.png and map-probe/report.md; exits 1 if the street or keyless satellite map fails.
 *
 * Needs: npm ci (for the vendored MapLibre + typescript) and playwright with Chromium.
 *   node scripts/map-probe.cjs
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const out = path.join(root, 'map-probe');
fs.mkdirSync(out, { recursive: true });

function load(p) {
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  new Function('require', 'module', 'exports', js)((x) => load(path.resolve(path.dirname(p), x) + '.ts'), m, m.exports);
  return m.exports;
}
const { mapHtml } = load(path.join(root, 'src/map/mapHtml.ts'));

// a ~2 km loop in downtown LA
const coords = [];
for (let k = 0; k <= 60; k++) { const a = (k / 60) * Math.PI * 2; coords.push([-118.2437 + 0.01 * Math.cos(a), 34.0522 + 0.007 * Math.sin(a)]); }
const lons = coords.map((c) => c[0]), lats = coords.map((c) => c[1]);
const route = { type: 'route', coords, v: coords.map((_, i) => [i / 60, 0.5, 0.5, 0.5, 0.5]), idx: coords.map((_, i) => i), bounds: [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]] };

async function probe(browser, name, init) {
  const page = await browser.newPage({ viewport: { width: 420, height: 320 } });
  const hosts = {};
  page.on('response', (r) => { const u = r.url(); if (!u.startsWith('http')) return; const h = new URL(u).host; const k = `${h} ${r.status()}`; hosts[k] = (hosts[k] || 0) + 1; });
  page.on('requestfailed', (r) => { const u = r.url(); if (!u.startsWith('http')) return; const k = `${new URL(u).host} FAILED ${r.failure()?.errorText}`; hosts[k] = (hosts[k] || 0) + 1; });
  await page.addInitScript(() => { window.__msgs = []; window.ReactNativeWebView = { postMessage: (s) => window.__msgs.push(JSON.parse(s)) }; });
  await page.goto('data:text/html;base64,' + Buffer.from(mapHtml()).toString('base64'));
  const post = (o) => page.evaluate((s) => window.dispatchEvent(new MessageEvent('message', { data: s })), JSON.stringify(o));
  await page.waitForFunction(() => window.__msgs.some((m) => m.type === 'boot'), null, { timeout: 15000 }).catch(() => {});
  await post(init);
  await page.waitForFunction(() => window.__msgs.some((m) => m.type === 'ready' || m.type === 'fatal'), null, { timeout: 30000 }).catch(() => {});
  await post(route);
  await post({ type: 'mode', i: 0 });
  await post({ type: 'cursor', lon: coords[10][0], lat: coords[10][1], heading: 90, trail: coords.slice(0, 10) });
  await page.waitForTimeout(8000);
  const msgs = await page.evaluate(() => window.__msgs);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  await page.close();
  const ready = msgs.some((m) => m.type === 'ready');
  const fatal = msgs.find((m) => m.type === 'fatal');
  const baseFail = msgs.filter((m) => m.type === 'basemap' && !m.ok).pop();
  // street: style + TileJSON + at least one tile; satellite: at least one imagery tile
  const ok200 = Object.entries(hosts).filter(([k]) => / 200$/.test(k)).reduce((a, [, n]) => a + n, 0);
  const tileOk = ok200 >= (init.basemap === 'street' ? 3 : 1);
  const ok = ready && !fatal && !baseFail && tileOk;
  return { name, ok, ready, fatal: fatal?.msg, basemap: baseFail?.msg, hosts, logs: msgs.filter((m) => m.type === 'log').map((m) => m.msg) };
}

async function head(url) {
  try { const r = await fetch(url, { headers: { Origin: 'null' } }); const b = await r.arrayBuffer(); return `${r.status} ${r.headers.get('content-type')} ${b.byteLength} B, CORS ${r.headers.get('access-control-allow-origin')}`; }
  catch (e) { return `ERROR ${e.message}`; }
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const runs = [
    await probe(browser, 'phone-street-night', { type: 'init', basemap: 'street', day: false, token: null }),
    await probe(browser, 'phone-street-day', { type: 'init', basemap: 'street', day: true, token: null }),
    await probe(browser, 'phone-satellite-keyless', { type: 'init', basemap: 'satellite', day: false, token: null }),
  ];
  if (process.env.ARCGIS_TOKEN) runs.push(await probe(browser, 'phone-satellite-token', { type: 'init', basemap: 'satellite', day: false, token: process.env.ARCGIS_TOKEN }));
  await browser.close();
  const hosts = {
    'OpenFreeMap dark style': await head('https://tiles.openfreemap.org/styles/dark'),
    'OpenFreeMap TileJSON': await head('https://tiles.openfreemap.org/planet'),
    'Esri keyless imagery tile': await head('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/12/1635/701'),
    'Studio Road view: elevation tile': await head('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/701/1635.png'),
    'CARTO dark_all tile (old Studio map)': await head('https://a.basemaps.cartocdn.com/dark_all/12/701/1635.png'),
  };
  let md = '# Map probe\n\n| run | result | detail |\n|---|---|---|\n';
  for (const r of runs) md += `| ${r.name} | ${r.ok ? 'OK' : 'FAIL'} | ready=${r.ready}${r.fatal ? ' fatal=' + r.fatal : ''}${r.basemap ? ' basemap=' + r.basemap : ''} · ${Object.entries(r.hosts).map(([k, n]) => `${k}×${n}`).join(', ')}${r.logs.length ? ' · logs: ' + r.logs.slice(0, 3).join(' / ') : ''} |\n`;
  md += '\n| endpoint | response |\n|---|---|\n';
  for (const [k, v] of Object.entries(hosts)) md += `| ${k} | ${v} |\n`;
  fs.writeFileSync(path.join(out, 'report.md'), md);
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  const must = runs.filter((r) => r.name !== 'phone-satellite-token');
  process.exit(must.every((r) => r.ok) ? 0 : 1);
})();
