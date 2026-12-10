// Mockups of the ZLink Wear OS screens, mirroring ZLinkWatchApp.kt (colours, text, sizes in sp≈px at 240 dp)
const { chromium } = require('playwright');
const C = { amber:'#FFB300', red:'#FF3B30', green:'#22C55E', cyan:'#22D3EE', dim:'#8A93A3', card:'#15181D', track:'#1C2027', white:'#FFFFFF' };
const t = (txt, o={}) => `<div class="t" style="color:${o.c||C.white};font-size:${o.s||11}px;${o.b?'font-weight:700;':''}${o.ls?`letter-spacing:${o.ls}px;`:''}${o.sans?'font-family:var(--sans);':''}${o.st||''}">${txt}</div>`;
const status = (txt, c) => `<div class="it">${t(txt,{c,s:11,st:'text-align:center;width:100%'})}</div>`;
const note = (txt, s=9) => `<div class="it">${t(txt,{c:C.dim,s,sans:1,st:'text-align:center;padding:0 6px'})}</div>`;
const btn = (title, sub, c) => `<div class="it"><div class="btn">${t(title,{c,s:13,b:1})}${sub?t(sub,{c:C.dim,s:9,sans:1,st:'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%'}):''}</div></div>`;
const mode = (label, sel) => `<div class="it"><div class="btn mode ${sel?'sel':''}">${t(label,{c:sel?'#000':C.white,s:13,b:1})}</div></div>`;
const MODES = [['street','STREET / CRUISE'],['spirited','SPIRITED / CANYON'],['track','TRACK / REDLINE'],['auto','AUTO-SMART'],['stealth','STEALTH / MUTE']];
const modes = sel => MODES.map(([id,l]) => mode(l, id===sel)).join('');
const item = html => `<div class="it">${html}</div>`;

function ring({ rpm, target, pre, flash }) {
  const R=114.5, cx=120, cy=120, stroke=10, max=7500, start=135, sweep=270;
  const pt = (deg, r) => [cx + r*Math.cos(deg*Math.PI/180), cy + r*Math.sin(deg*Math.PI/180)];
  const arc = (a0, a1, r) => { const [x0,y0]=pt(a0,r), [x1,y1]=pt(a1,r); return `M${x0} ${y0} A${r} ${r} 0 ${a1-a0>180?1:0} 1 ${x1} ${y1}`; };
  const frac = Math.min(1, rpm/max);
  const warn = pre ?? (target!=null ? target-800 : null);
  const col = target==null ? C.amber : rpm>=target ? C.red : (warn!=null && rpm>=warn) ? C.amber : C.green;
  const tick = (r, c) => { const a = start + sweep*Math.min(1,r/max); const [x1,y1]=pt(a, 117-17), [x2,y2]=pt(a,117); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`; };
  return `<svg class="ring" viewBox="0 0 240 240"><path d="${arc(start,start+sweep,R-2)}" stroke="${C.track}" stroke-width="${stroke}" fill="none" stroke-linecap="round"/>
    ${frac>0?`<path d="${arc(start,start+sweep*frac,R-2)}" stroke="${col}" stroke-width="${stroke}" fill="none" stroke-linecap="round"/>`:''}
    ${pre?tick(pre,C.amber):''}${target?tick(target,C.white):''}
    ${flash?`<circle cx="120" cy="120" r="${R-2}" stroke="${flash}" stroke-width="14" fill="none"/>`:''}</svg>`;
}
const cockpitHead = (o) => item(`<div class="col">
  ${t(`● ${o.phone||'S25'} LINKED · ${o.topo||'PHONE + WATCH + OBD'}`,{c:C.green,s:8,ls:1})}
  ${t(o.rpm==null?'--':o.gear,{s:64,b:1,st:'line-height:1'})}
  ${t(`${o.rpm==null?'--':o.rpm} RPM`,{s:15})}
  ${t(o.modeLine,{c:C.amber,s:10})}
  ${t(`${o.speed}&nbsp;&nbsp;&nbsp;♥ ${o.hr}`,{c:C.dim,s:10})}</div>`);
const launch = (inner) => item(`<div class="launch">${t('LAUNCH TIMER',{c:C.red,s:11,b:1})}${inner}</div>`);
const metric = (label, value, sub, color) => `<div class="metric">${t(label,{c:C.dim,s:9,ls:1})}${t(value,{c:color,s:20,b:1})}${sub?t(sub,{c:color,s:9}):''}</div>`;

const S = [];
// ---- Gate (state A)
S.push({ id:'w01-gate', center:1, items:[
  item(t('ZLINK',{c:C.amber,s:20,b:1,ls:3})),
  status('✓ Linked: Galaxy S25 Ultra', C.green), status('✓ ZLink installed on phone', C.green), status('✓ Phone app replied 4s ago', C.green),
  note('Connect to the car or start the simulator in ZLink on the phone. This unlocks by itself.', 11),
  btn('TEST BUZZ','SPIRITED / CANYON pattern',C.amber), btn('PING PHONE','last heard 4s ago',C.cyan), modes('spirited') ]});
S.push({ id:'w02-gate-notlinked', center:1, items:[
  item(t('ZLINK',{c:C.amber,s:20,b:1,ls:3})),
  status('✕ Not linked to a phone', C.red), status('… Phone app: no reply yet', C.dim),
  note('Tap PING PHONE. If it never replies, open ZLink on the phone once.', 11),
  status('MANUAL mode: pick what to do', C.dim),
  btn('TEST BUZZ','STREET / CRUISE pattern',C.amber), btn('PING PHONE','wake the phone app',C.cyan), btn('START SOLO','record on the watch only',C.white) ]});
S.push({ id:'w03-gate-modes', center:9, items:[
  item(t('ZLINK',{c:C.amber,s:20,b:1,ls:3})), status('✓ Linked: Galaxy S25 Ultra', C.green), status('✓ ZLink installed on phone', C.green), status('✓ Phone app replied 4s ago', C.green),
  note('Connect to the car or start the simulator in ZLink on the phone. This unlocks by itself.', 11),
  btn('TEST BUZZ','SPIRITED / CANYON pattern',C.amber), btn('PING PHONE','last heard 4s ago',C.cyan), ...MODES.map(([id,l])=>mode(l,id==='spirited')),
  btn('SETTINGS','AUTO · haptics medium',C.dim), item(t('♥ 88',{c:C.red,s:13})) ]});
// ---- Cockpit (state B)
const cock = (o) => ({ id:o.id, center:0, ring:o.ring, items:[cockpitHead(o), ...(o.extra||[]), modes(o.mode), btn('THERMAL & BOOST','oil · coolant · IAT · boost',C.cyan), btn('BOOKMARK','or double-press Back',C.white)] });
S.push(cock({ id:'w04-cockpit', gear:'3', rpm:4820, modeLine:'SPIRITED · 6200', speed:'58 MPH', hr:104, mode:'spirited', ring:{rpm:4820,target:6200,pre:5400} }));
S.push(cock({ id:'w05-cockpit-prewarn', gear:'3', rpm:5650, modeLine:'SPIRITED · 6200', speed:'68 MPH', hr:118, mode:'spirited', ring:{rpm:5650,target:6200,pre:5400} }));
S.push(cock({ id:'w06-cockpit-shift', gear:'3', rpm:6240, modeLine:'SPIRITED · 6200', speed:'75 MPH', hr:122, mode:'spirited', ring:{rpm:6240,target:6200,pre:5400,flash:C.amber} }));
S.push(cock({ id:'w07-cockpit-auto', gear:'4', rpm:3100, modeLine:'AUTO-SMART → STREET · 3400', speed:'61 MPH', hr:79, mode:'auto', ring:{rpm:3100,target:3400,pre:3000} }));
S.push(cock({ id:'w08-cockpit-knock', gear:'2', rpm:5100, modeLine:'TRACK · 7000', speed:'49 MPH', hr:131, mode:'track', ring:{rpm:5100,target:7000,pre:6200,flash:C.red} }));
S.push(cock({ id:'w09-cockpit-norpm', gear:'--', rpm:null, modeLine:'STREET', speed:'34 MPH', hr:81, mode:'street', topo:'PHONE + WATCH', ring:{rpm:0} }));
S.push({ id:'w10-launch-armed', center:1, dy:62, ring:{rpm:3900,target:7000,pre:6200}, items:[cockpitHead({gear:'1',rpm:3900,modeLine:'TRACK · 7000',speed:'0 MPH',hr:126}), launch(t('SET',{c:C.amber,s:30,b:1})+t('buzz · buzz · GO',{c:C.dim,s:9,sans:1})), modes('track')] });
S.push({ id:'w11-launch-result', center:1, dy:62, ring:{rpm:1500,target:7000,pre:6200}, items:[cockpitHead({gear:'N',rpm:1500,modeLine:'TRACK · 7000',speed:'0 MPH',hr:134}), launch(t('0-60&nbsp;&nbsp;4.38 s',{s:15})+t('RT 312 ms · 0.71 g · 1→2 410 ms',{c:C.dim,s:9})+t('ARM AGAIN',{c:C.amber,s:12,b:1,st:'margin-top:4px'})), modes('track')] });
S.push({ id:'w12-cockpit-menu', center:7, ring:{rpm:2400,target:6200,pre:5400}, items:[cockpitHead({gear:'5',rpm:2400,modeLine:'SPIRITED · 6200',speed:'64 MPH',hr:92}), modes('spirited'), btn('THERMAL & BOOST','oil · coolant · IAT · boost',C.cyan), btn('BOOKMARK','2 this session · or double-press Back',C.white), btn('SETTINGS','AUTO · haptics medium',C.dim)] });
// ---- Thermal
S.push({ id:'w13-thermal', fixed:`<div class="grid">${metric('OIL','212°','READY',C.green)}${metric('COOLANT','198°',null,C.white)}${metric('IAT','104°',null,C.white)}${metric('BOOST','14.2','pk 17.8',C.amber)}</div>` });
S.push({ id:'w14-thermal-cold', fixed:`<div class="grid">${metric('OIL','148°','COLD',C.cyan)}${metric('COOLANT','176°',null,C.white)}${metric('IAT','142°',null,C.red)}${metric('BOOST','-8.1','pk 6.4',C.amber)}</div>` });
// ---- Solo
const soloHead = (o) => item(`<div class="col"><div class="pill">${t(o.topo,{c:C.amber,s:9})}</div>
  ${t(o.mph,{s:56,b:1,st:'line-height:1'})}${t(o.gps,{c:C.dim,s:10})}${t(o.rec,{c:o.recC||C.red,s:10})}
  ${t(`♥ ${o.hr}&nbsp;&nbsp;&nbsp;0-60 ${o.l||'--'} (best ${o.b||'--'})`,{c:C.dim,s:10})}${o.obd?t(o.obd,{c:o.obdC||C.green,s:9,st:'text-align:center'}):''}</div>`);
S.push({ id:'w15-solo', center:0, items:[soloHead({topo:'⌚ SOLO MODE (LTE/GPS)',mph:'47',gps:'MPH (watch GPS)',rec:'● REC 12:41 · 6.3 mi',hr:96,l:'5.1s',b:'4.9'}), btn('BOOKMARK','1 this trip · or double-press Back',C.white), btn('RETRY PHONE LINK','phone out of range',C.cyan), btn('END TRIP','saves it; syncs when the phone is back',C.red)] });
S.push({ id:'w16-solo-obd', center:0, items:[soloHead({topo:'⌚ DIRECT OBD',mph:'52',gps:'MPH (watch GPS)',rec:'● REC 3:08 · 1.9 mi',hr:101,obd:'OBD 3420 RPM · 51 MPH'}), btn('BOOKMARK','or double-press Back',C.white), btn('RETRY PHONE LINK','1 trip(s) waiting to sync',C.cyan), btn('END TRIP','saves it; syncs when the phone is back',C.red)] });
S.push({ id:'w17-solo-wait', center:0, items:[soloHead({topo:'⌚ SOLO MODE (LTE/GPS)',mph:'--',gps:'waiting for GPS…',rec:'Recording starts when you move',recC:C.dim,hr:74}), btn('BOOKMARK','or double-press Back',C.white), btn('RETRY PHONE LINK','2 trip(s) waiting to sync',C.cyan), btn('TEST BUZZ','STREET / CRUISE pattern',C.amber)] });
// ---- Settings
const settings = [item(t('SETTINGS',{c:C.amber,s:14,b:1})), status('Phone link',C.dim), mode('AUTO',true), mode('MANUAL',false),
  note('Auto: unlocks with the phone, or goes solo after 5 s without it. Manual: stays on the gate until you choose.'),
  status('Haptic strength',C.dim), mode('LIGHT',false), mode('MEDIUM',true), mode('STRONG',false),
  note('Heat, knock and oil-pressure alerts never drop below 80 %.'), status('Shift hand (right wrist)',C.dim),
  btn('GATE CALIBRATION','calibrated · tap to redo',C.amber), btn('CLEAR CALIBRATION',null,C.dim),
  status('Direct OBD-II (experimental)',C.dim), mode('DIRECT OBD: OFF',false),
  note('Solo drives only. BLE adapters (Vgate, Veepeak BLE, vLinker BLE mode). Not the OBDLink MX+ (Classic Bluetooth). The phone must not be connected to the adapter at the same time.')];
S.push({ id:'w18-settings', center:1, items:settings });
S.push({ id:'w19-settings-haptics', center:7, items:settings });
S.push({ id:'w20-settings-obd', center:14, items:settings });
// ---- Calibration
S.push({ id:'w21-calib-intro', center:1, items:[item(t('GATE CALIBRATION',{c:C.amber,s:13,b:1})),
  note('Parked, engine off, seated as you drive. Put your hand where it rests at each spot, tap CAPTURE and hold still 1.5 s. Wheel, then gears 1 to 6, then R.',10), btn('START','8 positions',C.green)] });
S.push({ id:'w22-calib-step', center:1, items:[item(t('GATE CALIBRATION',{c:C.amber,s:13,b:1})),
  item(`<div class="col">${t('4 / 8',{c:C.dim,s:10})}${t('HAND ON 3',{s:40,b:1,st:'line-height:1.1'})}</div>`), btn('CAPTURE','then move to the next spot',C.green), btn('CANCEL',null,C.dim)] });
S.push({ id:'w23-calib-hold', center:1, items:[item(t('GATE CALIBRATION',{c:C.amber,s:13,b:1})),
  item(`<div class="col">${t('1 / 8',{c:C.dim,s:10})}${t('HAND ON WHEEL',{s:18,b:1})}</div>`), btn('HOLD STILL…','1.5 s',C.amber), btn('CANCEL',null,C.dim)] });
// ---- Overlays
S.push({ id:'w24-cooldown', fixed:`<svg class="ring" viewBox="0 0 240 240"><circle cx="120" cy="120" r="107" stroke="${C.track}" stroke-width="10" fill="none"/>
  <circle cx="120" cy="120" r="107" stroke="${C.cyan}" stroke-width="10" fill="none" stroke-linecap="round" stroke-dasharray="${2*Math.PI*107*0.62} 999" transform="rotate(-90 120 120)"/></svg>
  <div class="col">${t('TURBO COOL-DOWN',{c:C.cyan,s:11,ls:1})}${t('56',{s:54,b:1,st:'line-height:1.05'})}${t('idle, then shut off · tap to hide',{c:C.dim,s:9})}</div>` });
S.push({ id:'w25-ambient', ambient:1, fixed:`<div class="col">${t('ZLINK',{c:C.dim,s:12,ls:3})}${t('4',{s:48,st:'line-height:1.1;font-weight:300;-webkit-text-stroke:0'})}${t('SPIRITED',{c:C.dim,s:11})}</div>` });

const css = `
:root{--mono:'DejaVu Sans Mono',monospace;--sans:'DejaVu Sans',sans-serif}
*{box-sizing:border-box;margin:0;padding:0}
body{background:transparent;width:300px;height:300px;display:flex;align-items:center;justify-content:center;font-family:var(--mono)}
.case{width:296px;height:296px;border-radius:84px;background:linear-gradient(145deg,#4a4d52,#1d1f22 45%,#34373b);display:flex;align-items:center;justify-content:center;box-shadow:inset 0 0 0 2px #5b5f65,inset 0 0 18px #000}
.bezel{width:262px;height:262px;border-radius:50%;background:#050505;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 3px #2a2c2f}
.screen{position:relative;width:240px;height:240px;border-radius:50%;overflow:hidden;background:#000}
.ring{position:absolute;inset:0;width:240px;height:240px}
.list{position:absolute;left:0;right:0;top:0;padding:0 14px;display:flex;flex-direction:column;align-items:center;gap:4px}
.it{width:100%;display:flex;justify-content:center;transform-origin:center}
.t{line-height:1.25;white-space:pre-wrap}
.col{display:flex;flex-direction:column;align-items:center;max-width:100%;text-align:center}
.btn{width:100%;height:52px;border-radius:26px;background:${C.card};display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 14px}
.mode{border:1px solid ${C.track}} .mode.sel{background:${C.amber};border-color:${C.amber}}
.launch{width:100%;border-radius:22px;background:${C.card};border:1px solid ${C.red};padding:10px;display:flex;flex-direction:column;align-items:center}
.pill{border-radius:10px;background:${C.card};padding:2px 8px}
.grid{display:grid;grid-template-columns:84px 84px;gap:6px}
.metric{width:84px;height:66px;border-radius:14px;background:${C.card};padding:6px;display:flex;flex-direction:column;align-items:center;justify-content:center}
.center{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.pi{position:absolute;inset:0}
`;
function page(s) {
  const body = s.fixed ? `<div class="center">${s.fixed}</div>` : `${s.ring?ring(s.ring):''}<div class="list" id="list">${s.items.join('')}</div><svg class="pi" viewBox="0 0 240 240" id="pi"></svg>`;
  return `<!doctype html><html><head><style>${css}</style></head><body><div class="case"><div class="bezel"><div class="screen" style="${s.ambient?'':''}">${body}</div></div></div>
<script>
(function(){const list=document.getElementById('list'); if(!list) return;
 const its=[...list.children]; const ci=${s.center||0}; const c=its[Math.min(ci,its.length-1)];
 const off=120-(c.offsetTop+c.offsetHeight/2)+${s.dy||0}; list.style.top=off+'px';
 const H=list.scrollHeight; let vis=0;
 its.forEach(el=>{const y=off+el.offsetTop+el.offsetHeight/2; const d=Math.abs(y-120)/120; const k=Math.max(0,(d-0.45)/0.55);
   el.style.transform='scale('+(1-0.32*k)+')'; el.style.opacity=String(1-0.75*k*k);});
 // position indicator (right edge arc)
 const frac=Math.min(1,240/H), pos=Math.min(1,Math.max(0,-off/(H-240||1)));
 const a0=-33, sweep=66, s0=a0+sweep*pos*(1-frac), s1=s0+sweep*frac;
 const pt=a=>[120+113*Math.cos(a*Math.PI/180),120+113*Math.sin(a*Math.PI/180)];
 if(H>250 && !${!!s.ring}){const [x0,y0]=pt(a0),[x1,y1]=pt(a0+sweep),[p0,q0]=pt(s0),[p1,q1]=pt(s1);
 document.getElementById('pi').innerHTML='<path d="M'+x0+' '+y0+' A113 113 0 0 1 '+x1+' '+y1+'" stroke="#2a2e35" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M'+p0+' '+q0+' A113 113 0 0 1 '+p1+' '+q1+'" stroke="#d0d4da" stroke-width="5" stroke-linecap="round" fill="none"/>';}
})();
</script></body></html>`;
}
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport:{width:300,height:300}, deviceScaleFactor:2 });
  const only = process.argv[2];
  for (const s of S) { if (only && !s.id.includes(only)) continue;
    await p.setContent(page(s)); await p.waitForTimeout(50);
    await p.screenshot({ path:`/tmp/wshots/${s.id}.png`, omitBackground:true }); }
  await b.close(); console.log(S.length,'screens');
})();
