/**
 * Leaflet map in a WebView: no API key needed (Mapbox can replace it later).
 * Route drawn as short segments coloured by the selected channel; event pins;
 * a rotating car arrow with a fading trail for playback.
 * Messages in: track {points:[[lat,lon,v0,v1,v2,v3]...]}, mode {i}, pins {pins:[{lat,lon,label,idx,color}]},
 *              cursor {lat,lon,heading,trail:[[lat,lon]...],follow}, theme {day}
 * Messages out: {type:'pin', idx}
 */
export const MAP_HTML = `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{margin:0;height:100%;background:#07090C}
.leaflet-tile-pane{filter:saturate(.35) brightness(.8) contrast(1.15)}
#m:after{content:'';position:absolute;inset:0;pointer-events:none;z-index:500;background:radial-gradient(ellipse at center,transparent 55%,rgba(7,9,12,.75) 100%)}
.leaflet-control-attribution{background:rgba(0,0,0,.5)!important;color:#888!important;font-size:9px}.leaflet-control-attribution a{color:#aaa!important}
.pin{background:rgba(17,22,30,.85);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,.12);border-left:3px solid #fff;border-radius:999px;color:#EEF1F6;font:700 10px ui-monospace,monospace;letter-spacing:.3px;padding:3px 8px;white-space:nowrap;transform:translate(-50%,-150%);display:inline-block;box-shadow:0 4px 14px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.08)}
.pin:after{content:'';position:absolute;left:50%;bottom:-9px;width:1px;height:8px;background:rgba(255,255,255,.4)}
.cn{width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;background:rgba(17,22,30,.9);border:1.5px solid #00E5FF;color:#00E5FF;font:700 10px ui-monospace,monospace;display:flex;align-items:center;justify-content:center;box-shadow:0 0 8px rgba(0,229,255,.5)}
.dot{width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;border:2px solid #07090C}
.car{width:26px;height:26px;margin:-13px 0 0 -13px}</style>
</head><body><div id="m"></div><script>
var map=L.map('m',{zoomControl:false}).setView([34.05,-118.24],13);
var tiles=L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',{maxZoom:19,attribution:'© OpenStreetMap © CARTO'}).addTo(map);
var track=L.layerGroup().addTo(map),pins=L.layerGroup().addTo(map),corners=L.layerGroup().addTo(map),trail=null,car=null,pts=[],mode=0;
function heat(x){x=Math.max(0,Math.min(1,x||0));var s=[[0,230,118],[245,184,0],[255,120,30],[255,42,60]];var p=x*3,i=Math.min(2,Math.floor(p)),f=p-i;var c=s[i].map(function(v,k){return Math.round(v+(s[i+1][k]-v)*f)});return 'rgb('+c+')'}
var GEAR=['#4D8DFF','#00E5FF','#00E676','#F5B800','#FF781E','#FF2A3C'];
function col(v){return mode===3?GEAR[Math.max(0,Math.min(5,Math.round(v*5)))]:heat(v)}
function draw(){track.clearLayers();if(!pts.length)return;
 var ll=pts.map(function(p){return[p[0],p[1]]});
 L.polyline(ll,{color:'#000',weight:14,opacity:.55,lineCap:'round',lineJoin:'round'}).addTo(track);
 L.polyline(ll,{color:'#F5B800',weight:11,opacity:.12,lineCap:'round',lineJoin:'round'}).addTo(track);
 for(var i=1;i<pts.length;i++){L.polyline([[pts[i-1][0],pts[i-1][1]],[pts[i][0],pts[i][1]]],{color:col(pts[i][2+mode]),weight:5,opacity:.95,lineCap:'round'}).addTo(track)}
 L.circleMarker(ll[0],{radius:5,color:'#07090C',weight:2,fillColor:'#00E676',fillOpacity:1}).addTo(track);
 L.circleMarker(ll[ll.length-1],{radius:5,color:'#07090C',weight:2,fillColor:'#FF2A3C',fillOpacity:1}).addTo(track)}
function send(o){try{(window.ReactNativeWebView||window.parent).postMessage(JSON.stringify(o),'*')}catch(e){}}
function onMsg(e){var m;try{m=JSON.parse(e.data)}catch(_){return}
 if(m.type==='track'){pts=m.points;draw();if(pts.length)map.fitBounds(L.latLngBounds(pts.map(function(p){return[p[0],p[1]]})),{padding:[30,30]})}
 if(m.type==='mode'){mode=m.i;draw()}
 if(m.type==='theme'){tiles.setUrl('https://{s}.basemaps.cartocdn.com/'+(m.day?'light_all':'dark_all')+'/{z}/{x}/{y}{r}.png');document.body.style.background=m.day?'#eee':'#000'}
 if(m.type==='pins'){pins.clearLayers();m.pins.forEach(function(p){var mk=L.marker([p.lat,p.lon],{icon:L.divIcon({className:'',html:'<span class="pin" style="border-left-color:'+p.color+'">'+p.label+'</span>',iconSize:[0,0]})}).addTo(pins);mk.on('click',function(){send({type:'pin',idx:p.idx})})})}
 if(m.type==='corners'){corners.clearLayers();m.corners.forEach(function(c){var mk=L.marker([c.lat,c.lon],{icon:L.divIcon({className:'',html:'<div class="cn">'+c.n+'</div>',iconSize:[0,0]})}).addTo(corners);mk.on('click',function(){send({type:'pin',idx:c.idx})})})}
 if(m.type==='cursor'){
  var h='<svg class="car" viewBox="-30 -30 86 86" style="width:86px;height:86px;margin:-43px 0 0 -43px;overflow:visible;transform:rotate('+(m.heading||0)+'deg)"><defs><radialGradient id="cone" cx="13" cy="13" r="40" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#F5B800" stop-opacity=".45"/><stop offset="1" stop-color="#F5B800" stop-opacity="0"/></radialGradient></defs><path d="M13 13 L-4 -24 A40 40 0 0 1 30 -24 Z" fill="url(#cone)"/><circle cx="13" cy="13" r="15" fill="#F5B800" opacity=".18"/><circle cx="13" cy="13" r="10.5" fill="#07090C" stroke="#F5B800" stroke-width="2.5"/><path d="M13 6 L18 18 L13 15 L8 18 Z" fill="#F5B800"/></svg>';
  if(!car)car=L.marker([m.lat,m.lon],{icon:L.divIcon({className:'',html:h,iconSize:[0,0]}),zIndexOffset:1000}).addTo(map);else{car.setLatLng([m.lat,m.lon]);car.setIcon(L.divIcon({className:'',html:h,iconSize:[0,0]}))}
  if(trail)map.removeLayer(trail);trail=L.layerGroup().addTo(map);
  var tr=m.trail||[];for(var i=1;i<tr.length;i++)L.polyline([tr[i-1],tr[i]],{color:'#00E5FF',weight:4,opacity:i/tr.length*.85,lineCap:'round'}).addTo(trail);
  if(m.follow)map.panTo([m.lat,m.lon],{animate:false})}}
document.addEventListener('message',onMsg);window.addEventListener('message',onMsg);
</script></body></html>`;
