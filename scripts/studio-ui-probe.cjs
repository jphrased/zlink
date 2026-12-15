#!/usr/bin/env node
/**
 * Studio UI probe (real Chromium): serves the built Studio (desktop/dist) and checks keyboard ownership,
 * the scrubber, pointer-cancel and narrow layouts on the simulated demo trips. Exits 1 on any failure.
 *   (cd desktop && npx vite build) && node scripts/studio-ui-probe.cjs
 * Screenshots go to studio-ui-probe/.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const dist = path.join(__dirname, '..', 'desktop', 'dist');
const out = path.join(__dirname, '..', 'studio-ui-probe');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  let p = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(dist) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(dist, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

const fails = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`); if (!ok) fails.push(name); };

async function openDemo(b, w, h) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.goto(`http://127.0.0.1:${server.address().port}/`);
  await p.waitForTimeout(600);
  const open = p.getByRole('button', { name: /Open Trips & Sync/i });
  if (await open.count()) await open.first().click();
  await p.getByRole('button', { name: /Try Demo/i }).first().click();
  await p.locator('.playbar .play').waitFor();
  return p;
}
const playLabel = (p) => p.locator('.playbar .play').innerText();
const now = (p) => p.locator('.playbar [role=slider]').getAttribute('aria-valuenow').then(Number);

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const b = await chromium.launch();
  try {
    const p = await openDemo(b, 1440, 900);
    // 1. Space on a focused button activates that button only, never playback
    const before = await playLabel(p);
    await p.getByRole('button', { name: /Engineer Report/ }).focus();
    await p.keyboard.press('Space');
    await p.waitForTimeout(250);
    check('Space on Engineer Report opens the report', await p.locator('header .tabs button.on').innerText().then((t) => /Engineer Report/.test(t)));
    check('Space on Engineer Report does not toggle playback', (await playLabel(p)) === before, `${before} -> ${await playLabel(p)}`);
    await p.getByRole('button', { name: /^Replay$/ }).click();
    // 2. Space from the workspace still toggles playback
    await p.locator('.center').click({ position: { x: 5, y: 5 } }).catch(() => {});
    await p.evaluate(() => document.activeElement && document.activeElement.blur());
    await p.keyboard.press('Space');
    await p.waitForTimeout(250);
    check('Space from the workspace toggles playback', /Pause/.test(await playLabel(p)));
    await p.keyboard.press('Space');
    // 3. Scrubber keys
    const track = p.locator('.playbar [role=slider]');
    await track.focus();
    await p.keyboard.press('Home');
    const t0 = await now(p);
    await p.keyboard.press('ArrowRight');
    const t1 = await now(p);
    await p.keyboard.press('Shift+ArrowRight');
    const t2 = await now(p);
    await p.keyboard.press('End');
    const max = Number(await track.getAttribute('aria-valuemax'));
    check('Scrubber Home = 0', t0 === 0, String(t0));
    check('Scrubber → = +5 s', Math.abs(t1 - 5000) < 300, String(t1));
    check('Scrubber Shift+→ = +30 s', Math.abs(t2 - t1 - 30000) < 300, String(t2 - t1));
    check('Scrubber End = end', Math.abs((await now(p)) - max) < 300);
    // 4. Pointer cancel ends a drag
    const box = await track.boundingBox();
    await p.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await p.mouse.down();
    check('Pointer down starts a drag', await track.evaluate((e) => e.classList.contains('dragging')));
    await track.evaluate((e) => e.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 })));
    await p.waitForTimeout(100);
    check('Pointer cancel ends the drag', !(await track.evaluate((e) => e.classList.contains('dragging'))));
    await p.mouse.up();
    await p.close();

    // 5. Offline map: every tile/style host blocked. The route and car stay drawn and the map says so, with Retry.
    {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.route((url) => !/^https?:\/\/127\.0\.0\.1/.test(url.href), (r) => r.abort('internetdisconnected'));
      const q = await ctx.newPage();
      const errs = [];
      q.on('pageerror', (e) => errs.push(String(e)));
      await q.goto(`http://127.0.0.1:${server.address().port}/`);
      await q.waitForTimeout(600);
      await q.getByRole('button', { name: /Try Demo/i }).first().click();
      await q.getByRole('button', { name: 'Route Map' }).click();
      const note = q.locator('.rmap .mapnote');
      await note.filter({ hasText: /Basemap unavailable/ }).waitFor({ timeout: 25000 }).catch(() => {});
      check('Offline map explains the basemap failure', /Basemap unavailable/.test(await note.innerText().catch(() => '')), await note.innerText().catch(() => 'no note'));
      check('Offline map still draws the route', (await q.locator('.rmap .leaflet-overlay-pane canvas, .rmap .leaflet-overlay-pane path').count()) > 0);
      check('Offline map keeps its controls', await q.getByRole('button', { name: 'Satellite' }).isVisible());
      await q.getByRole('button', { name: /Retry/ }).click();
      await q.waitForTimeout(300);
      check('Offline map Retry does not crash Replay', errs.length === 0 && (await q.locator('.playbar .play').count()) === 1, errs.join(' | '));
      await q.screenshot({ path: path.join(out, 'studio-offline-map.png') });
      await ctx.close();
    }

    // 6. Layouts: no horizontal overflow and all playback controls on screen
    for (const [w, h] of [[1440, 900], [1024, 768], [800, 600]]) {
      const q = await openDemo(b, w, h);
      const r = await q.evaluate(() => {
        const on = (sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; };
        return { overflow: document.documentElement.scrollWidth - innerWidth, controls: ['.playbar .play', '.playbar [role=slider]', '.playbar .rates', '.playbar .loopbtn', '.sbtoggle'].filter((s) => !on(s)) };
      });
      check(`${w}x${h} no horizontal overflow`, r.overflow <= 0, `${r.overflow}px`);
      check(`${w}x${h} playback controls visible`, r.controls.length === 0, r.controls.join(' '));
      await q.screenshot({ path: path.join(out, `studio-${w}x${h}.png`) });
      await q.close();
    }
  } finally {
    await b.close();
    server.close();
  }
  if (fails.length) { console.error(`${fails.length} failed: ${fails.join('; ')}`); process.exit(1); }
  console.log('All Studio UI checks passed.');
})().catch((e) => { console.error(e); process.exit(1); });
