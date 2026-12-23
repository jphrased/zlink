const { chromium } = require('playwright');
const OUT = process.env.GUIDE_OUT || '/tmp/pdf';
(async () => { const b = await chromium.launch(); const p = await b.newPage();
await p.goto(`file://${OUT}/cover.html`, { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
await p.pdf({ path: `${OUT}/cover.pdf`, format: 'Letter', printBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 } });
await p.goto(`file://${OUT}/zlink.html`, { waitUntil: 'networkidle' }); await p.waitForTimeout(800);
await p.pdf({ path: `${OUT}/body.pdf`, format: 'Letter', printBackground: true, preferCSSPageSize: true,
  displayHeaderFooter: true, headerTemplate: '<div></div>',
  footerTemplate: '<div style="width:100%;font-size:7pt;color:#8a909a;padding:0 16mm;display:flex;justify-content:space-between;font-family:Inter,sans-serif"><span>ZLink · Complete Feature Guide · December 23, 2026</span><span>Page <span class="pageNumber"></span></span></div>' });
await b.close(); })();
