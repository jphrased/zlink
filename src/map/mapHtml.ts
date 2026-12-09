/**
 * Leaflet map in a WebView: no Google Maps API key needed. The track is drawn as
 * short segments coloured by intensity (green = cruising, red = pushing hard).
 * Needs internet for the map tiles (CARTO dark basemap, OpenStreetMap data).
 */
export const MAP_HTML = `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{margin:0;height:100%;background:#07080A}.leaflet-control-attribution{background:rgba(0,0,0,.5)!important;color:#888!important;font-size:9px}.leaflet-control-attribution a{color:#aaa!important}</style>
</head><body><div id="m"></div><script>
var map=L.map('m',{zoomControl:false,attributionControl:true}).setView([34.05,-118.24],13);
L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',{maxZoom:19,attribution:'© OpenStreetMap © CARTO'}).addTo(map);
var track=L.layerGroup().addTo(map),cursor=null;
function heat(x){x=Math.max(0,Math.min(1,x));var s=[[53,224,138],[255,210,26],[255,120,30],[255,40,70]];var p=x*3,i=Math.min(2,Math.floor(p)),f=p-i;var c=s[i].map(function(v,k){return Math.round(v+(s[i+1][k]-v)*f)});return 'rgb('+c+')'}
function setTrack(pts){track.clearLayers();if(!pts.length)return;
 for(var i=1;i<pts.length;i++){L.polyline([[pts[i-1][0],pts[i-1][1]],[pts[i][0],pts[i][1]]],{color:heat(pts[i][2]),weight:5,opacity:.95,lineCap:'round'}).addTo(track)}
 L.circleMarker([pts[0][0],pts[0][1]],{radius:6,color:'#fff',fillColor:'#35E08A',fillOpacity:1,weight:2}).addTo(track);
 var e=pts[pts.length-1];L.circleMarker([e[0],e[1]],{radius:6,color:'#fff',fillColor:'#FF3B4E',fillOpacity:1,weight:2}).addTo(track);
 map.fitBounds(L.latLngBounds(pts.map(function(p){return [p[0],p[1]]})),{padding:[24,24]})}
function setCursor(lat,lon,follow){if(!cursor){cursor=L.circleMarker([lat,lon],{radius:9,color:'#FFB21A',weight:3,fillColor:'#000',fillOpacity:1}).addTo(map)}else cursor.setLatLng([lat,lon]);if(follow)map.panTo([lat,lon],{animate:false})}
function onMsg(e){try{var m=JSON.parse(e.data);if(m.type==='track')setTrack(m.points);if(m.type==='cursor')setCursor(m.lat,m.lon,m.follow);if(m.type==='addPoint'){L.polyline([m.a,m.b],{color:heat(m.i),weight:5}).addTo(track)}}catch(_){}}
document.addEventListener('message',onMsg);window.addEventListener('message',onMsg);
</script></body></html>`;
