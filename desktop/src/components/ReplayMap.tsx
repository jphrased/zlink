/**
 * Replay map (Leaflet): dark street basemap (OpenFreeMap vector style drawn by MapLibre inside Leaflet, no key)
 * or satellite (Esri World Imagery), the GPS route coloured
 * by speed or boost, a Z-yellow car marker on the playback clock, Follow Car + Recenter, click the route to seek.
 *
 * Honest drawing: the route breaks at recording gaps and missing fixes (never bridged); the marker sits on
 * the last real fix (no interpolation). If the street map can't start (no WebGL) or its style fails, Studio
 * falls back to Esri raster tiles; if tiles fail too (offline, blocked), the route and marker stay visible
 * on the dark background and the stage header shows "Basemap unavailable". No GPS → says so; charts still work.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import type { Trip } from '../analysis';
import { CURSOR } from '../channels';
import { fmtU, type Units } from '../units';
import { startStreetLayer, webglAvailable, type GLLayer } from '../mapBase';

type Base = 'dark' | 'satellite';
type ColorBy = 'speed' | 'boost';
// CARTO's dark_all tiles started returning an "API KEY REQUIRED" watermark (late 2026), so the street map is now
// OpenFreeMap's dark vector style (free, no key, OpenStreetMap data; same source as the phone's replay map).
export const STREET_STYLE = 'https://tiles.openfreemap.org/styles/dark';
export const SAT_TILES = { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: 'Powered by Esri | Imagery © Esri, Maxar, Earthstar Geographics', maxZoom: 19 };
// sequential ramp, cool → hot (dataviz-checked order: low = dim teal, high = crimson); yellow stays the cursor
const RAMP = ['#1f6f8b', '#2a9d8f', '#57c785', '#b7d36b', '#f0a04b', '#e76624', '#e5484d'];
const BUCKETS = RAMP.length;

export function hasGps(tr: Trip) {
  const lat = tr.b.columns.lat, lon = tr.b.columns.lon;
  return !!lat && !!lon && lat.some((v) => v != null);
}

export function ReplayMap({ tr, idx, onSeek, units = 'us', onTiles }: { tr: Trip; idx: number; onSeek: (i: number) => void; units?: Units; onTiles?: (failed: boolean) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.Layer | null>(null);
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const marker = useRef<L.CircleMarker | null>(null);
  const [base, setBase] = useState<Base>(() => (localStorage.getItem('zlink.studio.mapBase') as Base) || 'dark');
  const [colorBy, setColorBy] = useState<ColorBy>('speed');
  const [follow, setFollow] = useState(true);
  const [tileFail, setTileFail] = useState(false);
  const [streetFallback, setStreetFallback] = useState<string | null>(null);
  const [retryN, setRetryN] = useState(0); // bump to rebuild the basemap after a failure
  const gps = hasGps(tr);
  useEffect(() => onTiles?.(tileFail), [tileFail, onTiles]);
  const lat = tr.b.columns.lat, lon = tr.b.columns.lon;

  // one map per mount
  useEffect(() => {
    if (!el.current || !gps) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: true, preferCanvas: true, zoomSnap: 0.25 });
    // Leaflet needs a view before any vector layer is added
    const first = lat && lon ? lat.findIndex((v, i) => v != null && lon[i] != null) : -1;
    m.setView(first >= 0 ? [lat![first] as number, lon![first] as number] : [0, 0], 14);
    map.current = m;
    m.on('dragstart', () => setFollow(false));
    routeLayer.current = L.layerGroup().addTo(m);
    marker.current = L.circleMarker([0, 0], { radius: 8, color: '#07090C', weight: 3, fillColor: CURSOR, fillOpacity: 1, interactive: false }).addTo(m);
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, [gps]);

  // basemap. The street (MapLibre) start-up is wrapped: any failure falls back to Esri raster, then route-only.
  useEffect(() => {
    const m = map.current; if (!m) return;
    localStorage.setItem('zlink.studio.mapBase', base);
    let ok = 0, bad = 0, disposed = false;
    const cleanups: (() => void)[] = [];
    setTileFail(false);
    setStreetFallback(null);
    const good = () => { if (disposed) return; ok++; setTileFail(false); };
    const fail = () => { if (disposed) return; bad++; if (bad >= 3 && ok === 0) setTileFail(true); };
    const addRaster = () => {
      const layer = L.tileLayer(SAT_TILES.url, { attribution: SAT_TILES.attribution, maxZoom: SAT_TILES.maxZoom, crossOrigin: false });
      layer.on('tileload', good);
      layer.on('tileerror', fail);
      layer.addTo(m);
      layer.bringToBack();
      tiles.current = layer;
    };
    const fallBack = (reason: string) => {
      if (disposed) return;
      try { tiles.current?.remove(); } catch { /* broken GL layer */ }
      tiles.current = null;
      setStreetFallback(reason);
      ok = 0; bad = 0;
      addRaster();
    };
    if (base === 'satellite') {
      addRaster();
    } else {
      const attr = '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';
      let loaded = false;
      const r = startStreetLayer(m, () => maplibreGL({ style: STREET_STYLE, attributionControl: false }) as unknown as GLLayer, {
        webgl: webglAvailable(),
        onLoad: () => { loaded = true; good(); },
        // style or tiles failed before the first render: show raster instead; the route still draws regardless
        onFail: (reason) => fallBack(reason),
      });
      if (r.ok) {
        tiles.current = r.layer as unknown as L.Layer;
        m.attributionControl?.addAttribution(attr);
        cleanups.push(() => m.attributionControl?.removeAttribution(attr));
        const timer = setTimeout(() => { if (!loaded) fallBack('street map timed out'); }, 15000);
        cleanups.push(() => clearTimeout(timer));
      } else {
        fallBack(r.reason);
      }
    }
    return () => {
      disposed = true;
      cleanups.forEach((f) => f());
      try { tiles.current?.remove(); } catch { /* already gone */ }
      tiles.current = null;
    };
  }, [base, gps, retryN]);

  // route: runs of the same colour bucket, broken at gaps / missing fixes
  const values = useMemo(() => {
    if (colorBy === 'speed') return tr.b.columns.speed ?? [];
    return tr.b.columns.boost ?? [];
  }, [tr, colorBy]);
  const range = useMemo(() => {
    let lo = Infinity, hi = -Infinity;
    for (const v of values) if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (colorBy === 'boost') lo = Math.max(lo, 0);
    return Number.isFinite(lo) ? { lo, hi: hi > lo ? hi : lo + 1 } : { lo: 0, hi: 1 };
  }, [values, colorBy]);

  useEffect(() => {
    const m = map.current, g = routeLayer.current; if (!m || !g || !lat || !lon) return;
    g.clearLayers();
    const bucket = (v: number | null) => v == null ? 0 : Math.max(0, Math.min(BUCKETS - 1, Math.floor(((v - range.lo) / (range.hi - range.lo)) * BUCKETS)));
    const all: L.LatLngExpression[][] = [];
    let run: L.LatLngExpression[] = [], runB = -1, line: L.LatLngExpression[] = [];
    const flush = () => { if (run.length > 1) L.polyline(run, { color: RAMP[runB], weight: 4, opacity: 0.95, interactive: false }).addTo(g); };
    for (let i = 0; i < tr.b.n; i++) {
      const y = lat[i], x = lon[i];
      const brk = y == null || x == null || (i > 0 && tr.s[i].t - tr.s[i - 1].t > 1000);
      if (brk) { flush(); run = []; runB = -1; if (line.length > 1) all.push(line); line = []; if (y == null || x == null) continue; }
      const p: L.LatLngExpression = [y as number, x as number];
      line.push(p);
      const bk = bucket(values[i] ?? null);
      if (bk !== runB) { if (run.length) { const last = run[run.length - 1]; flush(); run = [last]; } runB = bk; }
      run.push(p);
    }
    flush(); if (line.length > 1) all.push(line);
    // outline under the colours: keeps the route readable on any basemap or with no tiles at all
    const outline = L.polyline(all, { color: '#000', weight: 8, opacity: 0.55, interactive: false }).addTo(g);
    outline.bringToBack();
    // a wide invisible line to click on
    const hit = L.polyline(all, { color: '#fff', weight: 18, opacity: 0, interactive: true }).addTo(g);
    hit.on('click', (ev: L.LeafletMouseEvent) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < tr.b.n; i++) { const y = lat[i], x = lon[i]; if (y == null || x == null) continue; const d = (y - ev.latlng.lat) ** 2 + ((x - ev.latlng.lng) * Math.cos((y * Math.PI) / 180)) ** 2; if (d < bd) { bd = d; best = i; } }
      if (best >= 0) onSeek(best);
    });
    const b = L.latLngBounds(all.flat() as L.LatLngTuple[]);
    if (b.isValid()) m.fitBounds(b, { padding: [24, 24] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tr, values, range, gps]);

  // marker: last real fix at or before the cursor (no interpolation)
  const fix = useMemo(() => {
    if (!lat || !lon) return null;
    for (let i = idx, n = 0; i >= 0 && n < 50; i--, n++) if (lat[i] != null && lon[i] != null) return { i, ll: [lat[i] as number, lon[i] as number] as L.LatLngTuple };
    return null;
  }, [lat, lon, idx]);
  useEffect(() => {
    const m = map.current, mk = marker.current; if (!m || !mk) return;
    if (!fix) { mk.setStyle({ opacity: 0, fillOpacity: 0 }); return; }
    const stale = tr.s[idx].t - tr.s[fix.i].t > 2000;
    mk.setLatLng(fix.ll).setStyle({ opacity: 1, fillOpacity: stale ? 0.35 : 1 });
    if (follow && !m.getBounds().pad(-0.2).contains(fix.ll)) m.panTo(fix.ll, { animate: false });
  }, [fix, follow, idx, tr]);

  if (!gps) {
    return (
      <div className="rmap nogps">
        <b>No GPS recorded</b>
        <p className="muted small">This trip has no GPS route (precise GPS is opt-in on the phone: Garage → Cloud &amp; Backup → Precise GPS route). Charts, readouts and the Engineer Report still work.</p>
      </div>
    );
  }
  return (
    <div className={`rmap base-${base}`}>
      <div ref={el} className="leaflet-host" />
      <div className="mapctl">
        <div className="gpill" title="Basemap">
          <span className="gl">View</span>
          <button className={base === 'dark' ? 'on' : ''} onClick={() => setBase('dark')} title={streetFallback ? `Street map unavailable (${streetFallback}); showing satellite tiles` : undefined}>Street{base === 'dark' && streetFallback ? ' ⚠' : ''}</button>
          <button className={base === 'satellite' ? 'on' : ''} onClick={() => setBase('satellite')}>Satellite</button>
        </div>
        <div className="gpill" title="Route colour and camera">
          <span className="gl">Trace</span>
          <button className={colorBy === 'speed' ? 'on' : ''} onClick={() => setColorBy('speed')}>Speed</button>
          <button className={colorBy === 'boost' ? 'on' : ''} onClick={() => setColorBy('boost')}>Boost</button>
          <i className="sep" />
          <button className={follow ? 'on' : ''} onClick={() => { setFollow(!follow); if (!follow && fix) map.current?.panTo(fix.ll); }} title="Keep the car in view while playing (pauses when you pan)">Follow</button>
          <button onClick={() => { setFollow(true); if (fix) map.current?.setView(fix.ll, Math.max(map.current.getZoom(), 15)); }} title="Recenter on the car">⌖</button>
        </div>
      </div>
      {tileFail ? (
        <div className="mapnote" role="status">Basemap unavailable (offline or blocked). Route and car still shown. <button className="mini" onClick={() => setRetryN((n) => n + 1)}>↻ Retry</button></div>
      ) : base === 'dark' && streetFallback ? (
        <div className="mapnote" role="status">Street map unavailable ({streetFallback}). Showing satellite. <button className="mini" onClick={() => setRetryN((n) => n + 1)}>↻ Try street again</button></div>
      ) : null}
      <div className="mapkey">
        <span>{fmtU(units, colorBy === 'speed' ? 'speed' : 'boost', range.lo)}</span>
        <i className="ramp2" style={{ background: `linear-gradient(90deg, ${RAMP.join(',')})` }} />
        <span>{fmtU(units, colorBy === 'speed' ? 'speed' : 'boost', range.hi)}</span>
      </div>
    </div>
  );
}
