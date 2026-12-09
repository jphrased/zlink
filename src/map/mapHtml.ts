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
<style>html,body,#m{margin:0;height:100%;background:#000}
.leaflet-control-attribution{background:rgba(0,0,0,.5)!important;color:#888!important;font-size:9px}.leaflet-control-attribution a{color:#aaa!important}
.pin{background:#000;border:2px solid #fff;border-radius:12px;color:#fff;font:800 10px sans-serif;padding:2px 6px;white-space:nowrap;transform:translate(-50%,-130%);display:inline-block;box-shadow:0 2px 6px rgba(0,0,0,.6)}
.car{width:26px;height:26px;margin:-13px 0 0 -13px}</style>
</head><body><div id="m"></div><script>
var map=L.map('m',{zoomControl:false}).setView([34.05,-118.24],13);
var tiles=L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',{maxZoom:19,attribution:'© OpenStreetMap © CARTO'}).addTo(map);
var track=L.layerGroup().addTo(map),pins=L.layerGroup().addTo(map),trail=null,car=null,pts=[],mode=0;
function heat(x){x=Math.max(0,Math.min(1,x||0));var s=[[53,224,138],[255,210,26],[255,120,30],[255,40,70]];var p=x*3,i=Math.min(2,Math.floor(p)),f=p-i;var c=s[i].map(function(v,k){return Math.round(v+(s[i+1][k]-v)*f)});return 'rgb('+c+')'}
var GEAR=['#4D8DFF','#3DD6FF','#35E08A','#FFD21A','#FF781E','#FF2846'];
function col(v){return mode===3?GEAR[Math.max(0,Math.min(5,Math.round(v*5)))]:heat(v)}
function draw(){track.clearLayers();if(!pts.length)return;
 for(var i=1;i<pts.length;i++){L.polyline([[pts[i-1][0],pts[i-1][1]],[pts[i][0],pts[i][1]]],{color:col(pts[i][2+mode]),weight:5,opacity:.95,lineCap:'round'}).addTo(track)}}
function send(o){try{(window.ReactNativeWebView||window.parent).postMessage(JSON.stringify(o),'*')}catch(e){}}
function onMsg(e){var m;try{m=JSON.parse(e.data)}catch(_){return}
 if(m.type==='track'){pts=m.points;draw();if(pts.length)map.fitBounds(L.latLngBounds(pts.map(function(p){return[p[0],p[1]]})),{padding:[30,30]})}
 if(m.type==='mode'){mode=m.i;draw()}
 if(m.type==='theme'){tiles.setUrl('https://{s}.basemaps.cartocdn.com/'+(m.day?'light_all':'dark_all')+'/{z}/{x}/{y}{r}.png');document.body.style.background=m.day?'#eee':'#000'}
 if(m.type==='pins'){pins.clearLayers();m.pins.forEach(function(p){var mk=L.marker([p.lat,p.lon],{icon:L.divIcon({className:'',html:'<span class="pin" style="border-color:'+p.color+'">'+p.label+'</span>',iconSize:[0,0]})}).addTo(pins);mk.on('click',function(){send({type:'pin',idx:p.idx})})})}
 if(m.type==='cursor'){
  var h='<svg class="car" viewBox="0 0 26 26" style="transform:rotate('+(m.heading||0)+'deg)"><circle cx="13" cy="13" r="11" fill="#000" stroke="#FFB21A" stroke-width="2.5"/><path d="M13 5 L18.5 18 L13 15 L7.5 18 Z" fill="#FFB21A"/></svg>';
  if(!car)car=L.marker([m.lat,m.lon],{icon:L.divIcon({className:'',html:h,iconSize:[0,0]}),zIndexOffset:1000}).addTo(map);else{car.setLatLng([m.lat,m.lon]);car.setIcon(L.divIcon({className:'',html:h,iconSize:[0,0]}))}
  if(trail)map.removeLayer(trail);trail=L.layerGroup().addTo(map);
  var tr=m.trail||[];for(var i=1;i<tr.length;i++)L.polyline([tr[i-1],tr[i]],{color:'#fff',weight:4,opacity:i/tr.length*.8}).addTo(trail);
  if(m.follow)map.panTo([m.lat,m.lon],{animate:false})}}
document.addEventListener('message',onMsg);window.addEventListener('message',onMsg);
</script></body></html>`;
