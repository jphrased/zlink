import React, { useEffect, useMemo, useRef, useState } from 'react';
import { linkMarkers } from '../telemetry/linkMarkers';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { MAP_HTML } from '../map/mapHtml';
import { deleteTrip, getSamples, getTripEvents, listTrips, reviewShift, TripEvent, TripSummary } from '../db/trips';
import { Corner, matchCorners } from '../telemetry/corners';
import { exportCsv, exportGpx } from '../db/export';
import { HeatMode, heatValue, Sample } from '../telemetry/types';
import { useSettings } from '../telemetry/settings';
import { BarMeter, Button, Chips, GCircle, GearBadge, Icon, PushRing, SectionTitle, Tile } from '../ui/components';
import { Channel, MultiChart } from '../ui/MultiChart';
import { C, F, heat, pushColor, pushLabel, RADIUS, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { DebriefCard, DynoCard } from './TripExtras';
import { TimeInRange } from './TimeInRange';
import { MetricKey } from '../telemetry/histogram';
import { weatherBadge } from '../telemetry/weather';
import type { EngineerInsight } from '../db/trips';

// react-native-webview's class typings clash with React 19 types; runtime is fine.
const Web = WebView as unknown as React.ComponentType<any>;
const RATES = [0.5, 1, 2, 4];
const HEAT: { key: HeatMode; label: string }[] = [
  { key: 'aggression', label: 'Throttle + boost' }, { key: 'grip', label: 'G-force' }, { key: 'speed', label: 'Speed' }, { key: 'gear', label: 'Gear' },
];
const EVENT_COLOR: Record<TripEvent['kind'], string> = { topSpeed: '#F5B800', peakBoost: '#00E5FF', hardBrake: '#FF2A3C', peakLateral: '#B57BFF', hardPull: '#00E676' };
const ZOOMS = [1, 4, 16];
const TABS = [{ key: 'driving' as const, label: 'DRIVING' }, { key: 'engine' as const, label: 'ENGINE' }, { key: 'data' as const, label: 'DATA' }];
type Disagreement = { kind: 'wristOnly' | 'obdOnly'; t: number; idx: number; ms: number | null; label: string; review: 'confirmed' | 'dismissed' | null };
const Q = { smooth: '#00E676', ok: '#F5B800', rough: '#FF2A3C' } as const;
const fmtT = (ms: number) => { const sec = Math.max(0, (ms || 0) / 1000); return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`; };

const REASON: Record<string, string> = {
  manual_rec: 'you pressed REC', engine_start: 'engine started (rpm above 400)', speed_threshold: 'moving above 10 mph (no adapter)',
  car_bt_connect: "car's Bluetooth connected", watch_solo: 'watch solo drive', manual_stop: 'you pressed stop', engine_off: 'engine off for 15 s',
  park_timeout: 'parked 5 minutes', bt_disconnect: "car's Bluetooth disconnected (90 s)", disconnect: 'adapter or app disconnected', crash_recovery: 'closed after an app crash',
};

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
  const scroll = useRef<any>(null);
  const playbackY = useRef(0);
  const [focus, setFocus] = useState<{ channels: string[]; range: [number, number] } | null>(null);
  const [hist, setHist] = useState<MetricKey | null>(null);
  const [tab, setTab] = useState<'driving' | 'engine' | 'data' | 'analyze'>('driving');
  const mapReady = useRef(false);

  useEffect(() => { getSamples(trip.id).then(setSamples); }, [trip.id]);
  const [tev, setTev] = useState<{ id: number; t: number; kind: string; ms: number | null; score: number | null }[]>([]);
  useEffect(() => { getTripEvents(trip.id).then(setTev).catch(() => undefined); }, [trip.id]);
  // OBD-II link drops / reconnects (stored events) plus any recording gap > 2 s (older trips)
  const linkMarks = useMemo(() => (samples?.length ? linkMarkers(samples, tev) : []), [samples, tev]);
  const [best, setBest] = useState<(Corner | null)[]>([]);
  useEffect(() => {
    if (!trip.corners?.length) return;
    listTrips().then((all) => setBest(matchCorners(trip.corners!, all.filter((o) => o.id !== trip.id && o.corners).map((o) => o.corners!)))).catch(() => undefined);
  }, [trip.id]);
  // Wrist (watch) vs OBD-II shift disagreements, for confirm / dismiss review
  const wrist = useMemo(() => tev.filter((e) => e.kind === 'wristShift'), [tev]);
  const disagree = useMemo(() => {
    if (!samples?.length || !wrist.length || !trip.shifts?.length) return [] as Disagreement[];
    const reviews = new Map(tev.filter((e) => e.kind.startsWith('review:')).map((e) => [`${e.kind.slice(7)}@${e.t}`, e.ms === 1 ? 'confirmed' : 'dismissed'] as const));
    const obd = trip.shifts.map((sh) => ({ t: samples[sh.idx]?.t ?? 0, idx: sh.idx, label: `${sh.from} → ${sh.to}` }));
    const t0 = wrist[0].t - 5000, t1 = wrist[wrist.length - 1].t + 5000;
    const at = (t: number) => { let lo = 0, hi = samples.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (samples[m].t < t) lo = m + 1; else hi = m; } return lo; };
    const out: Disagreement[] = [];
    for (const w of wrist) if (!obd.some((o) => Math.abs(o.t - w.t) < 1500)) out.push({ kind: 'wristOnly', t: w.t, idx: at(w.t), ms: w.ms != null ? Math.round(w.ms) : null, label: 'Wrist throw', review: reviews.get(`wristOnly@${w.t}`) ?? null });
    for (const o of obd) if (o.t > t0 && o.t < t1 && !wrist.some((w) => Math.abs(o.t - w.t) < 1500)) out.push({ kind: 'obdOnly', t: o.t, idx: o.idx, ms: null, label: o.label, review: reviews.get(`obdOnly@${o.t}`) ?? null });
    return out.sort((p, q) => p.t - q.t);
  }, [samples, tev, wrist, trip.shifts]);
  const review = async (g: Disagreement, r: 'confirmed' | 'dismissed') => {
    await reviewShift(trip.id, g.t, g.kind, r).catch(() => undefined);
    setTev(await getTripEvents(trip.id));
  };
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
    post({ type: 'corners', corners: (trip.corners ?? []).map((c) => ({ lat: c.lat, lon: c.lon, n: c.n, idx: c.apexIdx })) });
    post({
      type: 'pins',
      pins: [
        ...trip.events.filter((e) => samples[e.idx]?.lat != null).map((e) => ({ lat: samples[e.idx].lat, lon: samples[e.idx].lon, label: pinLabel(e), idx: e.idx, color: EVENT_COLOR[e.kind] })),
        ...linkMarks.filter((m) => samples[m.idx]?.lat != null).map((m) => ({ lat: samples[m.idx].lat, lon: samples[m.idx].lon, label: '⚡ ' + m.label, idx: m.idx, color: m.color })),
      ],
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
  useEffect(() => { if (mapReady.current) sendMap(); }, [samples, theme, u, linkMarks]);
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

  const extraKeys = (focus?.channels ?? []).filter((k) => k === 'gLat' || k === 'cat' || k === 'oil').join(',');
  const channels: Channel[] = useMemo(() => {
    const base: Channel[] = [
      { key: 'rpm', label: 'RPM', color: C.accent, get: (s) => s.rpm, fmt: (v) => Math.round(v).toLocaleString(), min: 0, max: 7500 },
      { key: 'boost', label: fmt.boostUnit(u).toUpperCase(), color: C.accent2, get: (s) => fmt.boost(s.boost, u), fmt: (v) => v.toFixed(1) },
      { key: 'speed', label: fmt.speedUnit(u).toUpperCase(), color: C.text, get: (s) => fmt.speed(s.speed, u), fmt: (v) => v.toFixed(0), min: 0 },
      { key: 'throttle', label: 'THR %', color: C.good, get: (s) => s.throttle, fmt: (v) => v.toFixed(0), min: 0, max: 100 },
    ];
    // extra lanes appear only when a moment / excursion focuses on them
    const extra: Record<string, Channel> = {
      gLat: { key: 'gLat', label: 'LAT G', color: C.violet, get: (s) => s.gLat, fmt: (v) => v.toFixed(2), min: -1.2, max: 1.2 },
      cat: { key: 'cat', label: `CAT ${fmt.tempUnit(u)}`, color: '#FF7A1A', get: (s) => fmt.temp(s.v.cact ?? s.v.iat ?? 0, u), fmt: (v) => v.toFixed(0) },
      oil: { key: 'oil', label: `OIL ${fmt.tempUnit(u)}`, color: C.hot, get: (s) => fmt.temp(s.v.oil ?? 0, u), fmt: (v) => v.toFixed(0) },
    };
    return [...base, ...extraKeys.split(',').filter(Boolean).map((k) => extra[k])];
  }, [u, theme, extraKeys]);

  /** "Show me this moment": scroll to playback, zoom 4× or 16× around the window, highlight lanes, pan the map. */
  const showWindow = (a: number, b: number, chans: string[]) => {
    if (!samples) return;
    const len = Math.max(1, b - a);
    setZoom(len < (samples.length / 16) * 0.6 ? 16 : 4);
    const mid = Math.round((a + b) / 2);
    setPlaying(false);
    setIdx(mid);
    setFocus({ channels: chans, range: [a, b] });
    scroll.current?.scrollTo({ y: Math.max(0, playbackY.current - 12), animated: true });
    const p = samples[mid];
    if (p?.lat != null) post({ type: 'cursor', lat: p.lat, lon: p.lon, heading: p.heading ?? 0, trail: [], follow: true });
  };
  const idxAt = (t: number) => { if (!samples) return 0; let lo = 0, hi = samples.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (samples[m].t < t) lo = m + 1; else hi = m; } return lo; };
  const showMoment = (ins: EngineerInsight) => showWindow(idxAt(ins.startTimeMs), idxAt(ins.endTimeMs), ins.focusChannels);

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
    <ScrollView ref={scroll} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 60 }}>
      <View style={x.top}>
        <Pressable onPress={back} hitSlop={12}><Text style={x.back}>‹ TRIPS</Text></Pressable>
        <Pressable onPress={confirmDelete} hitSlop={12}><Text style={{ color: C.hot, fontFamily: F.label, letterSpacing: 1 }}>DELETE</Text></Pressable>
      </View>
      <View style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text style={x.h1}>{d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).toUpperCase()}</Text>
            <Text style={x.p}>{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {(trip.mode ?? 'daily').toUpperCase()} · <Text style={{ color: pushColor(trip.hardScore) }}>{pushLabel(trip.hardScore)}</Text>{trip.short ? ' · ERRAND' : ''}</Text>
            {trip.weather ? <Text style={[x.p, { color: trip.grip?.lowGrip ? C.accent2 : C.dim, marginTop: 2 }]}>☁ {weatherBadge(trip.weather, u === 'imperial')}{trip.grip?.lowGrip ? ' · LOW GRIP' : ''}</Text>
              : trip.densityAltFt != null ? <Text style={[x.p, { marginTop: 2 }]}>DA {u === 'imperial' ? `${trip.densityAltFt.toLocaleString()} ft` : `${Math.round(trip.densityAltFt * 0.3048).toLocaleString()} m`}</Text> : null}
          </View>
          <PushRing score={trip.hardScore} size={58} />
        </View>
      </View>

      <View style={{ paddingHorizontal: 16 }}><DebriefCard trip={trip} onShowMoment={showMoment} max={3} /></View>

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
                <Text style={x.cardT}>G-FORCE</Text>
                <GCircle size={W * 0.46} gLat={cur.gLat} gLon={cur.gLon} trail={samples.slice(Math.max(0, idx - 40), idx + 1)} peak={trip.maxG} />
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 2 }}>
                  <Text style={x.gRead}><Text style={x.gLbl}>LAT </Text>{cur.gLat.toFixed(2)}</Text>
                  <Text style={x.gRead}><Text style={x.gLbl}>LON </Text>{cur.gLon.toFixed(2)}</Text>
                  <Text style={[x.gRead, { color: heat(cur.gTot / 1.1) }]}>{cur.gTot.toFixed(2)}g</Text>
                </View>
              </View>
              <View style={[x.gcard, { flex: 1, alignItems: 'stretch' }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                  <GearBadge gear={cur.gear} size={54} unknown={trip.source === 'phone' || trip.source === 'watch'} />
                  <View style={{ flex: 1 }}>
                    <Text style={[x.big, { color: cur.rpm > 6500 ? C.hot : C.accent }]}>{Math.round(cur.rpm).toLocaleString()}</Text>
                    <Text style={x.gLbl}>RPM</Text>
                    <Text style={x.big}>{fmt.speed(cur.speed, u).toFixed(0)}</Text>
                    <Text style={x.gLbl}>{fmt.speedUnit(u).toUpperCase()}</Text>
                  </View>
                </View>
                <BarMeter label="THROTTLE" value={cur.throttle} max={100} color={C.good} text={`${cur.throttle.toFixed(0)}%`} />
                <BarMeter label="BOOST" value={Math.max(0, cur.boost)} max={20} color={C.accent2} text={`${fmt.boost(cur.boost, u).toFixed(1)} ${fmt.boostUnit(u)}`} />
                <BarMeter label="BRAKE G" value={Math.max(0, -cur.gLon)} max={1.2} color={C.hot} text={Math.max(0, -cur.gLon).toFixed(2)} />
              </View>
            </View>
          )}
          {nearEvent && <Text style={[x.eventTag, { color: EVENT_COLOR[nearEvent.kind] }]}>● {nearEvent.label}: {pinLabel(nearEvent)}</Text>}

          {/* Pane 3: multi-channel graph */}
          <View onLayout={(e) => { playbackY.current = e.nativeEvent.layout.y; }} />
          <SectionTitle>PLAYBACK · {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, '0')}</SectionTitle>
          {focus && (
            <Pressable onPress={() => setFocus(null)} style={{ alignSelf: 'flex-start', marginBottom: 6 }}>
              <Text style={{ color: C.accent, fontFamily: F.label, fontSize: 11, letterSpacing: 1 }}>FOCUSED: {focus.channels.join(' · ').toUpperCase()}   ✕ CLEAR</Text>
            </Pressable>
          )}
          <MultiChart samples={samples} channels={channels} from={from} to={to} idx={idx} width={W} onSeek={seek} highlight={focus?.channels} range={focus?.range}
            events={[...trip.events.map((e) => ({ idx: e.idx, color: EVENT_COLOR[e.kind] })), ...linkMarks.map((m) => ({ idx: m.idx, toIdx: m.toIdx, color: m.color, strong: true }))]} />
          {linkMarks.length > 0 && <Text style={{ color: C.dim, fontSize: 11, marginTop: 4 }}>⚡ {linkMarks.length} OBD-II link marker{linkMarks.length > 1 ? 's' : ''}: {linkMarks.slice(0, 3).map((m) => m.label).join(' · ')}{linkMarks.length > 3 ? ' …' : ''}</Text>}
          <View style={x.controls}>
            <Pressable onPress={() => jump(-1)} style={x.ctl}><Icon name="back" size={16} color={C.text} /></Pressable>
            <Pressable onPress={() => { if (idx >= samples.length - 1) setIdx(0); setPlaying(!playing); }} style={[x.ctl, x.play]}>
              <Icon name={playing ? 'pause' : 'play'} size={20} color="#000" />
            </Pressable>
            <Pressable onPress={() => jump(1)} style={x.ctl}><Icon name="fwd" size={16} color={C.text} /></Pressable>
            <View style={{ flex: 1 }} />
            {RATES.map((r) => (
              <Pressable key={r} onPress={() => setRate(r)} style={[x.rate, rate === r && { borderColor: C.accent }]}>
                <Text style={[x.rateT, rate === r && { color: C.accent }]}>{r}×</Text>
              </Pressable>
            ))}
          </View>
          <View style={[x.controls, { marginTop: 8 }]}>
            <Text style={{ color: C.dim, fontSize: 11, fontFamily: F.label, letterSpacing: 1.5 }}>ZOOM</Text>
            {ZOOMS.map((z) => (
              <Pressable key={z} onPress={() => setZoom(z)} style={[x.rate, zoom === z && { borderColor: C.accent }]}>
                <Text style={[x.rateT, zoom === z && { color: C.accent }]}>{z === 1 ? 'All' : `${z}×`}</Text>
              </Pressable>
            ))}
            <Text style={{ color: C.faint, fontSize: 10, fontFamily: F.label, flex: 1, textAlign: 'right' }}>Skip buttons jump between peaks</Text>
          </View>

          <View style={{ marginTop: 14 }}><Chips value={tab} options={TABS} onChange={(t) => setTab(t)} /></View>
          {tab === 'driving' && <>
          <SectionTitle>TRIP</SectionTitle>
          <View style={x.grid}>
            <Tile style={x.cell} icon="dist" label="Distance" value={fmt.dist(trip.distanceKm, u).toFixed(1)} unit={fmt.distUnit(u)} />
            <Tile style={x.cell} icon="time" label="Duration" value={String(Math.round(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 60000))} unit="min" />
            <Tile style={x.cell} icon="speed" label="Avg speed" value={fmt.speed(trip.avgSpeed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
            <Tile style={x.cell} icon="speed" label="Top speed" value={fmt.speed(trip.maxSpeed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
            <Tile style={x.cell} icon="elev" label="Climb" value={fmt.elev(trip.elevGainM, u).toFixed(0)} unit={fmt.elevUnit(u)} />
            <Tile style={x.cell} icon="elev" label="Descent" value={fmt.elev(trip.elevLossM, u).toFixed(0)} unit={fmt.elevUnit(u)} />
          </View>
          <SectionTitle>PUSH</SectionTitle>
          <View style={x.grid}>
            <Tile style={x.cell} icon="boost" label="In boost" value={trip.pctBoost.toFixed(0)} unit="% time" />
            <Pressable style={x.cell} onPress={() => setHist('throttle')}><Tile style={{ flex: 1 }} icon="peak" label=">75% throttle ›" value={trip.pctWot.toFixed(0)} unit="% time" /></Pressable>
            <Pressable style={x.cell} onPress={() => setHist('boost')}><Tile style={{ flex: 1 }} icon="boost" label="Peak boost ›" value={fmt.boost(trip.maxBoost, u).toFixed(1)} unit={fmt.boostUnit(u)} /></Pressable>
            <Pressable style={x.cell} onPress={() => setHist('rpm')}><Tile style={{ flex: 1 }} icon="rpm" label="Max RPM ›" value={Math.round(trip.maxRpm).toLocaleString()} /></Pressable>
            <Tile style={x.cell} icon="g" label="Max lateral" value={trip.maxLatG.toFixed(2)} unit="g" />
            <Tile style={x.cell} icon="g" label="Hardest brake" value={trip.maxBrakeG.toFixed(2)} unit="g" />
          </View>
          {trip.runs.length > 0 && <SectionTitle>ACCELERATION RUNS</SectionTitle>}
          {trip.runs.map((r) => (
            <Pressable key={r.kind} onPress={() => seek(Math.max(0, samples.findIndex((s) => s.t >= r.t)))} style={x.runRow}>
              <Text style={x.runKind}>{r.kind}</Text>
              <Text style={x.runSlope}>{r.slopePct == null ? 'slope ?' : `${r.slopePct > 0 ? '+' : ''}${r.slopePct.toFixed(1)}% slope`}</Text>
              <Text style={x.runTime}>{r.seconds.toFixed(2)}s{r.trapKmh ? ` @ ${fmt.speed(r.trapKmh, u).toFixed(0)}` : ''}{trip.densityAltFt != null ? <Text style={{ color: C.faint, fontSize: 10 }}>{`  DA ${u === 'imperial' ? trip.densityAltFt.toLocaleString() + ' ft' : Math.round(trip.densityAltFt * 0.3048) + ' m'}`}</Text> : null}</Text>
            </Pressable>
          ))}
          {trip.shifts && trip.shifts.length > 0 && (() => {
            const sh = trip.shifts!, n = (q: string) => sh.filter((e) => e.quality === q).length;
            return (
              <>
                <SectionTitle>SHIFTS · {sh.length}</SectionTitle>
                <View style={x.shiftBar}>
                  {(['smooth', 'ok', 'rough'] as const).map((q) => n(q) > 0 && <View key={q} style={{ flex: n(q), backgroundColor: Q[q] }} />)}
                </View>
                <Text style={x.shiftSum}><Text style={{ color: Q.smooth }}>{n('smooth')} smooth</Text> · <Text style={{ color: Q.ok }}>{n('ok')} ok</Text> · <Text style={{ color: Q.rough }}>{n('rough')} rough</Text></Text>
              </>
            );
          })()}
          {trip.merged?.driverKinematics.handTime && <Text style={x.shiftSum}>✋ Right hand: shifter {trip.merged.driverKinematics.handTime.shifterSec} s ({trip.merged.driverKinematics.handTime.shifterPct}%) · wheel {trip.merged.driverKinematics.handTime.wheelSec} s ({trip.merged.driverKinematics.handTime.wheelPct}%) while moving</Text>}
          {wrist.length > 0 && <Text style={x.shiftSum}>✋ Wrist: {wrist.length} throws · avg {Math.round(wrist.reduce((a, e) => a + (e.ms ?? 0), 0) / wrist.length)} ms · smoothness {Math.round(wrist.reduce((a, e) => a + (e.score ?? 0), 0) / wrist.length)}%</Text>}
          {trip.corners && trip.corners.length > 0 && <Text style={x.shiftSum}>{trip.corners.length} corners detected.</Text>}
          <Button title={`ANALYZE SHIFTS & CORNERS ›${disagree.length ? `  (${disagree.length} to review)` : ''}`} kind="ghost" onPress={() => setTab('analyze')} style={{ marginTop: 12 }} />
          </>}

          {tab === 'engine' && <>
          <SectionTitle>VR30DDTT THERMAL PEAKS · TAP FOR TIME IN RANGE</SectionTitle>
          <View style={x.thermal}>
            <Therm onPress={() => setHist('oil')} l="OIL" v={T(trip.maxOil)} unit={fmt.tempUnit(u)} c={trip.maxOil == null ? C.faint : trip.maxOil > 130 ? C.hot : trip.maxOil > 115 ? C.accent : C.good} f={(trip.maxOil ?? 0) / 150} />
            <Therm onPress={() => setHist('coolant')} l="COOLANT" v={T(trip.maxCoolant)} unit={fmt.tempUnit(u)} c={trip.maxCoolant == null ? C.faint : trip.maxCoolant > 108 ? C.hot : trip.maxCoolant > 100 ? C.accent : C.good} f={(trip.maxCoolant ?? 0) / 120} />
            <Therm onPress={() => setHist('cat')} l="CHARGE AIR" v={T(trip.maxCat)} unit={fmt.tempUnit(u)} c={trip.maxCat == null ? C.faint : trip.maxCat > 55 ? C.hot : trip.maxCat > 45 ? C.accent : C.accent2} f={(trip.maxCat ?? 0) / 70} />
          </View>
          {trip.health && (
            <>
              <SectionTitle>ENGINE HEALTH</SectionTitle>
              <View style={x.grid}>
                <Tile style={x.cell} icon="boost" label="Knock events" value={String(trip.health.knockEvents)} color={trip.health.knockEvents ? C.violet : C.good} sub={trip.health.maxKnock >= 2 ? `WORST -${trip.health.maxKnock.toFixed(1)}°` : 'NO RETARD'} />
                <Tile style={x.cell} icon="temp" label="Intercooler min" value={trip.health.minIcEff != null ? trip.health.minIcEff.toFixed(0) : '--'} unit="%" />
                <Tile style={x.cell} icon="temp" label="Heat soak" value={String(trip.health.heatSoakSec)} unit="s" color={trip.health.heatSoakSec > 0 ? C.accent : undefined} />
                <Tile style={x.cell} icon="peak" label="Max WGDC" value={trip.health.maxWgdc != null ? trip.health.maxWgdc.toFixed(0) : '--'} unit="%" />
                <Tile style={x.cell} icon="g" label="Launch slip" value={trip.health.maxSlip != null ? trip.health.maxSlip.toFixed(0) : '--'} unit="%" />
              </View>
            </>
          )}
          <DynoCard trip={trip} width={width - 32} />
          </>}

          {tab === 'analyze' && <>
          <Pressable onPress={() => setTab('driving')} hitSlop={8}><Text style={[x.back, { marginTop: 12 }]}>‹ BACK TO SUMMARY</Text></Pressable>
          {trip.merged?.driverKinematics.handTime && (() => {
            const h = trip.merged!.driverKinematics.handTime!;
            return (
              <>
                <SectionTitle>RIGHT HAND · SHIFTER vs WHEEL</SectionTitle>
                <BarMeter label="On the shifter" value={h.shifterPct} max={100} color={C.accent} text={`${h.shifterSec} s · ${h.shifterPct}%`} />
                <BarMeter label="On the wheel" value={h.wheelPct} max={100} color={C.accent2} text={`${h.wheelSec} s · ${h.wheelPct}%`} />
                <Text style={x.fine}>From the watch's gate calibration while the car was moving; the rest ({h.otherSec} s) was neither. Resting a hand on the shifter can load the shift forks and keeps a hand off the wheel. Accuracy depends on the calibration confidence shown on the watch.</Text>
              </>
            );
          })()}
          {disagree.length > 0 && (
            <>
              <SectionTitle>WRIST vs OBD-II · REVIEW {disagree.length}</SectionTitle>
              <Text style={x.fine}>Where the watch's wrist sensor and the engine rpm disagree about a shift. Confirm or dismiss each one; your answers are saved and used to tune the wrist thresholds.</Text>
              {disagree.map((g) => (
                <View key={g.kind + g.t} style={x.runRow}>
                  <Pressable onPress={() => seek(g.idx)} style={{ flex: 1 }}>
                    <Text style={x.runKind}>{g.kind === 'wristOnly' ? `Wrist throw (${g.ms ?? '--'} ms), no gear change in rpm` : `${g.label}: rpm shows a shift, wrist didn't`}</Text>
                    <Text style={x.runSlope}>{fmtT(g.t - samples[0].t)}{g.review ? ` · ${g.review}` : ''}</Text>
                  </Pressable>
                  <Text onPress={() => review(g, 'confirmed')} style={[x.tag, g.review === 'confirmed' && { color: C.good, borderColor: C.good }]}>REAL SHIFT</Text>
                  <Text onPress={() => review(g, 'dismissed')} style={[x.tag, g.review === 'dismissed' && { color: C.hot, borderColor: C.hot }]}>NOT A SHIFT</Text>
                </View>
              ))}
            </>
          )}
          {trip.shifts && trip.shifts.length > 0 && (() => {
            const sh = trip.shifts!, n = (q: string) => sh.filter((e) => e.quality === q).length, slips = sh.filter((e) => e.slip).length;
            return (
              <>
                <SectionTitle>SHIFTS · {sh.length}</SectionTitle>
                <View style={x.shiftBar}>
                  {(['smooth', 'ok', 'rough'] as const).map((q) => n(q) > 0 && <View key={q} style={{ flex: n(q), backgroundColor: Q[q] }} />)}
                </View>
                <Text style={x.shiftSum}>
                  <Text style={{ color: Q.smooth }}>{n('smooth')} smooth</Text> · <Text style={{ color: Q.ok }}>{n('ok')} ok</Text> · <Text style={{ color: Q.rough }}>{n('rough')} rough</Text>{slips ? ` · ${slips} clutch slip` : ''}
                </Text>
                <Text style={x.shiftSum}>Downshifts are marked S-Mode assisted or manual only when the car's S-Mode code is mapped (S-Mode can stay on between drives and switch itself off); otherwise "S-Mode unknown".</Text>
                {sh.map((e, i) => (
                  <Pressable key={i} onPress={() => seek(e.idx)} style={x.runRow}>
                    <Text style={x.runKind}>{e.from} → {e.to} {e.to < e.from ? 'downshift' : 'upshift'}</Text>
                    <Text style={x.runSlope}>{e.slip ? 'clutch slip' : `${e.mismatchPct.toFixed(0)}% rpm gap`}{e.ms ? ` · ${e.ms} ms` : ''}{e.to < e.from ? ` · ${e.assist === 'smode' ? 'S-Mode assisted' : e.assist === 'manual' ? 'manual blip' : 'S-Mode unknown'}` : ''}</Text>
                    <Text style={[x.runTime, { color: Q[e.quality] }]}>{fmtT(samples[e.idx]?.t - samples[0].t)}</Text>
                  </Pressable>
                ))}
              </>
            );
          })()}
          {trip.corners && trip.corners.length > 0 && (
            <>
              <SectionTitle>CORNERS · {trip.corners.length}</SectionTitle>
              <View style={x.cornerHead}>
                <Text style={[x.cH, { width: 34 }]}>#</Text>
                <Text style={x.cH}>ENTRY</Text><Text style={x.cH}>APEX</Text><Text style={x.cH}>EXIT</Text><Text style={x.cH}>APEX G</Text><Text style={x.cH}>THR</Text>
              </View>
              {trip.corners.map((c, i) => {
                const b = best[i], delta = b ? fmt.speed(c.apexKmh - b.apexKmh, u) : null;
                return (
                  <Pressable key={c.n} onPress={() => seek(c.apexIdx)} style={x.cornerRow}>
                    <Text style={[x.cN, { width: 34 }]}>{c.n}{c.dir}</Text>
                    <Text style={x.cV}>{fmt.speed(c.entryKmh, u).toFixed(0)}</Text>
                    <Text style={[x.cV, { color: C.accent }]}>{fmt.speed(c.apexKmh, u).toFixed(0)}{delta != null && Math.abs(delta) >= 1 ? <Text style={{ color: delta >= 0 ? C.good : C.hot, fontSize: 9 }}> {delta > 0 ? '+' : ''}{delta.toFixed(0)}</Text> : null}</Text>
                    <Text style={x.cV}>{fmt.speed(c.exitKmh, u).toFixed(0)}</Text>
                    <Text style={[x.cV, { color: C.accent2 }]}>{c.apexG.toFixed(2)}</Text>
                    <Text style={[x.cV, { color: C.good }]}>{c.apexThrottle.toFixed(0)}%</Text>
                  </Pressable>
                );
              })}
              <Text style={x.fine}>Speeds in {fmt.speedUnit(u)}. Green or red next to the apex speed compares with your best at the same bend on other trips. Tap a row to jump there.</Text>
            </>
          )}
          </>}

          {tab === 'data' && <>
          <SectionTitle>RECORDING</SectionTitle>
          <Text style={x.shiftSum}>Recorded by {trip.source === 'sim' ? 'the demo drive (simulated)' : trip.source === 'phone' ? 'phone sensors only (no OBD-II)' : trip.source === 'watch' ? 'the watch alone (GPS + heart rate)' : 'OBD-II + phone'} · {trip.samples.toLocaleString()} frames</Text>
          <Text style={x.shiftSum}>Started: {REASON[trip.startReason ?? ''] ?? 'not recorded (older trip)'} · Ended: {REASON[trip.endReason ?? ''] ?? 'not recorded (older trip)'}</Text>
          {trip.source === 'obd' && <Text style={x.shiftSum}>Battery: key-on resting {trip.restingV != null ? `${trip.restingV.toFixed(2)} V` : '-- (not measured this connect)'} · crank minimum {trip.crankMinV != null ? `${trip.crankMinV.toFixed(2)} V` : '-- (adapter connected after the engine started)'} · charging {trip.chargeV != null ? `${trip.chargeV.toFixed(2)} V` : '--'}</Text>}
          <Text style={x.shiftSum}>{linkMarks.length ? `⚡ ${linkMarks.length} OBD-II link marker${linkMarks.length > 1 ? 's' : ''}:` : 'No OBD-II dropouts in this trip.'}</Text>
          {linkMarks.map((m, i) => (
            <Pressable key={i} onPress={() => seek(m.idx)} style={x.runRow}>
              <Text style={[x.runKind, { color: m.color }]}>{m.label}</Text>
              <Text style={x.runTime}>{fmtT(m.t - samples[0].t)}</Text>
            </Pressable>
          ))}
          <SectionTitle>EXPORT</SectionTitle>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="CSV" kind="ghost" onPress={() => exportCsv(trip)} style={{ flex: 1 }} />
            <Button title="GPX" kind="ghost" onPress={() => exportGpx(trip)} style={{ flex: 1 }} />
          </View>
          </>}
        </View>
      )}
      {samples && <TimeInRange samples={samples} metric={hist} onClose={() => setHist(null)} onJump={(a, b, f) => showWindow(a, b, [f, 'rpm', 'throttle'].filter((k, i, arr) => arr.indexOf(k) === i))} />}
    </ScrollView>
  );
}

function Therm({ l, v, unit, c, f, onPress }: { l: string; v: string; unit: string; c: string; f: number; onPress?: () => void }) {
  const x = useS();
  return (
    <Pressable style={{ flex: 1 }} onPress={onPress}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Icon name="temp" size={11} color={c} /><Text style={x.gLbl}>{l}</Text></View>
      <Text style={[x.big, { color: c, marginTop: 2 }]}>{v}<Text style={x.gLbl}> {unit}</Text></Text>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: C.panel2, marginTop: 4 }}>
        <View style={{ width: `${Math.max(0, Math.min(1, f)) * 100}%`, height: 4, borderRadius: 2, backgroundColor: c, shadowColor: c, shadowOpacity: 0.9, shadowRadius: 6 }} />
      </View>
    </Pressable>
  );
}

const glass = { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)' } as const;
const useS = themed(() => StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', padding: 16, paddingBottom: 6 },
  back: { color: C.accent, fontSize: 14, fontFamily: F.head, letterSpacing: 1.5 },
  h1: { color: C.text, fontSize: 22, fontFamily: F.head, letterSpacing: 1 },
  p: { color: C.dim, fontSize: 12, fontFamily: F.label, letterSpacing: 1, marginTop: 2 },
  map: { ...glass, height: 300, marginTop: 10, marginHorizontal: 16, overflow: 'hidden' },
  noMap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.panel },
  legend: { position: 'absolute', left: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(17,22,30,0.85)', borderWidth: 1, borderColor: C.line, padding: 6, borderRadius: 999 },
  legendT: { color: C.dim, fontSize: 8, fontFamily: F.label, letterSpacing: 1 },
  legendSw: { width: 14, height: 5, borderRadius: 2 },
  gcard: { ...glass, alignItems: 'center', justifyContent: 'center', padding: 10 },
  cardT: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2, alignSelf: 'flex-start' },
  gRead: { color: C.text, fontSize: 11, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  gLbl: { color: C.dim, fontSize: 8.5, fontFamily: F.label, letterSpacing: 1.2 },
  big: { color: C.text, fontSize: 20, fontFamily: F.mono, fontVariant: ['tabular-nums'], lineHeight: 22 },
  eventTag: { fontFamily: F.label, letterSpacing: 0.5, marginTop: 8 },
  controls: { flexDirection: 'row', gap: 6, marginTop: 10, alignItems: 'center' },
  ctl: { ...glass, width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  play: { backgroundColor: C.accent, borderColor: C.accent, width: 54, shadowColor: C.accent, shadowOpacity: 0.8, shadowRadius: 12, elevation: 8 },
  rate: { paddingHorizontal: 9, height: 34, borderRadius: 10, borderWidth: 1, borderColor: C.line, justifyContent: 'center' },
  rateT: { color: C.dim, fontFamily: F.mono, fontSize: 11 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cell: { width: '31.5%' },
  thermal: { ...glass, flexDirection: 'row', gap: 14, padding: 12 },
  shiftBar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: C.panel2 },
  shiftSum: { color: C.dim, fontFamily: F.label, fontSize: 12, marginTop: 6 },
  cornerHead: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: C.line },
  cH: { flex: 1, color: C.dim, fontFamily: F.label, fontSize: 9, letterSpacing: 1 },
  cornerRow: { flexDirection: 'row', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line, alignItems: 'center' },
  cN: { color: C.accent2, fontFamily: F.mono, fontSize: 12 },
  cV: { flex: 1, color: C.text, fontFamily: F.mono, fontSize: 13, fontVariant: ['tabular-nums'] },
  fine: { color: C.faint, fontFamily: F.label, fontSize: 10, marginTop: 8 },
  runRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  runKind: { color: C.text, fontFamily: F.label, letterSpacing: 0.5, flex: 1 },
  runSlope: { color: C.dim, fontSize: 11, fontFamily: F.monoMed, width: 96 },
  runTime: { color: C.accent, fontFamily: F.mono, fontSize: 15, fontVariant: ['tabular-nums'] },
  tag: { color: C.dim, fontFamily: F.label, fontSize: 9, letterSpacing: 1, borderWidth: 1, borderColor: C.line, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 4, marginLeft: 6 },
}));
