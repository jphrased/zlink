import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ArcGauge, Button, GCircle, Tile } from '../ui/components';
import { C } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { useEngine } from './useEngine';

export function StatusPill() {
  const st = useEngine();
  const color = st.status === 'live' ? C.good : st.status === 'error' ? C.hot : st.status === 'connecting' ? C.accent : C.faint;
  const label = st.status === 'live' ? `LIVE · ${st.source}` : st.status === 'connecting' ? 'CONNECTING' : st.status === 'error' ? 'ERROR' : 'OFFLINE';
  return (
    <View style={[d.pill, { borderColor: color }]}>
      <View style={[d.dot, { backgroundColor: color }]} />
      <Text style={[d.pillText, { color }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

function RecButton() {
  const st = useEngine();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  if (st.status !== 'live') return null;
  const secs = st.tripStartedAt ? Math.floor((Date.now() - st.tripStartedAt) / 1000) : 0;
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  return (
    <Pressable onPress={() => (st.recording ? engine.stopTrip(true) : engine.startTrip())} style={[d.rec, st.recording && { borderColor: C.hot }]}>
      <View style={[d.recDot, st.recording ? { backgroundColor: C.hot } : { backgroundColor: 'transparent', borderWidth: 2, borderColor: C.dim }]} />
      <Text style={[d.recText, st.recording && { color: C.hot }]}>{st.recording ? mmss : 'REC'}</Text>
    </Pressable>
  );
}

export function Dashboard({ goGarage }: { goGarage: () => void }) {
  const st = useEngine();
  const u = useUnits();
  const { width } = useWindowDimensions();
  const s = st.sample;
  const v = s?.v ?? {};
  const W = Math.min(width, 520);
  const speed = s ? fmt.speed(s.speed, u) : 0;
  const boost = s ? fmt.boost(s.boost, u) : 0;
  const trail = st.history.slice(-25).map((h) => ({ gLat: h.gLat, gLon: h.gLon }));
  const t = (key: string, conv: (x: number) => number, dp = 0) => (v[key] != null ? conv(v[key]).toFixed(dp) : '--');

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40, alignItems: 'center' }}>
      <View style={[d.header, { width: W - 32 }]}>
        <Text style={d.brand}>Z<Text style={{ color: C.accent }}>LINK</Text></Text>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexShrink: 1 }}>
          <RecButton />
          <StatusPill />
        </View>
      </View>

      <ArcGauge size={W - 32} value={s?.rpm ?? 0} min={0} max={8000} redline={7000} ticks={8} tickLabel={(x) => String(x / 1000)} thickness={18}>
        <Text style={d.speed}>{Math.round(speed)}</Text>
        <Text style={d.speedUnit}>{fmt.speedUnit(u).toUpperCase()}</Text>
        <Text style={d.rpm}>{Math.round(s?.rpm ?? 0).toLocaleString()} <Text style={{ color: C.dim, fontSize: 12 }}>RPM</Text></Text>
        <View style={d.throttleBar}>
          <View style={[d.throttleFill, { width: `${s?.throttle ?? 0}%` }]} />
        </View>
        <Text style={d.throttleLabel}>THROTTLE {Math.round(s?.throttle ?? 0)}%</Text>
      </ArcGauge>

      {st.status !== 'live' && (
        <View style={[d.cta, { width: W - 32 }]}>
          <Text style={d.ctaTitle}>{st.status === 'connecting' ? st.message : st.status === 'error' ? st.message : 'Not connected'}</Text>
          {st.status !== 'connecting' && <Button title="CONNECT TO YOUR Z" onPress={goGarage} style={{ marginTop: 12, alignSelf: 'stretch' }} />}
        </View>
      )}

      <View style={[d.row, { width: W - 32 }]}>
        <View style={d.card}>
          <Text style={d.cardLabel}>BOOST</Text>
          <ArcGauge size={(W - 32 - 12) / 2 - 24} value={boost} min={u === 'imperial' ? -15 : -1} max={u === 'imperial' ? 20 : 1.4} ticks={0} color={C.accent2} thickness={10}>
            <Text style={d.mid}>{boost.toFixed(u === 'imperial' ? 1 : 2)}</Text>
            <Text style={d.midUnit}>{fmt.boostUnit(u)}</Text>
          </ArcGauge>
        </View>
        <View style={d.card}>
          <Text style={d.cardLabel}>G-FORCE</Text>
          <GCircle size={(W - 32 - 12) / 2 - 24} gLat={s?.gLat ?? 0} gLon={s?.gLon ?? 0} trail={trail} />
          <Text style={d.gText}>{(s?.gTot ?? 0).toFixed(2)} g</Text>
        </View>
      </View>

      <View style={[d.grid, { width: W - 32 }]}>
        <Tile style={d.cell} label="Coolant" value={t('coolant', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={(v.coolant ?? 0) > 110} />
        <Tile style={d.cell} label="Oil" value={t('oil', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={(v.oil ?? 0) > 130} />
        <Tile style={d.cell} label="Intake" value={t('iat', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} />
        <Tile style={d.cell} label="Load" value={t('load', (x) => x)} unit="%" />
        <Tile style={d.cell} label="Battery" value={t('voltage', (x) => x, 1)} unit="V" warn={v.voltage != null && v.voltage < 12} />
        <Tile style={d.cell} label="Fuel" value={t('fuel', (x) => x)} unit="%" />
        <Tile style={d.cell} label="Timing" value={t('timing', (x) => x, 1)} unit="°" />
        <Tile style={d.cell} label="Airflow" value={t('maf', (x) => x)} unit="g/s" />
        <Tile style={d.cell} label="Push" value={s ? Math.round(s.intensity * 100).toString() : '--'} unit="%" color={C.accent} />
      </View>
      <Text style={d.note}>Oil temp shows "--" if the car doesn't share it over standard OBD.</Text>
    </ScrollView>
  );
}

const d = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  brand: { color: C.text, fontSize: 22, fontWeight: '900', letterSpacing: 4, fontStyle: 'italic' },
  pill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, gap: 6, flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontSize: 11, fontWeight: '800', letterSpacing: 1, flexShrink: 1 },
  rec: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recText: { color: C.dim, fontWeight: '800', fontSize: 11, letterSpacing: 1, fontVariant: ['tabular-nums'] },
  speed: { color: C.text, fontSize: 96, fontWeight: '800', fontVariant: ['tabular-nums'], lineHeight: 104, letterSpacing: -3 },
  speedUnit: { color: C.dim, fontSize: 13, fontWeight: '800', letterSpacing: 3, marginTop: -6 },
  rpm: { color: C.accent, fontSize: 20, fontWeight: '800', marginTop: 10, fontVariant: ['tabular-nums'] },
  throttleBar: { width: 120, height: 4, backgroundColor: C.panel2, borderRadius: 2, marginTop: 12, overflow: 'hidden' },
  throttleFill: { height: 4, backgroundColor: C.good },
  throttleLabel: { color: C.faint, fontSize: 9, fontWeight: '800', letterSpacing: 1.5, marginTop: 5 },
  cta: { backgroundColor: C.panel, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: C.line, marginTop: -10, marginBottom: 6 },
  ctaTitle: { color: C.text, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  row: { flexDirection: 'row', gap: 12, marginTop: 4 },
  card: { flex: 1, backgroundColor: C.panel, borderRadius: 18, padding: 12, borderWidth: 1, borderColor: C.line, alignItems: 'center' },
  cardLabel: { color: C.dim, fontSize: 10, fontWeight: '800', letterSpacing: 1.5, alignSelf: 'flex-start', marginBottom: 4 },
  mid: { color: C.text, fontSize: 28, fontWeight: '800', fontVariant: ['tabular-nums'] },
  midUnit: { color: C.dim, fontSize: 11, fontWeight: '700' },
  gText: { color: C.text, fontWeight: '800', fontSize: 16, marginTop: 6, fontVariant: ['tabular-nums'] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  cell: { width: '31.5%' },
  note: { color: C.faint, fontSize: 11, marginTop: 14, textAlign: 'center' },
});
