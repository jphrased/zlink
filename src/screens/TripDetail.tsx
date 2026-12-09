import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, PanResponder, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { WebView } from 'react-native-webview';
import Svg, { Line, Polyline, Rect } from 'react-native-svg';
import { MAP_HTML } from '../map/mapHtml';
import { deleteTrip, getSamples, TripSummary } from '../db/trips';
import { Sample } from '../telemetry/types';
import { GCircle, SectionTitle, Tile } from '../ui/components';
import { C, heat } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';

const SPEEDS = [1, 4, 16];
// react-native-webview's class typings clash with React 19 types; runtime is fine.
const Web = WebView as unknown as React.ComponentType<any>;

export function TripDetail({ trip, back }: { trip: TripSummary; back: () => void }) {
  const u = useUnits();
  const { width } = useWindowDimensions();
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(4);
  const web = useRef<WebView>(null);
  const mapReady = useRef(false);

  useEffect(() => { getSamples(trip.id).then(setSamples); }, [trip.id]);

  const gps = useMemo(() => (samples ?? []).filter((s) => s.lat != null && s.lon != null), [samples]);
  const sendTrack = () => {
    if (!gps.length) return;
    const step = Math.max(1, Math.floor(gps.length / 1500));
    const pts: number[][] = [];
    for (let i = 0; i < gps.length; i += step) {
      // color each segment by the hardest moment within it
      let m = 0;
      for (let j = i; j < Math.min(gps.length, i + step); j++) m = Math.max(m, gps[j].intensity);
      pts.push([gps[i].lat!, gps[i].lon!, m]);
    }
    web.current?.postMessage(JSON.stringify({ type: 'track', points: pts }));
  };
  useEffect(() => { if (mapReady.current) sendTrack(); }, [gps]);

  // Playback clock: advance through samples at `rate`x real time
  useEffect(() => {
    if (!playing || !samples) return;
    const tick = 50;
    const h = setInterval(() => {
      setIdx((i) => {
        const target = samples[i].t + tick * rate;
        let j = i;
        while (j < samples.length - 1 && samples[j + 1].t <= target) j++;
        if (j === i && i < samples.length - 1) j = i + 1;
        if (j >= samples.length - 1) setPlaying(false);
        return j;
      });
    }, tick);
    return () => clearInterval(h);
  }, [playing, rate, samples]);

  const cur = samples?.[idx];
  useEffect(() => {
    if (cur?.lat != null) web.current?.postMessage(JSON.stringify({ type: 'cursor', lat: cur.lat, lon: cur.lon, follow: playing }));
  }, [cur, playing]);

  const chartW = width - 32, chartH = 110;
  const chart = useMemo(() => {
    if (!samples?.length) return null;
    const n = Math.min(samples.length, Math.floor(chartW));
    const pick = (i: number) => samples[Math.floor((i / (n - 1)) * (samples.length - 1))];
    const maxV = Math.max(1, ...samples.map((s) => s.speed));
    const sp: string[] = [], th: string[] = [], bars: { x: number; c: string }[] = [];
    for (let i = 0; i < n; i++) {
      const s = pick(i), x = (i / (n - 1)) * chartW;
      sp.push(`${x},${chartH - (s.speed / maxV) * (chartH - 14) - 2}`);
      th.push(`${x},${chartH - (s.throttle / 100) * (chartH - 14) - 2}`);
      if (i % 3 === 0) bars.push({ x, c: heat(s.intensity) });
    }
    return { sp: sp.join(' '), th: th.join(' '), bars };
  }, [samples, chartW]);

  const scrub = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => seek(e.nativeEvent.locationX),
      onPanResponderMove: (e) => seek(e.nativeEvent.locationX),
    }),
  ).current;
  const samplesRef = useRef<Sample[] | null>(null);
  samplesRef.current = samples;
  function seek(x: number) {
    const s = samplesRef.current;
    if (!s?.length) return;
    setPlaying(false);
    setIdx(Math.max(0, Math.min(s.length - 1, Math.round((x / chartW) * (s.length - 1)))));
  }

  const confirmDelete = () =>
    Alert.alert('Delete trip?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => { await deleteTrip(trip.id); back(); } },
    ]);

  const d = new Date(trip.startedAt);
  const elapsed = cur && samples ? (cur.t - samples[0].t) / 1000 : 0;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 60 }}>
      <View style={x.top}>
        <Pressable onPress={back} hitSlop={12}><Text style={x.back}>‹ Trips</Text></Pressable>
        <Pressable onPress={confirmDelete} hitSlop={12}><Text style={{ color: C.hot, fontWeight: '700' }}>Delete</Text></Pressable>
      </View>
      <View style={{ paddingHorizontal: 16 }}>
        <Text style={x.h1}>{d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</Text>
        <Text style={x.p}>{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · Push score <Text style={{ color: heat(trip.hardScore / 100), fontWeight: '800' }}>{trip.hardScore}</Text></Text>
      </View>

      <View style={x.map}>
        {gps.length ? (
          <Web ref={web} source={{ html: MAP_HTML }} originWhitelist={['*']} style={{ backgroundColor: C.bg }}
            onLoadEnd={() => { mapReady.current = true; sendTrack(); }} />
        ) : (
          <View style={x.noMap}><Text style={{ color: C.dim }}>{samples ? 'No GPS in this trip' : ''}</Text></View>
        )}
        <View style={x.legend}>
          <Text style={x.legendT}>CRUISE</Text>
          {[0, 0.25, 0.5, 0.75, 1].map((k) => <View key={k} style={[x.legendSw, { backgroundColor: heat(k) }]} />)}
          <Text style={x.legendT}>PUSHED</Text>
        </View>
      </View>

      {!samples ? <ActivityIndicator color={C.accent} style={{ marginTop: 30 }} /> : (
        <View style={{ paddingHorizontal: 16 }}>
          <SectionTitle>PLAYBACK · {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, '0')}</SectionTitle>
          <View {...scrub.panHandlers} style={x.chart}>
            {chart && (
              <Svg width={chartW} height={chartH}>
                {chart.bars.map((b, i) => <Rect key={i} x={b.x} y={0} width={3} height={6} fill={b.c} />)}
                <Polyline points={chart.th} stroke={C.good} strokeOpacity={0.35} strokeWidth={1} fill="none" />
                <Polyline points={chart.sp} stroke={C.accent} strokeWidth={2} fill="none" />
                <Line x1={(idx / Math.max(1, samples.length - 1)) * chartW} x2={(idx / Math.max(1, samples.length - 1)) * chartW} y1={0} y2={chartH} stroke={C.text} strokeWidth={1.5} />
              </Svg>
            )}
          </View>
          <Text style={x.chartKey}><Text style={{ color: C.accent }}>━ speed</Text>   <Text style={{ color: C.good }}>━ throttle</Text>   drag to scrub</Text>

          <View style={x.controls}>
            <Pressable onPress={() => { if (idx >= samples.length - 1) setIdx(0); setPlaying(!playing); }} style={x.play}>
              <Text style={x.playT}>{playing ? '❚❚' : '▶'}</Text>
            </Pressable>
            {SPEEDS.map((r) => (
              <Pressable key={r} onPress={() => setRate(r)} style={[x.rate, rate === r && { borderColor: C.accent }]}>
                <Text style={[x.rateT, rate === r && { color: C.accent }]}>{r}×</Text>
              </Pressable>
            ))}
          </View>

          {cur && (
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              <View style={{ flex: 1, gap: 10 }}>
                <Tile label="Speed" value={fmt.speed(cur.speed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
                <Tile label="RPM" value={Math.round(cur.rpm).toLocaleString()} color={cur.rpm > 7000 ? C.hot : C.accent} />
                <Tile label="Boost" value={fmt.boost(cur.boost, u).toFixed(u === 'imperial' ? 1 : 2)} unit={fmt.boostUnit(u)} />
              </View>
              <View style={x.gcard}>
                <GCircle size={(width - 32) / 2 - 30} gLat={cur.gLat} gLon={cur.gLon} trail={samples.slice(Math.max(0, idx - 20), idx + 1)} />
                <Text style={{ color: C.text, fontWeight: '800', marginTop: 6 }}>{cur.gTot.toFixed(2)} g · {Math.round(cur.throttle)}% thr</Text>
              </View>
            </View>
          )}

          <SectionTitle>TRIP STATS</SectionTitle>
          <View style={x.grid}>
            <Tile style={x.cell} label="Distance" value={fmt.dist(trip.distanceKm, u).toFixed(1)} unit={fmt.distUnit(u)} />
            <Tile style={x.cell} label="Duration" value={String(Math.round(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 60000))} unit="min" />
            <Tile style={x.cell} label="Avg speed" value={fmt.speed(trip.avgSpeed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
            <Tile style={x.cell} label="Top speed" value={fmt.speed(trip.maxSpeed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
            <Tile style={x.cell} label="Max RPM" value={Math.round(trip.maxRpm).toLocaleString()} />
            <Tile style={x.cell} label="Peak boost" value={fmt.boost(trip.maxBoost, u).toFixed(1)} unit={fmt.boostUnit(u)} />
            <Tile style={x.cell} label="Peak g" value={trip.maxG.toFixed(2)} />
            <Tile style={x.cell} label="Max lateral" value={trip.maxLatG.toFixed(2)} unit="g" />
            <Tile style={x.cell} label="Hardest brake" value={trip.maxBrakeG.toFixed(2)} unit="g" />
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const x = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', padding: 16, paddingBottom: 6 },
  back: { color: C.accent, fontSize: 16, fontWeight: '700' },
  h1: { color: C.text, fontSize: 26, fontWeight: '900' },
  p: { color: C.dim, fontSize: 14, marginTop: 2 },
  map: { height: 300, marginTop: 14, marginHorizontal: 16, borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: C.line },
  noMap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.panel },
  legend: { position: 'absolute', left: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.6)', padding: 6, borderRadius: 8 },
  legendT: { color: C.dim, fontSize: 8, fontWeight: '800', letterSpacing: 1 },
  legendSw: { width: 14, height: 6, borderRadius: 2 },
  chart: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, overflow: 'hidden' },
  chartKey: { color: C.faint, fontSize: 11, marginTop: 6 },
  controls: { flexDirection: 'row', gap: 8, marginTop: 12, alignItems: 'center' },
  play: { width: 52, height: 44, borderRadius: 12, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  playT: { color: '#000', fontSize: 18, fontWeight: '900' },
  rate: { paddingHorizontal: 14, height: 44, borderRadius: 12, borderWidth: 1, borderColor: C.line, justifyContent: 'center' },
  rateT: { color: C.dim, fontWeight: '800' },
  gcard: { flex: 1, backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', padding: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cell: { width: '31.5%' },
});
