import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { MAP_HTML } from '../map/mapHtml';
import { deleteTrip, getSamples, TripEvent, TripSummary } from '../db/trips';
import { exportCsv, exportGpx } from '../db/export';
import { HeatMode, heatValue, Sample } from '../telemetry/types';
import { useSettings } from '../telemetry/settings';
import { Button, Chips, GCircle, SectionTitle, Tile } from '../ui/components';
import { Channel, MultiChart } from '../ui/MultiChart';
import { C, heat, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';

// react-native-webview's class typings clash with React 19 types; runtime is fine.
const Web = WebView as unknown as React.ComponentType<any>;
const RATES = [0.5, 1, 2, 4];
const HEAT: { key: HeatMode; label: string }[] = [
  { key: 'aggression', label: 'Throttle + boost' }, { key: 'grip', label: 'G-force' }, { key: 'speed', label: 'Speed' }, { key: 'gear', label: 'Gear' },
];
const EVENT_COLOR: Record<TripEvent['kind'], string> = { topSpeed: '#FFB21A', peakBoost: '#3DD6FF', hardBrake: '#FF3B4E', peakLateral: '#B57BFF', hardPull: '#35E08A' };
const ZOOMS = [1, 4, 16];

export function TripDetail({ trip, back }: { trip: TripSummary; back: () => void }) {
  const u = useUnits();
  const theme = useSettings().theme;
  const x = useS();
  const { width } = useWindowDimensions();
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(2);
  const [heatMode, setHeatMode] = useState<HeatMode>('aggression');
  const [zoom, setZoom] = useState(1);
  const web = useRef<any>(null);
  const mapReady = useRef(false);

  useEffect(() => { getSamples(trip.id).then(setSamples); }, [trip.id]);
  const post = (o: object) => web.current?.postMessage(JSON.stringify(o));
  const hasGps = useMemo(() => (samples ?? []).some((s) => s.lat != null), [samples]);

  const sendMap = () => {
    if (!samples) return;
    post({ type: 'theme', day: theme === 'day' });
    const gps = samples.map((s, i) => ({ s, i })).filter((p) => p.s.lat != null && p.s.lon != null);
    const step = Math.max(1, Math.floor(gps.length / 2000));
    const pts: number[][] = [];
    for (let i = 0; i < gps.length; i += step) {
      const seg = gps.slice(i, i + step).map((p) => p.s);
      const mx = (m: HeatMode) => Math.max(...seg.map((s) => heatValue(s, m)));
      pts.push([gps[i].s.lat!, gps[i].s.lon!, mx('aggression'), mx('grip'), mx('speed'), heatValue(gps[i].s, 'gear')]);
    }
    post({ type: 'track', points: pts });
    post({ type: 'mode', i: HEAT.findIndex((h) => h.key === heatMode) });
    post({
      type: 'pins',
      pins: trip.events.filter((e) => samples[e.idx]?.lat != null).map((e) => ({ lat: samples[e.idx].lat, lon: samples[e.idx].lon, label: pinLabel(e), idx: e.idx, color: EVENT_COLOR[e.kind] })),
    });
  };
  const pinLabel = (e: TripEvent) => {
    switch (e.kind) {
      case 'topSpeed': return `${fmt.speed(e.value, u).toFixed(0)} ${fmt.speedUnit(u)}`;
      case 'peakBoost': return `${fmt.boost(e.value, u).toFixed(1)} ${fmt.boostUnit(u)}`;
      case 'hardBrake': return `−${e.value.toFixed(2)} g`;
      case 'peakLateral': return `${e.value.toFixed(2)} g lat`;
      case 'hardPull': return `+${e.value.toFixed(2)} g`;
    }
  };
  useEffect(() => { if (mapReady.current) sendMap(); }, [samples, theme, u]);
  useEffect(() => { post({ type: 'mode', i: HEAT.findIndex((h) => h.key === heatMode) }); }, [heatMode]);

  // Playback clock
  useEffect(() => {
    if (!playing || !samples) return;
    const tick = 40;
    const h = setInterval(() => {
      setIdx((i) => {
        const target = samples[i].t + tick * rate;
        let j = i;
        while (j < samples.length - 1 && samples[j + 1].t <= target) j++;
        if (j >= samples.length - 1) setPlaying(false);
        return j;
      });
    }, tick);
    return () => clearInterval(h);
  }, [playing, rate, samples]);

  const cur = samples?.[idx];
  useEffect(() => {
    if (!samples || cur?.lat == null) return;
    const trail: number[][] = [];
    for (let j = idx; j >= 0 && cur.t - samples[j].t < 15000; j -= 2) if (samples[j].lat != null) trail.unshift([samples[j].lat!, samples[j].lon!]);
    post({ type: 'cursor', lat: cur.lat, lon: cur.lon, heading: cur.heading ?? 0, trail, follow: playing });
  }, [cur, playing]);

  // Zoom window around the cursor
  const n = samples?.length ?? 0;
  const winLen = Math.max(20, Math.floor(n / zoom));
  const from = Math.max(0, Math.min(n - winLen, idx - Math.floor(winLen / 2)));
  const to = Math.min(n, from + winLen);

  const channels: Channel[] = useMemo(() => [
    { key: 'rpm', label: 'RPM', color: C.accent, get: (s) => s.rpm, fmt: (v) => Math.round(v).toLocaleString(), min: 0, max: 7500 },
    { key: 'boost', label: fmt.boostUnit(u).toUpperCase(), color: C.accent2, get: (s) => fmt.boost(s.boost, u), fmt: (v) => v.toFixed(1) },
    { key: 'speed', label: fmt.speedUnit(u).toUpperCase(), color: C.text, get: (s) => fmt.speed(s.speed, u), fmt: (v) => v.toFixed(0), min: 0 },
    { key: 'throttle', label: 'THR %', color: C.good, get: (s) => s.throttle, fmt: (v) => v.toFixed(0), min: 0, max: 100 },
  ], [u, theme]);

  const jump = (dir: 1 | -1) => {
    const ev = trip.events.map((e) => e.idx).sort((a, b) => a - b);
    const next = dir > 0 ? ev.find((i) => i > idx + 2) : [...ev].reverse().find((i) => i < idx - 2);
    if (next != null) { setPlaying(false); setIdx(next); }
  };
  const seek = (i: number) => { setPlaying(false); setIdx(i); };

  const confirmDelete = () =>
    Alert.alert('Delete trip?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => { await deleteTrip(trip.id); back(); } },
    ]);

  const d = new Date(trip.startedAt);
  const elapsed = cur && samples ? (cur.t - samples[0].t) / 1000 : 0;
  const nearEvent = trip.events.find((e) => Math.abs(e.idx - idx) < 3);
  const W = width - 32;
  const T = (c: number | null) => (c == null ? '--' : fmt.temp(c, u).toFixed(0));
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 60 }}>
      <View style={x.top}>
        <Pressable onPress={back} hitSlop={12}><Text style={x.back}>‹ Trips</Text></Pressable>
        <Pressable onPress={confirmDelete} hitSlop={12}><Text style={{ color: C.hot, fontWeight: '700' }}>Delete</Text></Pressable>
      </View>
      <View style={{ paddingHorizontal: 16 }}>
        <Text style={x.h1}>{d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</Text>
        <Text style={x.p}>{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {trip.mode} · Push score <Text style={{ color: heat(trip.hardScore / 100), fontWeight: '800' }}>{trip.hardScore}</Text>{trip.short ? ' · short errand' : ''}</Text>
      </View>

      {/* Pane 1: map */}
      <View style={{ paddingHorizontal: 16, marginTop: 12 }}>
        <Chips value={heatMode} options={HEAT} onChange={setHeatMode} />
      </View>
      <View style={x.map}>
        {hasGps ? (
          <Web ref={web} source={{ html: MAP_HTML }} originWhitelist={['*']} style={{ backgroundColor: C.bg }}
            onLoadEnd={() => { mapReady.current = true; sendMap(); }}
            onMessage={(e: any) => { try { const m = JSON.parse(e.nativeEvent.data); if (m.type === 'pin') seek(m.idx); } catch {} }} />
        ) : (
          <View style={x.noMap}><Text style={{ color: C.dim }}>{samples ? 'No GPS in this trip' : ''}</Text></View>
        )}
        <View style={x.legend}>
          <Text style={x.legendT}>{heatMode === 'gear' ? '1ST' : 'LOW'}</Text>
          {[0, 0.25, 0.5, 0.75, 1].map((k) => <View key={k} style={[x.legendSw, { backgroundColor: heatMode === 'gear' ? ['#4D8DFF', '#35E08A', '#FFD21A', '#FF781E', '#FF2846'][k * 4] : heat(k) }]} />)}
          <Text style={x.legendT}>{heatMode === 'gear' ? '6TH' : 'HIGH'}</Text>
        </View>
      </View>

      {!samples ? <ActivityIndicator color={C.accent} style={{ marginTop: 30 }} /> : (
        <View style={{ paddingHorizontal: 16 }}>
          {/* Pane 2: G-G + readouts */}
          {cur && (
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              <View style={x.gcard}>
                <GCircle size={W * 0.42} gLat={cur.gLat} gLon={cur.gLon} trail={samples.slice(Math.max(0, idx - 25), idx + 1)} peak={trip.maxG} />
                <Text style={{ color: C.text, fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] }}>{cur.gTot.toFixed(2)} g</Text>
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <Read l="RPM" v={Math.round(cur.rpm).toLocaleString()} c={cur.rpm > 6500 ? C.hot : C.accent} />
                <Read l="GEAR" v={cur.gear ? String(cur.gear) : 'N'} />
                <Read l={fmt.speedUnit(u).toUpperCase()} v={fmt.speed(cur.speed, u).toFixed(0)} />
                <Read l={fmt.boostUnit(u).toUpperCase()} v={fmt.boost(cur.boost, u).toFixed(1)} c={C.accent2} />
                <Read l="THROTTLE" v={`${cur.throttle.toFixed(0)}%`} c={C.good} />
              </View>
            </View>
          )}
          {nearEvent && <Text style={[x.eventTag, { color: EVENT_COLOR[nearEvent.kind] }]}>● {nearEvent.label}: {pinLabel(nearEvent)}</Text>}

          {/* Pane 3: multi-channel graph */}
          <SectionTitle>PLAYBACK · {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, '0')}</SectionTitle>
          <MultiChart samples={samples} channels={channels} from={from} to={to} idx={idx} width={W} onSeek={seek}
            events={trip.events.map((e) => ({ idx: e.idx, color: EVENT_COLOR[e.kind] }))} />
          <View style={x.controls}>
            <Pressable onPress={() => jump(-1)} style={x.ctl}><Text style={x.ctlT}>⏮</Text></Pressable>
            <Pressable onPress={() => { if (idx >= samples.length - 1) setIdx(0); setPlaying(!playing); }} style={[x.ctl, x.play]}>
              <Text style={[x.ctlT, { color: '#000' }]}>{playing ? '❚❚' : '▶'}</Text>
            </Pressable>
            <Pressable onPress={() => jump(1)} style={x.ctl}><Text style={x.ctlT}>⏭</Text></Pressable>
            <View style={{ flex: 1 }} />
            {RATES.map((r) => (
              <Pressable key={r} onPress={() => setRate(r)} style={[x.rate, rate === r && { borderColor: C.accent }]}>
                <Text style={[x.rateT, rate === r && { color: C.accent }]}>{r}×</Text>
              </Pressable>
            ))}
          </View>
          <View style={[x.controls, { marginTop: 8 }]}>
            <Text style={{ color: C.dim, fontSize: 12, fontWeight: '700' }}>ZOOM</Text>
            {ZOOMS.map((z) => (
              <Pressable key={z} onPress={() => setZoom(z)} style={[x.rate, zoom === z && { borderColor: C.accent }]}>
                <Text style={[x.rateT, zoom === z && { color: C.accent }]}>{z === 1 ? 'All' : `${z}×`}</Text>
              </Pressable>
            ))}
            <Text style={{ color: C.faint, fontSize: 11, flex: 1, textAlign: 'right' }}>⏮ ⏭ jump between peak events</Text>
          </View>

          <SectionTitle>TRIP</SectionTitle>
          <View style={x.grid}>
            <Tile style={x.cell} label="Distance" value={fmt.dist(trip.distanceKm, u).toFixed(1)} unit={fmt.distUnit(u)} />
            <Tile style={x.cell} label="Duration" value={String(Math.round(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 60000))} unit="min" />
            <Tile style={x.cell} label="Avg speed" value={fmt.speed(trip.avgSpeed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
            <Tile style={x.cell} label="Top speed" value={fmt.speed(trip.maxSpeed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
            <Tile style={x.cell} label="Climb" value={fmt.elev(trip.elevGainM, u).toFixed(0)} unit={fmt.elevUnit(u)} />
            <Tile style={x.cell} label="Descent" value={fmt.elev(trip.elevLossM, u).toFixed(0)} unit={fmt.elevUnit(u)} />
          </View>
          <SectionTitle>PUSH</SectionTitle>
          <View style={x.grid}>
            <Tile style={x.cell} label="In boost" value={trip.pctBoost.toFixed(0)} unit="% time" />
            <Tile style={x.cell} label=">75% throttle" value={trip.pctWot.toFixed(0)} unit="% time" />
            <Tile style={x.cell} label="Peak boost" value={fmt.boost(trip.maxBoost, u).toFixed(1)} unit={fmt.boostUnit(u)} />
            <Tile style={x.cell} label="Max RPM" value={Math.round(trip.maxRpm).toLocaleString()} />
            <Tile style={x.cell} label="Max lateral" value={trip.maxLatG.toFixed(2)} unit="g" />
            <Tile style={x.cell} label="Hardest brake" value={trip.maxBrakeG.toFixed(2)} unit="g" />
          </View>
          <SectionTitle>THERMAL PEAKS</SectionTitle>
          <View style={x.grid}>
            <Tile style={x.cell} label="Oil" value={T(trip.maxOil)} unit={fmt.tempUnit(u)} />
            <Tile style={x.cell} label="Coolant" value={T(trip.maxCoolant)} unit={fmt.tempUnit(u)} />
            <Tile style={x.cell} label="Charge air" value={T(trip.maxCat)} unit={fmt.tempUnit(u)} />
          </View>
          {trip.runs.length > 0 && <SectionTitle>ACCELERATION RUNS</SectionTitle>}
          {trip.runs.map((r) => (
            <Pressable key={r.kind} onPress={() => seek(Math.max(0, samples.findIndex((s) => s.t >= r.t)))} style={x.runRow}>
              <Text style={x.runKind}>{r.kind}</Text>
              <Text style={x.runSlope}>{r.slopePct == null ? 'slope ?' : `${r.slopePct > 0 ? '+' : ''}${r.slopePct.toFixed(1)}% slope`}</Text>
              <Text style={x.runTime}>{r.seconds.toFixed(2)}s{r.trapKmh ? ` @ ${fmt.speed(r.trapKmh, u).toFixed(0)}` : ''}</Text>
            </Pressable>
          ))}
          <SectionTitle>EXPORT</SectionTitle>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="CSV" kind="ghost" onPress={() => exportCsv(trip)} style={{ flex: 1 }} />
            <Button title="GPX" kind="ghost" onPress={() => exportGpx(trip)} style={{ flex: 1 }} />
          </View>
        </View>
      )}
    </ScrollView>
  );
}

function Read({ l, v, c }: { l: string; v: string; c?: string }) {
  const x = useS();
  return (
    <View style={x.read}>
      <Text style={x.readL}>{l}</Text>
      <Text style={[x.readV, c ? { color: c } : null]}>{v}</Text>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', padding: 16, paddingBottom: 6 },
  back: { color: C.accent, fontSize: 16, fontWeight: '700' },
  h1: { color: C.text, fontSize: 26, fontWeight: '900' },
  p: { color: C.dim, fontSize: 14, marginTop: 2 },
  map: { height: 300, marginTop: 10, marginHorizontal: 16, borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: C.line },
  noMap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.panel },
  legend: { position: 'absolute', left: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.6)', padding: 6, borderRadius: 8 },
  legendT: { color: '#aaa', fontSize: 8, fontWeight: '800', letterSpacing: 1 },
  legendSw: { width: 14, height: 6, borderRadius: 2 },
  gcard: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', padding: 8 },
  read: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', backgroundColor: C.panel, borderRadius: 10, borderWidth: 1, borderColor: C.line, paddingHorizontal: 10, paddingVertical: 5 },
  readL: { color: C.dim, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  readV: { color: C.text, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  eventTag: { fontWeight: '800', marginTop: 8 },
  controls: { flexDirection: 'row', gap: 6, marginTop: 10, alignItems: 'center' },
  ctl: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  ctlT: { color: C.text, fontSize: 16, fontWeight: '900' },
  play: { backgroundColor: C.accent, borderColor: C.accent, width: 54 },
  rate: { paddingHorizontal: 9, height: 36, borderRadius: 10, borderWidth: 1, borderColor: C.line, justifyContent: 'center' },
  rateT: { color: C.dim, fontWeight: '800', fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cell: { width: '31.5%' },
  runRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  runKind: { color: C.text, fontWeight: '800', flex: 1 },
  runSlope: { color: C.dim, fontSize: 12, width: 90 },
  runTime: { color: C.accent, fontWeight: '900', fontSize: 15, fontVariant: ['tabular-nums'] },
}));
