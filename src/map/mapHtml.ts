/**
 * Trip Replay map: MapLibre GL JS inside the WebView, bundled with the app (no CDN, no API key for the
 * street map). Replaces the Leaflet map, which loaded leaflet.js from unpkg.com and CARTO dark tiles at
 * runtime: CARTO started requiring an API key in late 2026 (keyless tiles get a watermark or nothing) and
 * any load failure left the box black with no message.
 *
 * Basemaps (terms checked 2026-12-14):
 *  - Street (default): OpenFreeMap "dark" / "positron" vector styles, free, no key, OpenStreetMap data
 *    (attribution comes from the style and stays visible). No bulk/offline caching is done.
 *  - Satellite: Esri World Imagery. With no token it uses the keyless World_Imagery MapServer tiles (the same
 *    source ZLink Studio uses); with an ArcGIS token pasted in Garage → Maps it uses the ArcGIS Location
 *    Platform static basemap tiles instead. Either way "Powered by Esri" + imagery credits stay visible.
 *    (Build 97 refused to show satellite at all without a token; that was the wrong default.)
 *  - Terrain: not wired (needs a real elevation source and testing on the S25).
 *
 * If the basemap fails, the route, pins and playback marker still draw on a plain dark background and the
 * page reports it. If WebGL itself fails, the page reports `fatal` and the app falls back to RouteSketch.
 *
 * In:  init {basemap:'street'|'satellite', day, token?}, route {coords:[[lon,lat]...], v:[[5 heat values]...], idx:[...], bounds},
 *      mode {i}, pins {pins:[{lon,lat,label,idx,color}]}, corners {corners:[{lon,lat,n,idx}]},
 *      cursor {lon,lat,heading,trail:[[lon,lat]...]}, view {follow, chase}, recenter {}
 * Out: boot {}, ready {}, basemap {ok, msg}, fatal {msg}, log {msg}, pin {idx}, userMoved {}
 */
import { MAPLIBRE_CSS, MAPLIBRE_JS } from './vendor/maplibre.generated';

export const STREET_STYLE = { night: 'https://tiles.openfreemap.org/styles/dark', day: 'https://tiles.openfreemap.org/styles/positron' };
export const ESRI_IMAGERY = 'https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/static';
export const ESRI_IMAGERY_KEYLESS = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

const PAGE = String.raw`
<div id="m"></div><div id="v"></div><script>
var RN=window.ReactNativeWebView;function send(o){var s=JSON.stringify(o);try{RN=window.ReactNativeWebView||RN;if(RN&&typeof RN.postMessage==='function')RN.postMessage(s);else window.parent.postMessage(s,'*')}catch(e){}}
// only fatal while the map can't exist yet (MapLibre script or WebGL failed): a stray error after that (a bad
// tile, a worker hiccup) must never swap the live map for the route sketch
window.onerror=function(m){if(!map)send({type:'fatal',msg:String(m)});else send({type:'log',msg:String(m)})};
var STREET=${JSON.stringify(STREET_STYLE)},ESRI=${JSON.stringify(ESRI_IMAGERY)},ESRI_FREE=${JSON.stringify(ESRI_IMAGERY_KEYLESS)};
var map=null,cfg={basemap:'street',day:false,token:null},route=null,mode=0,pins=[],corners=[],markers=[],car=null,carEl=null,cur=null,trail=[];
var view={follow:false,chase:false},suspended=false,bearingS=null,basemapFailed=false,ready=false,styleTimer=null,loadTimer=null,lastErr='';
var HEAT=['interpolate',['linear'],null,0,'#00E676',0.33,'#F5B800',0.66,'#FF781E',1,'#FF2A3C'];
var GEAR=['step',null,'#4D8DFF',0.1,'#00E5FF',0.3,'#00E676',0.5,'#F5B800',0.7,'#FF781E',0.9,'#FF2A3C'];
function colorExpr(){var k=['get','v'+mode];var e=JSON.parse(JSON.stringify(mode===4?GEAR:HEAT));if(mode===4)e[1]=k;else e[2]=k;return e}
function blank(){return{version:8,sources:{},layers:[{id:'bg',type:'background',paint:{'background-color':cfg.day?'#E9ECF0':'#0B0F14'}}]}}
function styleFor(){
 if(cfg.basemap==='satellite'){var src=cfg.token?{type:'raster',tiles:[ESRI+'/tile/{z}/{y}/{x}?token='+encodeURIComponent(cfg.token)],tileSize:512,maxzoom:19,attribution:'Powered by Esri'}:{type:'raster',tiles:[ESRI_FREE],tileSize:256,maxzoom:19,attribution:'Powered by Esri | Imagery © Esri, Maxar, Earthstar Geographics'};
  return{version:8,sources:{sat:src},layers:[{id:'bg',type:'background',paint:{'background-color':'#0B0F14'}},{id:'sat',type:'raster',source:'sat',paint:{'raster-saturation':-0.15,'raster-brightness-max':0.85}}]}}
 return cfg.day?STREET.day:STREET.night}
function ours(id){return id&&/^(route|trail|start|end)/.test(id)}
function failBasemap(msg){if(basemapFailed)return;basemapFailed=true;send({type:'basemap',ok:false,msg:msg});
 // style itself didn't load: draw our layers on a plain background so the route and marker still show
 if(!map.isStyleLoaded()||!map.getStyle().layers.some(function(l){return l.id!=='bg'&&!ours(l.id)})){map.setStyle(blank())}}
function satAttribution(){if(cfg.basemap!=='satellite'||!cfg.token)return;fetch(ESRI+'?token='+encodeURIComponent(cfg.token)).then(function(r){return r.json()}).then(function(j){if(j&&j.copyrightText){var el=document.getElementById('v');el.textContent='Powered by Esri | '+j.copyrightText}else if(j&&j.error){failBasemap('Esri: '+(j.error.message||'token refused'))}}).catch(function(){})}
function addLayers(){
 if(!map.getSource('route')){
  map.addSource('route',{type:'geojson',data:routeFC()});
  map.addLayer({id:'route-shadow',type:'line',source:'route',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#000','line-width':10,'line-opacity':0.55}});
  map.addLayer({id:'route-line',type:'line',source:'route',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':colorExpr(),'line-width':['interpolate',['linear'],['zoom'],10,3,16,6,19,10],'line-opacity':0.95}});
  map.addSource('trail',{type:'geojson',data:{type:'Feature',geometry:{type:'LineString',coordinates:trail.length>1?trail:[[0,0],[0,0]]}}});
  map.addLayer({id:'trail-line',type:'line',source:'trail',layout:{'line-cap':'round'},paint:{'line-color':'#00E5FF','line-width':5,'line-opacity':0.85}});
  map.addSource('ends',{type:'geojson',data:endsFC()});
  map.addLayer({id:'start-end',type:'circle',source:'ends',paint:{'circle-radius':6,'circle-color':['get','c'],'circle-stroke-color':'#07090C','circle-stroke-width':2}});
 }}
function routeFC(){var f=[];if(route){for(var i=1;i<route.coords.length;i++){var p={};for(var k=0;k<5;k++)p['v'+k]=route.v[i][k];f.push({type:'Feature',properties:p,geometry:{type:'LineString',coordinates:[route.coords[i-1],route.coords[i]]}})}}return{type:'FeatureCollection',features:f}}
function endsFC(){if(!route||!route.coords.length)return{type:'FeatureCollection',features:[]};var c=route.coords;return{type:'FeatureCollection',features:[{type:'Feature',properties:{c:'#00E676'},geometry:{type:'Point',coordinates:c[0]}},{type:'Feature',properties:{c:'#FF2A3C'},geometry:{type:'Point',coordinates:c[c.length-1]}}]}}
function fit(){if(route&&route.bounds)map.fitBounds(route.bounds,{padding:36,pitch:0,bearing:0,duration:0})}
function drawPins(){markers.forEach(function(m){m.remove()});markers=[];
 pins.forEach(function(p){var el=document.createElement('span');el.className='pin';el.style.borderLeftColor=p.color;el.textContent=p.label;el.onclick=function(e){e.stopPropagation();send({type:'pin',idx:p.idx})};markers.push(new maplibregl.Marker({element:el,anchor:'bottom',offset:[0,-6]}).setLngLat([p.lon,p.lat]).addTo(map))});
 corners.forEach(function(c){var el=document.createElement('div');el.className='cn';el.textContent=c.n;el.onclick=function(e){e.stopPropagation();send({type:'pin',idx:c.idx})};markers.push(new maplibregl.Marker({element:el}).setLngLat([c.lon,c.lat]).addTo(map))})}
function shortest(a,b){var d=((b-a+540)%360)-180;return a+d}
function camera(){if(!cur||suspended||!(view.follow||view.chase))return;
 if(view.chase){var h=cur.heading||0;bearingS=bearingS==null?h:bearingS+(shortest(bearingS,h)-bearingS)*0.35;
  map.easeTo({center:[cur.lon,cur.lat],bearing:bearingS,pitch:55,zoom:Math.max(map.getZoom(),16),duration:260,easing:function(t){return t}})}
 else map.easeTo({center:[cur.lon,cur.lat],pitch:0,bearing:0,duration:260,easing:function(t){return t}})}
function onMsg(e){var m;try{m=typeof e.data==='string'?JSON.parse(e.data):e.data}catch(_){return}if(!m||!m.type)return;
 if(m.type==='init'){var changed=!map||m.basemap!==cfg.basemap||m.day!==cfg.day||m.token!==cfg.token;cfg={basemap:m.basemap||'street',day:!!m.day,token:m.token||null};if(!map)start();else if(changed){basemapFailed=false;document.getElementById('v').textContent='';map.setStyle(styleFor());armStyleTimer();satAttribution()}}
 if(!map)return;
 if(m.type==='route'){route=m;if(map.getSource('route')){map.getSource('route').setData(routeFC());map.getSource('ends').setData(endsFC())}fit()}
 if(m.type==='mode'){mode=m.i;if(map.getLayer('route-line'))map.setPaintProperty('route-line','line-color',colorExpr())}
 if(m.type==='pins'){pins=m.pins;drawPins()}
 if(m.type==='corners'){corners=m.corners;drawPins()}
 if(m.type==='cursor'){cur=m;trail=m.trail||[];
  if(!car){carEl=document.createElement('div');carEl.className='car';carEl.innerHTML='<svg viewBox="-30 -30 86 86"><defs><radialGradient id="cone" cx="13" cy="13" r="40" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#F5B800" stop-opacity=".45"/><stop offset="1" stop-color="#F5B800" stop-opacity="0"/></radialGradient></defs><path d="M13 13 L-4 -24 A40 40 0 0 1 30 -24 Z" fill="url(#cone)"/><circle cx="13" cy="13" r="15" fill="#F5B800" opacity=".18"/><circle cx="13" cy="13" r="10.5" fill="#07090C" stroke="#F5B800" stroke-width="2.5"/><path d="M13 6 L18 18 L13 15 L8 18 Z" fill="#F5B800"/></svg>';car=new maplibregl.Marker({element:carEl,rotationAlignment:'map',pitchAlignment:'map'}).setLngLat([m.lon,m.lat]).addTo(map)}
  car.setLngLat([m.lon,m.lat]).setRotation(m.heading||0);
  if(map.getSource('trail'))map.getSource('trail').setData({type:'Feature',geometry:{type:'LineString',coordinates:trail.length>1?trail:[[m.lon,m.lat],[m.lon,m.lat]]}});
  camera()}
 if(m.type==='view'){var was=view.follow||view.chase;view={follow:!!m.follow,chase:!!m.chase};if(!view.follow&&!view.chase&&was){suspended=false;map.easeTo({pitch:0,bearing:0,duration:300})}else{suspended=false;bearingS=null;camera()}}
 if(m.type==='recenter'){suspended=false;bearingS=null;if(view.follow||view.chase)camera();else fit()}}
// dark street style: lift road lines a step so streets read on a phone in a car (major roads brighter than minor)
function roadContrast(){if(cfg.basemap!=='street'||cfg.day)return;try{(map.getStyle().layers||[]).forEach(function(l){if(l.type!=='line'||ours(l.id)||!/road|street|highway|transport|bridge|tunnel/i.test(l.id))return;map.setPaintProperty(l.id,'line-color',/major|motorway|trunk|primary|highway/i.test(l.id)?'#56606E':'#3A424C')})}catch(e){}}
function armStyleTimer(){clearTimeout(styleTimer);styleTimer=setTimeout(function(){if(!map.isStyleLoaded())failBasemap('Map style did not load in 15 s (offline or blocked)')},15000)}
function start(){
 if(typeof maplibregl==='undefined'){send({type:'fatal',msg:'MapLibre script did not load'});return}
 try{map=new maplibregl.Map({container:'m',style:styleFor(),attributionControl:{compact:true},center:[-118.24,34.05],zoom:12,maxPitch:70,fadeDuration:0})}
 catch(err){send({type:'fatal',msg:'WebGL map could not start: '+(err&&err.message||err)});return}
 armStyleTimer();satAttribution();
 // hard stop: if nothing has rendered after 25 s (tiles/style/WebGL stalled), say exactly why instead of hanging
 loadTimer=setTimeout(function(){if(!ready)send({type:'fatal',msg:'Map did not finish loading in 25 s'+(lastErr?': '+lastErr:'')})},25000);
 map.on('style.load',function(){clearTimeout(styleTimer);clearTimeout(loadTimer);roadContrast();addLayers();if(map.getLayer('route-line'))map.setPaintProperty('route-line','line-color',colorExpr());if(!ready){ready=true;send({type:'ready'})}else if(!basemapFailed)send({type:'basemap',ok:true})});
 map.on('error',function(ev){var id=ev&&ev.sourceId;if(ours(id)||id==='ends')return;var msg=(ev&&ev.error&&ev.error.message)||'map error';lastErr=msg;send({type:'log',msg:'map error: '+msg+(id?' ['+id+']':'')});
  if(!map.isStyleLoaded()||id)failBasemap(/Failed to fetch|NetworkError|network/i.test(msg)?'Map tiles could not load (offline?)':msg)});
 ['dragstart','rotatestart','pitchstart','zoomstart'].forEach(function(n){map.on(n,function(ev){if(ev&&ev.originalEvent&&(view.follow||view.chase)&&!suspended){suspended=true;send({type:'userMoved'})}})});
 map.on('webglcontextlost',function(){send({type:'fatal',msg:'WebGL context lost'})})}
document.addEventListener('message',onMsg);window.addEventListener('message',onMsg);
send({type:'boot'});
// self-start from the setup embedded in the page, so the map never depends on the first app->page message arriving
try{(window.__ZL_SETUP||[]).forEach(function(m){onMsg({data:m})})}catch(e){send({type:'log',msg:'setup: '+(e&&e.message||e)})}
</script>`;

const CSS = `html,body,#m{margin:0;height:100%;width:100%;background:#0B0F14;overflow:hidden}
.maplibregl-ctrl-attrib{background:rgba(0,0,0,.55)!important;color:#999!important;font-size:9px}.maplibregl-ctrl-attrib a{color:#bbb!important}
#v{position:absolute;left:4px;bottom:34px;z-index:5;max-width:70%;color:#ccc;background:rgba(0,0,0,.55);font:9px sans-serif;padding:1px 4px;border-radius:3px;pointer-events:none}#v:empty{display:none}
.pin{background:rgba(17,22,30,.88);border:1px solid rgba(255,255,255,.12);border-left:3px solid #fff;border-radius:999px;color:#EEF1F6;font:700 10px ui-monospace,monospace;padding:3px 8px;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.6)}
.cn{width:20px;height:20px;border-radius:50%;background:rgba(17,22,30,.9);border:1.5px solid #00E5FF;color:#00E5FF;font:700 10px ui-monospace,monospace;display:flex;align-items:center;justify-content:center;box-shadow:0 0 8px rgba(0,229,255,.5)}
.car{width:64px;height:64px}.car svg{width:64px;height:64px;overflow:visible}`;

let head: string | null = null;
/**
 * The whole page (MapLibre inlined, ~1 MB; the head is built once per app run). `setup` is the list of messages
 * (init, route, mode, ...) the page runs by itself on load, so the map starts even if the app's first
 * postMessage never reaches it (S25, build 114: stuck on "Loading map…").
 */
export function mapHtml(setup: object[] = []): string {
  if (!head) head = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>${MAPLIBRE_CSS}\n${CSS}</style><script>${MAPLIBRE_JS}</script></head><body>`;
  const json = JSON.stringify(setup).replace(/</g, '\\u003c');
  return `${head}<script>window.__ZL_SETUP=${json};</script>${PAGE}</body></html>`;
}
