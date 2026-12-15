import * as THREE from 'three';
import { OrbitControls } from './OrbitControls.js';
import { GLTFLoader } from './GLTFLoader.js';
import { RoomEnvironment } from './RoomEnvironment.js';

const embedded = new URLSearchParams(location.search).get('embed') === '1';
if (embedded)
  document.body.classList.add('compact', 'embedded');
    const container = document.getElementById('canvas-container');
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c0f14);
    scene.fog = new THREE.FogExp2(0x0c0f14, 0.032);

    const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.05, 100);
    camera.position.set(3.4, 1.55, 3.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, embedded ? 1.5 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.45;
    container.appendChild(renderer.domElement);

    // Studio IBL Environment so Gun Metallic clearcoat reflects evenly from all angles
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.85;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.65, 0);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.495;

    // Balanced 3-point studio lighting (softened to eliminate harsh hood hotspots)
    scene.add(new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 1.35));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
    keyLight.position.set(5, 7, 5);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x93c5fd, 1.1);
    fillLight.position.set(-5, 3, -4);
    scene.add(fillLight);

    const grid = new THREE.GridHelper(30, 60, 0x263449, 0x151d28);
    scene.add(grid);

    const state = {
      speedMph: 0, steerDeg: 0, gear: 'N',
      longG: 0, latG: 0, rpm: 850,
      throttle: 0, brake: 0, clutch: 0,
      boostPsi: 0, heatPct: 35,
      drl: true, headlights: false, turnL: false, turnR: false,
      xray: false, demo: false
    };

    const nodes = {};
    const mats = {};
    const exteriorMats = [];
    let carRoot = null;

    const GEAR_ANGLES = {
      'N': [0, 0],
      '1': [-0.20,  0.17],
      '2': [ 0.20,  0.17],
      '3': [-0.20,  0.00],
      '4': [ 0.20,  0.00],
      '5': [-0.20, -0.17],
      '6': [ 0.20, -0.17],
      'R': [ 0.22, -0.26]
    };

    const loader = new GLTFLoader();
const white='#F8FAFC',ice='#E0F2FE',gray='#a0afc2',line='#303c4c',yellow='#FFD100',red='#E11D2A',green='#22C55E',rad=Math.PI/180;
const fmt=(v,n=0)=>finite(v)?v.toFixed(n):'--';
function ink(c,t,x,y,size,color=white,align='center',digits=false){
 c.font='bold '+size+'px '+(digits?'Consolas, monospace':'Arial, sans-serif');c.textAlign=align;c.textBaseline='middle';c.fillStyle=color;c.fillText(t,x,y)
}
function rect(c,x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h)}
function stroke(c,x,y,X,Y,color,width=2){c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke()}
function arc(c,x,y,r,a,b,col,w){c.beginPath();c.arc(x,y,r,a*rad,b*rad);c.lineWidth=w;c.strokeStyle=col;c.stroke()}
function bars(c,x,y,w,v,lo,hi,color=yellow,n=20,h=10){
 for(let i=0;i<n;i++)rect(c,x+i*w/n,y,w/n-3,h,finite(v)&&i<Math.round(n*clamp((v-lo)/(hi-lo)))?color:'#26313d')
}
function circle(c,x,y,r){
 for(const f of [.5,1])arc(c,x,y,r*f,0,360,line,3);
 stroke(c,x-r,y,x+r,y,line);stroke(c,x,y-r,x,y+r,line);
 ink(c,'1.0G',x-8,y-r+13,14,gray,'right');ink(c,'0.5',x-7,y-r/2+11,14,gray,'right');
 const {latG:a,longG:b}=state;
 if(finite(a)&&finite(b)){
  const k=r/Math.max(1,Math.hypot(a,b)),X=x+k*a,Y=y-k*b;
  stroke(c,x,y,X,Y,yellow,3);arc(c,X,Y,8,0,360,white,6);arc(c,X,Y,4,0,360,yellow,8);
 }else ink(c,'--',x,y,30);
}
const rpmMarks=[42,80,115,150,185,215,242,270,308];
function angle(rpm){
 const t=clamp(rpm,8000)/1000,i=Math.min(7,Math.floor(t));
 return THREE.MathUtils.lerp(rpmMarks[i],rpmMarks[i+1],t-i);
}
const CX=624,CY=232, GX=164,GY=284, peaks=[0,0,0,0],trace=[];
let dialPlate;
function lettering(c,t,x,y,size,align='center',color='#f8fbff',italic=false){
 c.font=(italic?'italic ':'')+'bold '+size+'px "Bahnschrift","Arial",sans-serif';
 c.textAlign=align;c.textBaseline='middle';c.fillStyle=color;c.fillText(t,x,y);
}
function poly(c,fill,pts){
 c.beginPath();for(const [x,y] of pts)c.lineTo(x,y);c.closePath();c.fillStyle=fill;c.fill();
}
function disk(c,x,y,r,col){c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=col;c.fill()}
function gradient(c,y,h,colors){
 const g=c.createLinearGradient(0,y,0,y+h);colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));return g;
}
function glint(c,x,y,w,h,stops){
 c.save();c.translate(x,y);c.scale(w,h);
 const g=c.createRadialGradient(0,0,0,0,0,1);
 stops.forEach((v,i)=>g.addColorStop(i/(stops.length-1),v));rect(c,-1,-1,2,2,g);c.restore();
}
function radial(c,x,y,a,lo,hi,col,width){
 const u=Math.cos(rad*a),v=Math.sin(rad*a);stroke(c,x+lo*u,y+lo*v,x+hi*u,y+hi*v,col,width);
}
function ringPlate(c){
 rect(c,0,0,1280,480,'#060911');
 glint(c,CX,224,792,340,['#102451','#0b1836','#050d2000']);
 for(let s of [-1,1]){
  for(let j=0;j<6;j++)stroke(c,CX,245,CX+s*690,118+j*9,'#5682bc12',4);
  poly(c,'#446bab12',[[CX,235],[CX+s*700,405],[CX+s*700,480],[CX+s*370,480]]);
 }
 glint(c,CX,426,615,65,['#6970aa46','#35386b33','#00000000']);
 const silver=gradient(c,30,399,['#ffffff','#9baabe','#e8f4ff','#8799b6','#ffffff']);
 disk(c,CX,CY,199,'#03091688');
 arc(c,CX,CY,199,0,360,silver,3);
 arc(c,CX,CY,182,42,308,'#33405c',29);
 arc(c,CX,CY,182,angle(6600),308,'#D91E2A',30);
 for(let r=169;r<197;r+=4)arc(c,CX,CY,r,42,308,'#e5f1ff80',1);
 for(let i=0;i<=80;i++){
  const a=angle(i*100),l=i%10===0?29:i%5===0?19:6;
  if(l>6)radial(c,CX,CY,a,198-l,198,'#070b1e',l===29?10:6);
  radial(c,CX,CY,a,198-l,198,'#fcfdff',l===29?6:l===19?3:1.3);
 }
 for(let i=0;i<9;i++){
  const a=rpmMarks[i]*rad;
  lettering(c,i,CX+151*Math.cos(a),CY+151*Math.sin(a),31,'center',white,true);
 }
 // Optical rays and a machined Z badge.
 glint(c,CX,CY,190,105,['#91dcffac','#1868d34d','#0033bb00']);
 glint(c,CX,CY,285,25,['#e0f2fe','#38bdf85a','#38bdf800']);
 glint(c,CX,CY,330,3,['#ffffff','#a8d8ff98','#38bdf800']);
 glint(c,CX,CY,86,35,['#fff','#dcf1ffbd','#a6d6ff00']);
 c.save();c.translate(CX,CY);c.shadowColor='#010817';c.shadowBlur=4;c.shadowOffsetY=2;
 const z=[[-27,-14],[36,-14],[9,-2],[17,-2],[13,2],[1,2],[-16,9],[33,9],[26,14],[-36,14],[-9,2],[-17,2],[-13,-2],[-1,-2],[16,-9],[-33,-9]];
 poly(c,gradient(c,-14,28,['#fafcff','#65778d','#1b2944','#eaf3ff','#77899d']),z);
 c.shadowBlur=0;c.shadowOffsetY=0;c.strokeStyle='#13213c';c.lineWidth=1.4;c.stroke();c.restore();

 lettering(c,'G-Force',GX,149,24);
 for(const [r,w] of [[33,2.4],[67,1.3],[96,1],[100,2.5]])arc(c,GX,GY,r,0,360,silver,w);
 stroke(c,GX-97,GY,GX+97,GY,'#d3e3f9',1.5);stroke(c,GX,GY-97,GX,GY+97,'#d3e3f9',1.5);
 for(let i=0;i<4;i++)disk(c,338,253+21*i,5,i===1?'#fff':'#b1bfd6');
 for(const x of [951,1162]){
  arc(c,x,281,87,0,360,silver,2);
  for(const [a,b] of [[210,330],[30,150]]){
   for(let r=79;r<=85;r+=3)arc(c,x,281,r,a,b,silver,1.4);
   arc(c,x,281,82,a===210?302:30,a===210?330:57,'#d91e2a',8);
   for(let j=0;j<=4;j++)radial(c,x,281,a+j*30,j%2?76:70,87,white,j%2?2:4);
  }
  stroke(c,x-70,281,x+70,281,'#c4d4ea',1.5);
 }
 lettering(c,'ENG OIL TEMP',951,173,21,'center',white,true);
 lettering(c,'WATER TEMP',1162,173,21,'center',white,true);
 lettering(c,'DIFF OIL',1162,391,21,'center',white,true);
 // Fuel pump and gauge frame.
 c.save();c.translate(348,442);c.strokeStyle=white;c.lineWidth=2.5;c.strokeRect(0,0,14,19);
 rect(c,2,9,10,10,white);rect(c,-2,19,19,2,white);
 c.beginPath();c.moveTo(14,8);c.bezierCurveTo(24,7,15,19,22,18);c.lineTo(22,6);c.lineTo(17,1);c.stroke();c.restore();
 lettering(c,'0',781,453,16); lettering(c,'1',979,453,16);
}
function drawClusterCanvas(c){
 if(!dialPlate){
  dialPlate=document.createElement('canvas');dialPlate.width=1280;dialPlate.height=480;
  ringPlate(dialPlate.getContext('2d'));
 }
 c.drawImage(dialPlate,0,0);
 const {speedMph,gear,rpm,latG,longG,oilTemp,oilPressure,coolantTemp,diffTemp,tmOilTemp}=displayState;
 const lightCount=finite(rpm)&&rpm>=4500?Math.min(8,1+Math.floor((rpm-4500)*7/2500)):0;
 for(let i=0;i<8;i++){
  const x=CX-196+i*49,shade=i<3?'#82ee56':i<5?'#ffbb2b':'#ff3045';
  c.save();c.globalAlpha=i<lightCount?1:.24;
  if(i<lightCount){c.shadowColor=shade;c.shadowBlur=9}
  const dx=4-i;
  poly(c,shade,[[x,9],[x+46,9],[x+46+dx-1,21],[x+dx,21]]);
  c.globalAlpha*=.28;rect(c,x+dx+2,24,40,3,shade);c.restore();
 }
 if(finite(rpm)){
  const a=angle(rpm);
  if(a>42)arc(c,CX,CY,182,42,Math.min(a,angle(6600)),'#fffefa99',21);
  c.save();c.translate(CX,CY);c.rotate(a*rad);c.shadowColor='#ef233ca0';c.shadowBlur=8;
  poly(c,'#E11D2A',[[55,0],[188,-5],[195,-3],[195,3],[188,5]]);
  stroke(c,76,0,191,0,'#ff7c70',1.6);c.restore();
 }else lettering(c,'--',CX,118,26);
 rect(c,CX-44,317,88,21,'#0b1630');lettering(c,'RPMx1000',CX,CY+96,16);
 if(speedMph===0){
  rect(c,CX-54,292,108,24,'#0b1630');
  c.strokeStyle='#d9e3f8';c.lineWidth=1.5;c.strokeRect(CX-54,292,108,24);
  lettering(c,displayState.driveMode,CX,305,17);
 }
 lettering(c,gear??'--',381,91,64);
 if(/^[1-6]$/.test(gear))lettering(c,'S',412,105,29);
 ink(c,finite(speedMph)?Math.round(speedMph):'--',963,91,64,white,'right',true);
 lettering(c,'MPH',977,94,22,'left',white,true);
 if(displayState.tractionOff){
  c.save();c.translate(1058,109);const amber='#ffc14f';
  poly(c,amber,[[-17,0],[-12,-6],[-8,-13],[9,-13],[13,-6],[17,0],[17,5],[-17,5]]);
  poly(c,'#141823',[[-9,-6],[-6,-11],[6,-11],[9,-6]]);
  for(const x of [-10,10]){c.strokeStyle=amber;c.lineWidth=2;c.beginPath();c.moveTo(x,5);c.bezierCurveTo(x+11,8,x-9,12,x,15);c.stroke()}
  lettering(c,'OFF',0,24,15,'center',amber);c.restore();
 }
 const valid=finite(latG)&&finite(longG);
 if(valid){
  const scale=96/Math.max(1,Math.hypot(latG,longG));
  const point=[GX+latG*scale,GY-longG*scale];
  if(!trace.length||Math.hypot(point[0]-trace.at(-1)[0],point[1]-trace.at(-1)[1])>.25)trace.push(point);
  if(trace.length>54)trace.shift();
  for(let i=1;i<trace.length;i++){c.globalAlpha=.12+.65*i/trace.length;stroke(c,...trace[i-1],...trace[i],'#ef233c',2.2)}
  c.globalAlpha=1;disk(c,...point,8,'#ef233c');disk(c,point[0]-2,point[1]-2,2,'#ffb1ac');
 }else{trace.length=0;lettering(c,'--',GX,GY,24)}
 [[0,-100],[0,100],[-101,0],[101,0]].forEach(([x,y],i)=>{
  rect(c,GX+x-18,GY+y-11,36,22,'#081121');
  lettering(c,valid?peaks[i].toFixed(1):'--',GX+x,GY+y,20);
 });
 lettering(c,'Hold to RESET',GX+18,415,17);
 rect(c,GX-83,406,30,18,'#e2e8f2');lettering(c,'OK',GX-68,416,13,'center','#111727');
 const useTM=!finite(oilPressure)&&finite(tmOilTemp);
 lettering(c,useTM?'TM OIL TEMP':'ENG OIL PRESS',951,391,21,'center',white,true);
 function half(x,upper,value,unit,lo,hi,kind){
  const y=upper?261:302;
  if(finite(value)){
   const a=(upper?210:150)+(upper?120:-120)*clamp((value-lo)/(hi-lo));
   c.save();c.translate(x,281);c.rotate(a*rad);c.shadowBlur=5;c.shadowColor=red;
   poly(c,red,[[54,0],[80,-3.5],[80,3.5]]);c.restore();
  }
  lettering(c,fmt(value),x+10,y,26,'center',white,true);
  lettering(c,unit,x+39,y+1,17,'left');
  c.save();c.translate(x-34,y);c.strokeStyle='#e5ebf5';c.lineWidth=2;
  if(kind==='oil'){
   c.strokeRect(-8,-3,13,8);stroke(c,5,-1,12,-7,white);stroke(c,-5,-6,3,-6,white);
   disk(c,12,-1,1.7,white);
  }else if(kind==='diff'){
   arc(c,0,0,6,0,360,white,2);stroke(c,-12,0,12,0,white);for(let p of [-11,11])rect(c,p-1.5,-6,3,12,white);
  }else{
   disk(c,0,3,3.5,white);stroke(c,0,3,0,-10,white,3);stroke(c,1,-6,5,-6,white);
   for(let p=-10;p<10;p+=5)stroke(c,p,8,p+5,7,white,1.5)
  }
  c.restore();
 }
 half(951,true,oilTemp,'°F',100,320,'temp');
 half(951,false,useTM?tmOilTemp:oilPressure,useTM?'°F':'psi',useTM?80:0,useTM?300:120,useTM?'temp':'oil');
 half(1162,true,coolantTemp,'°F',90,270,'temp');
 half(1162,false,diffTemp,'°F',80,300,'diff');
 const {odometerMiles,rangeMiles,fuelPct,ambientTemp,brake}=displayState;
 lettering(c,fmt(odometerMiles)+' miles',34,453,22,'left');
 lettering(c,fmt(rangeMiles)+' miles',378,453,22,'left');
 for(let i=0;i<16;i++)rect(c,795+i*11,449,10,9,i<Math.round(fuelPct*.16)?white:'#364056');
 rect(c,795,461,19,3,red);
 if(!finite(fuelPct))lettering(c,'--',882,438,16);
 lettering(c,fmt(ambientTemp)+'°F',1094,453,22);
 lettering(c,(finite(speedMph)?Math.round(speedMph*1.609344):'--')+' km/h',1258,453,20,'right');
 if(brake>0){rect(c,995,440,60,25,'#ad101c');lettering(c,'BRAKE',1025,454,15)}
}

function drawMFD(c){
 rect(c,0,0,1024,576,'#0A0C10');
 ink(c,'Z LINK',48,52,36,white,'left');ink(c,'SPORT / 6MT',976,52,26,yellow,'right');
 rect(c,48,88,928,2,line);rect(c,48,86,178,5,yellow);rect(c,230,86,58,5,red);
 const rows=[['BOOST',state.boostPsi,'PSI',30],['BATTERY',state.voltage,'V',16],['THROTTLE',state.throttle,'%',100],['BRAKE',state.brake,'%',100],['INTAKE',state.intakePct,'%',100],['INTERCOOLER',state.heatPct,'%',100],['COOLANT',state.coolantPct,'%',100]];
 rows.forEach(([label,v,unit,hi],i)=>{
  const y=130+62*i;ink(c,label,48,y,21,gray,'left');bars(c,242,y-7,218,v,0,hi,i===3?red:yellow,16,15);
  ink(c,fmt(v,i<2?1:0),564,y,30,white,'right',true);ink(c,unit,578,y,20,gray,'left')
 });
 stroke(c,647,116,647,539,line);ink(c,'G-FORCE',821,137,22,gray);circle(c,821,299,126);
 for(const [i,key] of ['latG','longG'].entries()){
  ink(c,i?'LONG':'LAT',699,474+i*41,21,gray,'left');ink(c,fmt(state[key],2)+' G',955,474+i*41,27,white,'right',true)
 }
}

const finite=Number.isFinite,clamp=(v,max=1)=>Math.min(max,Math.max(0,v));
const fields = {
  speedMph:['mph'], rpm:[], gear:[], latG:['lateralG'], longG:['longitudinalG'], steerDeg:[],
  throttle:['throttlePct'], brake:['brakePct'], clutch:['clutchPct'], boostPsi:['boost','boostPSI'],
  oilTemp:['oilTempF'], oilPressure:['oilPress','oilPressurePsi'],diffTemp:['diffTempF','diffOilTemp'],tmOilTemp:['tmOilTempF','transTemp'],ambientTemp:['ambientTempF'],odometerMiles:['odometer'],rangeMiles:['range'],fuelPct:['fuelPercent'], coolantTemp:['coolantTempF'],
  voltage:['batteryVoltage','batteryV'], heatPct:['intercoolerPct','intercoolerHeatPct'],
  intakePct:['intakeHeatPct','intakeThermalPct','iatPct'], coolantPct:['coolantThermalPct','coolantHeatPct']
};
// Frame-rate independent numeric filters. The displays mark unavailable channels
// immediately. Mechanical controls retain their last finite sample on packet gaps.
const limits={
 rpm:[0,8000],speedMph:[0,250],latG:[-1.5,1.5],longG:[-1.5,1.5],steerDeg:[-32,32],
 oilTemp:[-60,400],diffTemp:[-60,400],tmOilTemp:[-60,400],coolantTemp:[-60,320],
 ambientTemp:[-100,160],oilPressure:[0,160],boostPsi:[-15,40],voltage:[0,24],
 odometerMiles:[0,999999],rangeMiles:[0,999]
};
function safeValue(key,v){
 if(key==='gear')return (typeof v==='string'||finite(v))&&/^[RN1-6]$/i.test(String(v))?String(v).toUpperCase():null;
 if(!finite(v))return null;
 const [min,max]=limits[key]||[0,100];
 return THREE.MathUtils.clamp(v,min,max);
}
const displayState=state;
const targetState={...state,driveMode:'SPORT',tractionOff:false};
const filtered={...state};
const rates={rpm:18,speedMph:18,throttle:18,brake:18,clutch:18,steerDeg:18,boostPsi:18,latG:12,longG:12};
function smoothTelemetry(dt){
 for(const key in fields){
  const value=safeValue(key,targetState[key]);
  if(value===null){displayState[key]=null;continue}
  if(key==='gear'||!finite(filtered[key])||key==='odometerMiles'||key==='rangeMiles')filtered[key]=value;
  else{
   const n=THREE.MathUtils.damp(filtered[key],value,rates[key]||8,dt);
   filtered[key]=Math.abs(n-value)<.0001?value:n;
  }
  displayState[key]=filtered[key];
 }
 displayState.driveMode=targetState.driveMode;
 displayState.tractionOff=targetState.tractionOff;
 if(finite(displayState.latG)&&finite(displayState.longG)){
  const {latG,longG}=displayState;
  peaks[0]=Math.max(peaks[0],longG);peaks[1]=Math.max(peaks[1],-longG);
  peaks[2]=Math.max(peaks[2],-latG);peaks[3]=Math.max(peaks[3],latG);
 }
}
function resetPeaks(){trace.length=0;peaks.fill(0);state.resetIndex=(state.resetIndex||0)+1}
const demoButton=document.getElementById('btn-demo');
let saved=null, demoEpoch=0;
function demoMode(on){
  if(on===state.demo)return;
  if(on){saved={...targetState};demoEpoch=performance.now()}
  else {for(const key in fields)targetState[key]=saved[key];Object.assign(targetState,{driveMode:saved.driveMode,tractionOff:saved.tractionOff})}
  resetPeaks();
  state.demo=on;
  demoButton.classList.toggle('active',on);
  demoButton.textContent='Demo Pull: '+(on?'ON':'OFF');
}
demoButton.onclick=()=>demoMode(!state.demo);
// Snapshot input, temperatures in F, pressures in PSI, pedal and heat values in percent.
// Explicit null has priority over aliases. No stale demo values survive a live packet.
window.updateZLinkTelemetry = packet => {
  if(typeof packet==='string'){try{packet=JSON.parse(packet)}catch{return false}}
  if(!packet||typeof packet!=='object'||Array.isArray(packet))return false;
  demoMode(false);
  const heart = document.getElementById('heart');
  heart.hidden = !Number.isFinite(packet.heartRate);
  heart.textContent = heart.hidden ? '' : '♥ ' + Math.round(packet.heartRate) + ' bpm';
  for(const key in fields){
    const src=Object.prototype.hasOwnProperty.call(packet,key)?key:fields[key].find(a=>Object.prototype.hasOwnProperty.call(packet,a));
    const v=src?packet[src]:null;
    targetState[key]=safeValue(key,v);
  }
  targetState.tractionOff=packet.tractionOff===true||packet.tractionOff===1;
  targetState.driveMode=String(packet.driveMode).toUpperCase()==='STANDARD'?'STANDARD':'SPORT';
  for(const key of ['drl','headlights','turnL','turnR'])if(Object.prototype.hasOwnProperty.call(packet,key))state[key]=!!packet[key];
  if(typeof packet.xray==='boolean'&&packet.xray!==state.xray)setXRayMode(packet.xray);
  return true;
};
function panelTexture(width,height,draw,keys){
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false});
  const texture=new THREE.CanvasTexture(canvas);
  texture.flipY=false;
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  const previous=[];
  let initialized=false;
  return {canvas,texture,update(now){
    if(initialized && keys.every((k,i)=>previous[i]===state[k]))return;
    draw(ctx);
    initialized=true;
    keys.forEach((k,i)=>previous[i]=state[k]);
    texture.needsUpdate=true;
  }};
}
const screens={
 cluster:panelTexture(1280,480,drawClusterCanvas,['rpm','gear','speedMph','latG','longG','oilTemp','oilPressure','coolantTemp','tmOilTemp','diffTemp','tractionOff','driveMode','odometerMiles','rangeMiles','ambientTemp','fuelPct','brake','resetIndex']),
 mfd:panelTexture(1024,576,drawMFD,['boostPsi','throttle','brake','heatPct','intakePct','coolantPct','voltage','longG','latG'])
};
// The original screen UVs have a steering-column notch at v=.816.
// Inset only the mapped artwork. The full-size 1280x480 preview stays uncropped.
screens.cluster.texture.repeat.set(1.11,1.30);
screens.cluster.texture.offset.set(-.055,-.056);
function bindScreens(root){
 const body=root.getObjectByName('Chassis_Body_Pivot');
 if(!body){console.warn('[ZLink] Missing Chassis_Body_Pivot');return}
 const found=new Set();
 body.traverse(mesh=>{
  if(!mesh.isMesh)return;
  const swap=mat=>{
   if(!mat)return mat;
   const name=mat.name||'';
   const role=/^(Mat_RZ34_Cluster|Mat_Instrument_Cluster)$/i.test(name)?'cluster':
    /^(Mat_RZ34_Display|Mat_Infotainment)$/i.test(name)?'mfd':
    /^(Digital_Cluster|Instrument_Cluster)$/i.test(mesh.name)?'cluster':
    /^(Infotainment_Screen|Center_Display)$/i.test(mesh.name)?'mfd':null;
   if(!role||!mat.isMeshStandardMaterial)return mat;
   const live=mat.clone();
   live.map=live.emissiveMap=screens[role].texture;
   live.color.set(0xffffff);live.emissive.set(0xffffff);
   live.emissiveIntensity=1.3;live.toneMapped=false;live.needsUpdate=true;
   console.info('[ZLink screen]',role,mesh.name,name);
   found.add(role);return live;
  };
  mesh.material=Array.isArray(mesh.material)?mesh.material.map(swap):swap(mesh.material);
 });
 for(const key in screens)if(!found.has(key))console.warn('[ZLink] No matching screen:',key);
}
let lastUpload=-Infinity;
function updateDisplays(now){
 if(now-lastUpload<1000/31)return;
 lastUpload=now;
 screens.cluster.update(now);screens.mfd.update(now);
 if (embedded) return;
 for(const [id,key,format] of sliders){
   const v=state[key], label=document.getElementById('val-'+id),value=finite(v)?format(v):'--';
   if(label.textContent!==value)label.textContent=value;
   const slider=document.getElementById('in-'+id);
   if(finite(v)&&document.activeElement!==slider&&Number(slider.value)!==v)slider.value=v;
 }
 for(const btn of gearButtons)btn.classList.toggle('active',btn.dataset.gear===state.gear);
}
const gearButtons=document.querySelectorAll('[data-gear]');
const dock=document.getElementById('preview');
for(const [key,{canvas}] of Object.entries(screens)){
 canvas.hidden=true;canvas.dataset.display=key;dock.append(canvas);
 document.getElementById('show-'+key).onclick=()=>{
  const open=canvas.hidden;
  for(const entry of Object.values(screens))entry.canvas.hidden=true;
  canvas.hidden=!open;dock.hidden=!open;
 };
}
let holdTimer,held=false;
const clusterSurface=screens.cluster.canvas;
clusterSurface.addEventListener('pointerdown',()=>{held=false;holdTimer=setTimeout(()=>{resetPeaks();held=true},650)});
for(const type of ['pointerup','pointercancel','pointerleave'])clusterSurface.addEventListener(type,()=>clearTimeout(holdTimer));
dock.onclick=()=>{if(held){held=false;return}dock.hidden=true;for(const s of Object.values(screens))s.canvas.hidden=true};
document.getElementById('hide-panel').onclick=()=>document.body.classList.toggle('compact');


    function loadModelFromUrl(url, label) {
      document.getElementById('status').textContent = `Loading ${label}...`;
      loader.load(url, (gltf) => {
        if(url.startsWith('blob:'))URL.revokeObjectURL(url);
        if(carRoot){
          scene.remove(carRoot);
          const disposed=new Set();
          carRoot.traverse(o=>{
            if(!o.isMesh)return;
            o.geometry.dispose();
            for(const m of [o.material].flat()){
              if(disposed.has(m))continue;
              disposed.add(m);
              for(const value of Object.values(m))if(value?.isTexture&&!value.isCanvasTexture)value.dispose();
              m.dispose();
            }
          });
        }
        Object.keys(nodes).forEach(k => delete nodes[k]);
        Object.keys(mats).forEach(k => delete mats[k]);
        exteriorMats.length = 0;

        carRoot = gltf.scene;
        scene.add(carRoot);
        bindScreens(carRoot);

        carRoot.traverse((obj) => {
          if (obj.name) nodes[obj.name] = obj;
          if (obj.isMesh && obj.material) {
            const mList = Array.isArray(obj.material) ? obj.material : [obj.material];
            mList.forEach((m) => {
              if (m.name) mats[m.name] = m;
              // Exclude telemetry emissive materials & wheels from X-Ray ghosting
              const isWheel = obj.name.toLowerCase().includes('wheel') || obj.name.toLowerCase().includes('tire') || obj.name.toLowerCase().includes('rotor');
              if (m.name && !m.name.startsWith('Mat_') && !isWheel && !exteriorMats.includes(m)) {
                m.userData.origTransparent = m.transparent;
                m.userData.origOpacity = m.opacity;
                m.userData.origDepthWrite = m.depthWrite;
                exteriorMats.push(m);
              }
            });
          }
        });

        // Ensure X-Ray drivetrain group stays visible & renders on top when X-Ray is toggled
        if (nodes.XRay_Drivetrain_Group) {
          nodes.XRay_Drivetrain_Group.visible = true;
        }

        document.getElementById('status').textContent = `Loaded (${Object.keys(nodes).length} nodes, ${Object.keys(mats).length} mats)`;
      }, undefined, () => {
        document.getElementById('status').textContent = 'Select zlink_nissan_z.glb via button above';
      });
    }

    loadModelFromUrl('./zlink_nissan_z.glb','zlink_nissan_z.glb');

    document.getElementById('glb-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      loadModelFromUrl(URL.createObjectURL(file), file.name);
    });

    function setXRayMode(enabled) {
      state.xray = enabled;
      const btn = document.getElementById('btn-xray');
      btn.textContent = `X-Ray Drivetrain: ${state.xray ? 'ON' : 'OFF'}`;
      btn.classList.toggle('active', state.xray);

      exteriorMats.forEach((m) => {
        if (state.xray) {
          m.transparent = true;
          m.opacity = 0.07;
          m.depthWrite = false; // Prevents ghost shell from hiding glowing internal drivetrain
        } else {
          m.transparent = m.userData.origTransparent;
          m.opacity = m.userData.origOpacity;
          m.depthWrite = m.userData.origDepthWrite;
        }
        m.needsUpdate = true;
      });
    }

    document.getElementById('btn-xray').addEventListener('click', () => setXRayMode(!state.xray));

    document.querySelectorAll('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.cam;
        if(mode==='cockpit') document.body.classList.add('compact');
        camera.fov=mode==='cockpit'?Math.max(47, 360/Math.PI*Math.atan(0.69/camera.aspect)):42;
        camera.updateProjectionMatrix();
        if (mode === 'exterior') {
          setXRayMode(false);
          camera.position.set(3.4, 1.55, 3.6);
          controls.target.set(0, 0.65, 0);
        } else if (mode === 'cockpit') {
          setXRayMode(false);
          // Positioned at driver head level clearing the seat headrest
          camera.position.set(0.319, 0.952, -0.386);
          controls.target.set(0.083, 0.778, 0.27);
        } else if (mode === 'drivetrain') {
          // Automatically enables X-Ray ghosting and frames the full powertrain
          setXRayMode(true);
          camera.position.set(2.35, 1.05, -2.15);
          controls.target.set(0, 0.48, -0.2);
        }
      });
    });

    const sliders=[];
    const bindSlider = (id, key, labelId, fmt) => {
      sliders.push([id.slice(3),key,fmt]);
      const el = document.getElementById(id);
      el.addEventListener('input', () => {
        targetState[key] = parseFloat(el.value);
        document.getElementById(labelId).textContent = fmt(targetState[key]);
      });
    };
    bindSlider('in-speed', 'speedMph', 'val-speed', v => `${v.toFixed(0)} mph`);
    bindSlider('in-steer', 'steerDeg', 'val-steer', v => `${v.toFixed(0)}°`);
    bindSlider('in-longG', 'longG', 'val-longG', v => `${v.toFixed(2)} G`);
    bindSlider('in-latG', 'latG', 'val-latG', v => `${v.toFixed(2)} G`);
    bindSlider('in-rpm', 'rpm', 'val-rpm', v => `${v.toFixed(0)} RPM`);
    bindSlider('in-throttle', 'throttle', 'val-throttle', v => `${v.toFixed(0)}%`);
    bindSlider('in-brake', 'brake', 'val-brake', v => `${v.toFixed(0)}%`);
    bindSlider('in-clutch', 'clutch', 'val-clutch', v => `${v.toFixed(0)}%`);
    bindSlider('in-boost', 'boostPsi', 'val-boost', v => `${v.toFixed(1)} PSI`);
    bindSlider('in-heat', 'heatPct', 'val-heat', v => `${v.toFixed(0)}%`);

    document.querySelectorAll('[data-gear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-gear]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        targetState.gear = btn.dataset.gear;
      });
    });

    const bindToggle = (id, key) => {
      document.getElementById(id).addEventListener('click', (e) => {
        state[key] = !state[key];
        e.target.classList.toggle('active', state[key]);
      });
    };
    bindToggle('tog-drl', 'drl');
    bindToggle('tog-head', 'headlights');
    bindToggle('tog-left', 'turnL');
    bindToggle('tog-right', 'turnR');




    let previousTime=performance.now();
    const TIRE_RADIUS = 0.343;
    const FINAL_DRIVE = 3.538;

    function animate(now=performance.now()) {
      requestAnimationFrame(animate);
      const frameDt=Math.max(0,now-previousTime)/1000; const dt=Math.min(frameDt,0.05); previousTime=now;
      const elapsed = (now-demoEpoch)/1000;

      if (state.demo) {
        Object.assign(targetState,{odometerMiles:8555,rangeMiles:549,ambientTemp:84,fuelPct:83,
          diffTemp:196+7*Math.sin(elapsed*.25),driveMode:'SPORT',tractionOff:true});
        const cycle = (elapsed % 8) / 8;
        targetState.voltage=14.1+0.2*Math.cos(elapsed);
        targetState.oilTemp=203+6*cycle;
        targetState.coolantTemp=186+5*cycle;
        targetState.intakePct=32+22*Math.sin(cycle*Math.PI);
        targetState.heatPct=41+31*Math.sin(cycle*Math.PI);
        targetState.coolantPct=58+6*cycle;
        targetState.clutch=0;
        targetState.speedMph = 25 + Math.sin(cycle * Math.PI) * 85;
        targetState.rpm = 2200 + ((elapsed * 1800) % 4800);
        targetState.oilPressure=22+targetState.rpm/155;
        targetState.boostPsi = Math.max(0, ((targetState.rpm - 2500) / 4500) * 16);
        targetState.steerDeg = Math.sin(elapsed * 1.4) * 2.4;
        targetState.latG = -(targetState.steerDeg / 32) * 0.85;
        targetState.longG = Math.cos(cycle * Math.PI * 2) * 0.45;
        targetState.throttle = targetState.longG > 0 ? 85 : 0;
        targetState.brake = targetState.longG < -0.15 ? 70 : 0;
        const gears = ['2', '3', '4', '5'];
        targetState.gear = gears[Math.floor((elapsed / 2) % gears.length)];
      }

      smoothTelemetry(frameDt);
      updateDisplays(now);
      const speedMps = filtered.speedMph * 0.44704;
      const wheelOmega = speedMps / TIRE_RADIUS;

      grid.position.z = (grid.position.z + speedMps * dt) % 0.5;

      // Spin wheels, tires & rotors
      ['Wheel_FL_Spin', 'Wheel_FR_Spin', 'Wheel_RL_Spin', 'Wheel_RR_Spin'].forEach((name) => {
        if (nodes[name]) nodes[name].rotation.x -= wheelOmega * dt;
      });

      // Spin driveshaft
      if (nodes.Driveshaft_Spin) {
        nodes.Driveshaft_Spin.rotation.z -= wheelOmega * FINAL_DRIVE * dt;
      }

      // Steering
      const steerRad = THREE.MathUtils.degToRad(filtered.steerDeg);
      if (nodes.Wheel_FL_Steer) nodes.Wheel_FL_Steer.rotation.y = steerRad;
      if (nodes.Wheel_FR_Steer) nodes.Wheel_FR_Steer.rotation.y = steerRad;
      if (nodes.Steering_Wheel_Pivot) nodes.Steering_Wheel_Pivot.rotation.y = steerRad * 13.5;

      // Shifter
      if (nodes.Shifter_Pivot) {
        const [tx, tz] = GEAR_ANGLES[filtered.gear] || [0, 0];
        nodes.Shifter_Pivot.rotation.x = THREE.MathUtils.damp(nodes.Shifter_Pivot.rotation.x, tx, 12, frameDt);
        nodes.Shifter_Pivot.rotation.z = THREE.MathUtils.damp(nodes.Shifter_Pivot.rotation.z, tz, 12, frameDt);
      }

      // G-Force Chassis Pitch & Roll
      if (nodes.Chassis_Body_Pivot) {
        // G channels already damped at lambda 12 above.
        const targetPitch = THREE.MathUtils.degToRad(filtered.longG * 2.2);
        const targetRoll = THREE.MathUtils.degToRad(-filtered.latG * 3.0);
        nodes.Chassis_Body_Pivot.rotation.x = targetPitch;
        nodes.Chassis_Body_Pivot.rotation.z = targetRoll;
      }

      // Pedals
      if (nodes.Pedal_Throttle_Pivot) nodes.Pedal_Throttle_Pivot.rotation.x = THREE.MathUtils.degToRad((filtered.throttle / 100) * 22);
      if (nodes.Pedal_Brake_Pivot) nodes.Pedal_Brake_Pivot.rotation.x = THREE.MathUtils.degToRad((filtered.brake / 100) * 22);
      if (nodes.Pedal_Clutch_Pivot) nodes.Pedal_Clutch_Pivot.rotation.x = THREE.MathUtils.degToRad((filtered.clutch / 100) * 22);

      // Triple Dash Gauges
      if (nodes.Gauge_Boost_Needle) nodes.Gauge_Boost_Needle.rotation.y = THREE.MathUtils.degToRad(clamp(filtered.boostPsi / 20) * 220 - 110);
      if (nodes.Gauge_TurboSpeed_Needle) nodes.Gauge_TurboSpeed_Needle.rotation.y = THREE.MathUtils.degToRad(clamp((filtered.rpm - 800) / 6400) * 220 - 110);
      if (nodes.Gauge_Volt_Needle) nodes.Gauge_Volt_Needle.rotation.y = THREE.MathUtils.degToRad(15);

      // Emissives
      const blink = Math.sin(elapsed * 9) > 0 ? 5.0 : 0.0;
      if (mats.Mat_DRL) mats.Mat_DRL.emissiveIntensity = state.drl ? 3.5 : 0.0;
      if (mats.Mat_Headlight) mats.Mat_Headlight.emissiveIntensity = state.headlights ? 6.0 : 0.0;
      if (mats.Mat_BrakeLight) mats.Mat_BrakeLight.emissiveIntensity = filtered.brake > 3 ? 6.0 : (state.headlights ? 1.4 : 0.0);
      if (mats.Mat_ReverseLight) mats.Mat_ReverseLight.emissiveIntensity = filtered.gear === 'R' ? 5.0 : 0.0;
      if (mats.Mat_Turn_L) mats.Mat_Turn_L.emissiveIntensity = state.turnL ? blink : 0.0;
      if (mats.Mat_Turn_R) mats.Mat_Turn_R.emissiveIntensity = state.turnR ? blink : 0.0;

      if (mats.Mat_BrakeRotor) mats.Mat_BrakeRotor.emissiveIntensity = (filtered.brake / 100) * 3.5;
      if (mats.Mat_ShiftLight) {
        const rpmRatio = Math.max(0, (filtered.rpm - 4500) / 2500);
        mats.Mat_ShiftLight.emissiveIntensity = filtered.rpm > 6600 ? blink : rpmRatio * 4.5;
      }
      if (mats.Mat_Driveshaft_Holo) mats.Mat_Driveshaft_Holo.emissiveIntensity = state.xray ? (2.2 + (filtered.throttle / 100) * 3.5) : 0.5;
      if (mats.Mat_Turbo_Thermal) mats.Mat_Turbo_Thermal.emissiveIntensity = state.xray ? (1.2 + (filtered.heatPct / 100) * 4.5) : (filtered.heatPct / 100) * 3.0;
      if (mats.Mat_Intercooler_Thermal) mats.Mat_Intercooler_Thermal.emissiveIntensity = state.xray ? (1.0 + (filtered.heatPct / 100) * 4.0) : (filtered.heatPct / 100) * 2.5;
      if (mats.Mat_Exhaust_Glow) mats.Mat_Exhaust_Glow.emissiveIntensity = clamp((filtered.rpm - 800) / 6400) * 3.5;

      const flLoad = Math.max(0.2, 1.0 - filtered.longG * 0.6 + filtered.latG * 0.6);
      const frLoad = Math.max(0.2, 1.0 - filtered.longG * 0.6 - filtered.latG * 0.6);
      const rlLoad = Math.max(0.2, 1.0 + filtered.longG * 0.6 + filtered.latG * 0.6);
      const rrLoad = Math.max(0.2, 1.0 + filtered.longG * 0.6 - filtered.latG * 0.6);
      if (mats.Mat_Contact_FL) mats.Mat_Contact_FL.emissiveIntensity = flLoad * 1.8;
      if (mats.Mat_Contact_FR) mats.Mat_Contact_FR.emissiveIntensity = frLoad * 1.8;
      if (mats.Mat_Contact_RL) mats.Mat_Contact_RL.emissiveIntensity = rlLoad * 1.8;
      if (mats.Mat_Contact_RR) mats.Mat_Contact_RR.emissiveIntensity = rrLoad * 1.8;

      controls.update();
      if (dock.hidden) renderer.render(scene, camera);
    }

    if(innerWidth<=940)document.body.classList.add('compact');
    new ResizeObserver(() => {
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    }).observe(container);

    if (embedded) window.updateZLinkTelemetry({});
    animate();

window.zlinkViewer = {
  camera(name) {
    for (const button of document.querySelectorAll('[data-cam]'))
      if (button.dataset.cam === name) button.click();
  },
  xray: setXRayMode,
  demo: demoMode,
  cluster: () => document.getElementById('show-cluster').click()
};
