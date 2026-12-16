/**
 * Trip Replay map. MapLibre GL JS in a WebView (src/map/mapHtml.ts) driven by the shared replay cursor.
 * States the driver can tell apart: no GPS recorded, GPS unusable, map loading, basemap failed (route still
 * drawn on a plain background), and the WebGL map unable to start (falls back to the SVG RouteSketch).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';
import Svg, { Circle, G, Path, Polyline } from 'react-native-svg';
import { mapHtml } from '../map/mapHtml';
import { checkRoute, markerAt, routeSegments, MODES } from '../map/route';
import { getMapToken, onMapToken } from '../map/mapToken';
import { ReplayCursor } from '../replay/playback';
import { HeatMode, heatValue, Sample } from '../telemetry/types';
import { setSettings, useSettings } from '../telemetry/settings';
import { C, F, heat, RADIUS, themed } from '../ui/theme';
import { useCursor } from './ReplayViews';

/**
 * The page needs a real https origin. With no baseUrl the HTML loads as about:blank (an opaque origin), and
 * react-native-webview's WebMessageListener bridge isn't injected there: window.ReactNativeWebView is then an empty
 * object, every page->app message (boot, ready, basemap, fatal) is silently dropped, and the app sat on
 * "Loading map…" forever (S25, builds up to 114; reproduced on the CI emulator). Nothing is ever fetched from this
 * host: everything the page loads is inline or an absolute https tile URL.
 */
export const MAP_ORIGIN = 'https://zlink-map.invalid/';

// react-native-webview's class typings clash with React 19 types; runtime is fine.
const Web = WebView as unknown as React.ComponentType<any>;

export type MapPin = { idx: number; label: string; color: string };

export function ReplayMap({ samples, cursor, heatMode, pins, corners, onPin, bare, boxStyle, onEvent }: {
  samples: Sample[] | null; cursor: ReplayCursor | null; heatMode: HeatMode; pins: MapPin[];
  corners: { idx: number; n: number; lat: number; lon: number }[]; onPin: (idx: number) => void;
  /** landscape replay: no built-in basemap/camera bar or legend (the host draws Follow Car / Satellite) */
  bare?: boolean; boxStyle?: ViewStyle;
  /** every message from the map page (the emulator probe logs them) */
  onEvent?: (m: { type: string; msg?: string }) => void;
}) {
  const x = useS();
  const set = useSettings();
  const web = useRef<any>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fatal'>('loading');
  const [fatal, setFatal] = useState<string | null>(null);
  const [basemap, setBasemap] = useState<string | null>(null); // basemap failure message
  const [moved, setMoved] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // "Try map again" remounts the WebView with a fresh page
  const heard = useRef<string[]>([]); // what the page has said so far (for the watchdog's message)
  const loaded = useRef(false);
  useEffect(() => { const f = () => getMapToken().then(setToken); f(); return onMapToken(f); }, []);
  const route = useMemo(() => (samples ? checkRoute(samples) : null), [samples]);
  const points = route?.state === 'ok' ? route.points : null;
  const satellite = set.replayBasemap === 'satellite'; // keyless Esri imagery unless a token is saved
  const view = set.replayView;
  const post = (o: object) => web.current?.postMessage(JSON.stringify(o));

  /** Every setup message for the current trip and settings (posted after load, and embedded in the page). */
  const setupMsgs = (): object[] => {
    if (!samples || !points || route?.state !== 'ok') return [];
    const seg = routeSegments(samples, points);
    const at = (i: number) => markerAt(points, i);
    const cur = cursorMsg(cursor?.get().idx ?? 0);
    return [
      { type: 'init', basemap: satellite ? 'satellite' : 'street', day: set.theme === 'day', token: satellite ? token : null },
      { type: 'route', coords: seg.map((s) => s.c), v: seg.map((s) => s.v), idx: seg.map((s) => s.i), bounds: route.bounds },
      { type: 'mode', i: MODES.indexOf(heatMode) },
      { type: 'pins', pins: pins.map((p) => ({ ...p, ...at(p.idx) })).filter((p) => p.lon != null) },
      { type: 'corners', corners: corners.map((c) => ({ lon: c.lon, lat: c.lat, n: c.n, idx: c.idx })) },
      { type: 'view', follow: view === 'follow', chase: view === 'chase' },
      ...(cur ? [cur] : []),
    ];
  };
  const sendAll = () => setupMsgs().forEach(post);
  const cursorMsg = (idx: number) => {
    if (!samples || !points) return null;
    const m = markerAt(points, idx);
    if (!m) return null;
    const t = samples[idx]?.t ?? 0;
    const trail: number[][] = [];
    for (let k = points.length - 1; k >= 0; k--) { const p = points[k]; if (p.i > idx) continue; if (t - samples[p.i].t > 15000) break; trail.unshift([p.lon, p.lat]); }
    return { type: 'cursor', ...m, trail };
  };
  const sendCursor = (idx: number) => { const c = cursorMsg(idx); if (c) post(c); };
  // The page starts itself from this embedded setup (built once per trip and per retry, so it never reloads the
  // WebView on a settings change; those still go over postMessage once the page is ready).
  const html = useMemo(() => mapHtml(setupMsgs()), [samples, points, attempt]);
  // Watchdog: never sit on "Loading map…". If the page hasn't reported ready in 30 s, fall back to the route
  // sketch and say what was (not) heard from the page.
  useEffect(() => {
    if (status !== 'loading' || !points) return;
    const t = setTimeout(() => {
      const why = heard.current.length ? `last message from the map page: ${heard.current[heard.current.length - 1]}` : loaded.current ? 'page loaded, but no message from it reached the app' : 'the map page never finished loading';
      console.warn(`ZLink map: no ready after 30 s (${why})`);
      setFatal(`Map did not load in 30 s (${why})`); setStatus('fatal');
    }, 30000);
    return () => clearTimeout(t);
  }, [status, points, attempt]);

  // the map follows the shared cursor (no re-render of this component per frame)
  useEffect(() => {
    if (!cursor || status !== 'ready') return;
    let last = -1;
    return cursor.subscribe(() => { const i = cursor.get().idx; if (i !== last) { last = i; sendCursor(i); } });
  }, [cursor, status, points]);
  useEffect(() => { if (status === 'ready') post({ type: 'mode', i: MODES.indexOf(heatMode) }); }, [heatMode, status]);
  useEffect(() => { if (status === 'ready') { setMoved(false); post({ type: 'view', follow: view === 'follow', chase: view === 'chase' }); } }, [view, status]);
  useEffect(() => { if (status === 'ready') { setBasemap(null); sendAll(); } }, [satellite, token, set.theme, samples, pins.length, corners.length]);

  const onMessage = (e: any) => {
    let m: any; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    onEvent?.(m);
    heard.current = [...heard.current.slice(-4), m.msg ? `${m.type} (${m.msg})` : m.type];
    if (m.type === 'fatal' || m.type === 'log') console.warn(`ZLink map ${m.type}: ${m.msg}`);
    if (m.type === 'boot') sendAll(); // page script running: send the setup (init creates the map)
    else if (m.type === 'ready') { setStatus('ready'); sendAll(); }
    else if (m.type === 'basemap') setBasemap(m.ok ? null : m.msg);
    else if (m.type === 'fatal') { setFatal(m.msg); setStatus('fatal'); }
    else if (m.type === 'pin') onPin(m.idx);
    else if (m.type === 'userMoved') setMoved(true);
  };

  if (!samples) return <View style={[x.box, boxStyle]}><View style={x.center}><Text style={x.dim}>Loading trip…</Text></View></View>;
  if (route?.state === 'none' || route?.state === 'invalid') {
    return (
      <View style={[x.box, { height: 120 }, boxStyle]}>
        <View style={x.center}>
          <Text style={x.title}>{route.state === 'none' ? 'NO GPS ON THIS TRIP' : 'GPS NOT USABLE'}</Text>
          <Text style={x.dim}>{route.reason}</Text>
          <Text style={[x.dim, { marginTop: 4 }]}>Playback, charts and gauges below still work.</Text>
        </View>
      </View>
    );
  }
  const pick = (v: 'overview' | 'follow' | 'chase') => setSettings({ replayView: v });
  const pickBase = (b: 'street' | 'satellite') => setSettings({ replayBasemap: b });
  return (
    <View style={[x.box, boxStyle]}>
      {status === 'fatal' ? (
        <>
          <RouteSketch samples={samples} cursor={cursor} heatMode={heatMode} note={fatal} />
          <Pressable style={x.recenter} accessibilityRole="button" onPress={() => { heard.current = []; loaded.current = false; setFatal(null); setStatus('loading'); setAttempt((a) => a + 1); }}>
            <Text style={x.recenterT}>↻ TRY MAP AGAIN</Text>
          </Pressable>
        </>
      ) : (
        <Web key={attempt} ref={web} source={{ html, baseUrl: MAP_ORIGIN }} originWhitelist={['*']} style={{ backgroundColor: C.bg }} javaScriptEnabled domStorageEnabled
          onMessage={onMessage}
          // belt and braces: if the page's 'boot' message is ever lost, the finished load still starts the map (init is idempotent)
          onLoadEnd={() => { loaded.current = true; if (status === 'loading') sendAll(); }}
          onError={(e: any) => { setFatal(e?.nativeEvent?.description ?? 'WebView error'); setStatus('fatal'); }}
          onRenderProcessGone={() => { setFatal('Map view crashed'); setStatus('fatal'); }} />
      )}
      {status === 'loading' && <View style={[x.center, StyleSheet.absoluteFill, { backgroundColor: 'rgba(7,9,12,0.6)' }]} pointerEvents="none"><Text style={x.dim}>Loading map…</Text></View>}
      {status !== 'fatal' && !bare && (
        <View style={x.bar}>
          <Seg on={!satellite} label="STREET" onPress={() => pickBase('street')} />
          <Seg on={satellite} label="SAT" onPress={() => pickBase('satellite')} />
          <View style={{ width: 6 }} />
          <Seg on={view === 'overview'} label="ROUTE" onPress={() => pick('overview')} />
          <Seg on={view === 'follow'} label="FOLLOW" onPress={() => pick('follow')} />
          <Seg on={view === 'chase'} label="3D" onPress={() => pick('chase')} />
        </View>
      )}
      {moved && view !== 'overview' && status === 'ready' && (
        <Pressable style={x.recenter} onPress={() => { setMoved(false); post({ type: 'recenter' }); }}><Text style={x.recenterT}>◎ RECENTER</Text></Pressable>
      )}
      {basemap && <View style={x.warn} pointerEvents="none"><Text style={x.warnT}>{`${basemap}. Route still shown.`}</Text></View>}
      {!bare && <Legend mode={heatMode} />}
    </View>
  );
}

function Seg({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  const x = useS();
  return <Pressable onPress={onPress} hitSlop={4} style={[x.seg, on && { backgroundColor: C.accent, borderColor: C.accent }]}><Text style={[x.segT, on && { color: '#000' }]}>{label}</Text></Pressable>;
}

function Legend({ mode }: { mode: HeatMode }) {
  const x = useS();
  return (
    <View style={x.legend} pointerEvents="none">
      <Text style={x.legendT}>{mode === 'gear' ? '1ST' : 'LOW'}</Text>
      {[0, 0.25, 0.5, 0.75, 1].map((k) => <View key={k} style={[x.legendSw, { backgroundColor: mode === 'gear' ? ['#4D8DFF', '#00E676', '#F5B800', '#FF781E', '#FF2A3C'][k * 4] : heat(k) }]} />)}
      <Text style={x.legendT}>{mode === 'gear' ? '6TH' : 'HIGH'}</Text>
    </View>
  );
}

/** No-WebGL fallback: the route as an SVG polyline (equirectangular fit) with the playback marker. */
export function RouteSketch({ samples, cursor, heatMode, note }: { samples: Sample[]; cursor: ReplayCursor | null; heatMode: HeatMode; note?: string | null }) {
  const x = useS();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const route = useMemo(() => checkRoute(samples), [samples]);
  const pts = route.state === 'ok' ? route.points : [];
  const proj = useMemo(() => {
    if (route.state !== 'ok' || !size.w) return null;
    const [[w, s], [e, n]] = route.bounds;
    const k = Math.cos(((s + n) / 2) * Math.PI / 180);
    const sx = (e - w) * k || 1e-6, sy = n - s || 1e-6, pad = 16;
    const sc = Math.min((size.w - pad * 2) / sx, (size.h - pad * 2) / sy);
    const ox = (size.w - sx * sc) / 2, oy = (size.h - sy * sc) / 2;
    return (lon: number, lat: number) => [ox + (lon - w) * k * sc, oy + (n - lat) * sc] as const;
  }, [route, size.w, size.h]);
  const segs = useMemo(() => {
    if (!proj) return [];
    const step = Math.max(1, Math.ceil(pts.length / 600));
    const out: { d: string; c: string }[] = [];
    for (let k = step; k < pts.length; k += step) {
      const a = proj(pts[k - step].lon, pts[k - step].lat), b = proj(pts[k].lon, pts[k].lat);
      out.push({ d: `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`, c: heat(heatValue(samples[pts[k].i], heatMode)) });
    }
    return out;
  }, [proj, pts, heatMode]);
  const { idx } = useCursor(cursor);
  const m = markerAt(pts, idx);
  const mp = m && proj ? proj(m.lon, m.lat) : null;
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {size.w > 0 && (
        <Svg width={size.w} height={size.h}>
          {segs.map((s, i) => <Path key={i} d={s.d} stroke={s.c} strokeWidth={4} strokeLinecap="round" />)}
          {mp && (
            <G x={mp[0]} y={mp[1]} rotation={m!.heading}>
              <Circle r={10} fill="#07090C" stroke={C.accent} strokeWidth={2.5} />
              <Polyline points="0,-6 5,6 0,3 -5,6 0,-6" fill={C.accent} />
            </G>
          )}
        </Svg>
      )}
      <Text style={[x.dim, { position: 'absolute', top: 8, left: 10, right: 10 }]}>Route sketch (no map background): {note ?? 'map unavailable'}</Text>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  box: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)', height: 300, marginTop: 10, marginHorizontal: 16, overflow: 'hidden' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 12 },
  title: { color: C.text, fontFamily: F.head, letterSpacing: 1.5, fontSize: 12, marginBottom: 4 },
  dim: { color: C.dim, fontSize: 11, fontFamily: F.label, textAlign: 'center' },
  bar: { position: 'absolute', top: 8, right: 8, flexDirection: 'row', gap: 4 },
  seg: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: 'rgba(17,22,30,0.85)' },
  segT: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 1 },
  recenter: { position: 'absolute', right: 8, bottom: 40, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: C.accent },
  recenterT: { color: '#000', fontFamily: F.head, fontSize: 10, letterSpacing: 1 },
  warn: { position: 'absolute', top: 40, left: 8, right: 8, padding: 6, borderRadius: 8, backgroundColor: 'rgba(245,184,0,0.18)', borderWidth: 1, borderColor: C.accent },
  warnT: { color: C.accent, fontSize: 10, fontFamily: F.label, textAlign: 'center' },
  legend: { position: 'absolute', left: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(17,22,30,0.85)', borderWidth: 1, borderColor: C.line, padding: 6, borderRadius: 999 },
  legendT: { color: C.dim, fontSize: 8, fontFamily: F.label, letterSpacing: 1 },
  legendSw: { width: 14, height: 5, borderRadius: 2 },
}));
