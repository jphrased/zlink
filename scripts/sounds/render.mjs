// node render.mjs: renders sounds.js to raw/<set>-<name>.f32 (48 kHz stereo) in headless Chromium
import { createRequire } from 'module'; import fs from 'fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch(); const p = await b.newPage();
p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => /error|warn/.test(m.type()) && console.log(m.text()));
await p.setContent('<p>');
await p.evaluate(() => { let s = 12345; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; });
await p.addScriptTag({ path: 'node_modules/tone/build/Tone.js' }); await p.addScriptTag({ path: 'sounds.js' });
for (const [s, n, len] of await p.evaluate(() => LIST)) fs.writeFileSync(`raw/${s}-${n}.f32`, Buffer.from(await p.evaluate(([s, n]) => renderOne(s, n), [s, n]), 'base64'));
await b.close();
