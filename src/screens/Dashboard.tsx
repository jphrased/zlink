import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ArcGauge, Button, Chips, GCircle, GearBadge, SectionTitle, ShiftLights, Tile } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { DriveMode, setSettings, useSettings } from '../telemetry/settings';
import { REDLINE } from '../telemetry/simModel';
import { useEngine } from './useEngine';

const MODES: { key: DriveMode; label: string }[] = [
  { key: 'daily', label: 'Daily' }, { key: 'backroad', label: 'Backroad' }, { key: 'circuit', label: 'Circuit' }, { key: 'drag', label: 'Drag' },
];

export function StatusPill() {
  const st = useEngine();
  const d = useS();
  const color = st.status === 'live' ? C.good : st.status === 'error' ? C.hot : st.status === 'connecting' ? C.accent : C.faint;
  const label = st.status === 'live' ? `LIVE · ${st.hz ? `${st.hz.toFixed(0)} Hz` : st.source}` : st.status === 'connecting' ? 'CONNECTING' : st.status === 'error' ? 'ERROR' : 'OFFLINE';
  return (
    <View style={[d.pill, { borderColor: color }]}>
      <View style={[d.dot, { backgroundColor: color }]} />
      <Text style={[d.pillText, { color }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

function RecButton() {
  const st = useEngine();
  const d = useS();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  if (st.status !== 'live') return null;
  const secs = st.tripStartedAt ? Math.floor((Date.now() - st.tripStartedAt) / 1000) : 0;
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  return (
    <Pressable onPress={() => (st.recording ? engine.stopTrip(true) : engine.startTrip())} style={[d.rec, st.recording && { borderColor: C.hot, backgroundColor: 'rgba(255,42,60,0.12)', shadowColor: C.hot, shadowOpacity: 0.8, shadowRadius: 10, elevation: 6 }]}>
      <View style={[d.recDot, st.recording ? { backgroundColor: C.hot, shadowColor: C.hot, shadowOpacity: 1, shadowRadius: 6 } : { backgroundColor: 'transparent', borderWidth: 2, borderColor: C.dim }]} />
      <Text style={[d.recText, st.recording && { color: C.hot }]}>{st.recording ? mmss : 'REC'}</Text>
    </Pressable>
  );
}

export function Dashboard({ goGarage }: { goGarage: () => void }) {
  const st = useEngine();
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const { width } = useWindowDimensions();
  const s = st.sample;
  const v = s?.v ?? {};
  const pk = st.peaks;
  const W = Math.min(width, 520);
  const speed = s ? fmt.speed(s.speed, u) : 0;
  const boost = s ? fmt.boost(s.boost, u) : 0;
  const trail = st.history.slice(-30).map((h) => ({ gLat: h.gLat, gLon: h.gLon }));
  const t = (key: string, conv: (x: number) => number, dp = 0) => (v[key] != null ? conv(v[key]).toFixed(dp) : '--');
  const pkT = (key: string, conv: (x: number) => number) => (pk[key] != null ? `PEAK ${conv(pk[key]).toFixed(0)}` : undefined);

  // Thermal guardrails
  const oil = v.oil, cool = v.coolant, cat = v.iat;
  const oilState = oil == null ? null : oil < set.oilWarmC ? 'cold' : oil > set.oilHotC ? 'hot' : 'ok';
  const catHot = cat != null && cat > set.catHotC;
  const alerts: { text: string; color: string }[] = [];
  if (oilState === 'cold') alerts.push({ text: `Oil still warming up (${fmt.temp(oil!, u).toFixed(0)}${fmt.tempUnit(u)}). Go easy until ${fmt.temp(set.oilWarmC, u).toFixed(0)}${fmt.tempUnit(u)}.`, color: C.cold });
  if (oilState === 'hot') alerts.push({ text: 'Oil temperature high. Back off and let it cool.', color: C.hot });
  if (cool != null && cool > set.coolantHotC) alerts.push({ text: 'Coolant temperature high.', color: C.hot });
  if (catHot) alerts.push({ text: 'Intake air heat soak: power will drop until it cools.', color: C.warn });
  const mode = (m: DriveMode) => { setSettings({ driveMode: m }); engine.setSimDrag(m === 'drag'); };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 14, paddingBottom: 40, alignItems: 'center' }}>
      <View style={{ width: W - 28 }}>
        <ShiftLights rpm={s?.rpm ?? 0} shift={REDLINE - 300} />
        <View style={[d.header]}>
          <Text style={d.brand}>Z<Text style={{ color: C.accent }}>LINK</Text></Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexShrink: 1 }}>
            <RecButton />
            <StatusPill />
          </View>
        </View>
        <Chips value={set.driveMode} options={MODES} onChange={mode} />
      </View>

      <Pressable onLongPress={() => engine.resetPeaks()}>
        <ArcGauge size={W - 28} value={s?.rpm ?? 0} min={0} max={8000} redline={REDLINE} ticks={8} tickLabel={(x) => String(x / 1000)} thickness={18} peak={pk.rpm}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
            <Text style={d.speed}>{Math.round(speed)}</Text>
          </View>
          <Text style={d.speedUnit}>{fmt.speedUnit(u).toUpperCase()}</Text>
          <View style={{ marginTop: 8 }}><GearBadge gear={s?.gear} size={50} /></View>
          <Text style={d.rpm}>{Math.round(s?.rpm ?? 0).toLocaleString()} <Text style={{ color: C.dim, fontSize: 11, fontFamily: F.label }}>RPM</Text></Text>
          <View style={d.throttleBar}><View style={[d.throttleFill, { width: `${s?.throttle ?? 0}%` }]} /></View>
        </ArcGauge>
      </Pressable>

      {st.status !== 'live' && (
        <View style={[d.cta, { width: W - 28 }]}>
          <Text style={d.ctaTitle}>{st.status === 'connecting' || st.status === 'error' ? st.message : 'Not connected'}</Text>
          {st.status !== 'connecting' && <Button title="CONNECT TO YOUR Z" onPress={goGarage} style={{ marginTop: 12, alignSelf: 'stretch' }} />}
        </View>
      )}

      {alerts.map((a, i) => (
        <View key={i} style={[d.alert, { width: W - 28, borderColor: a.color }]}><Text style={{ color: a.color, fontFamily: F.label }}>{a.text}</Text></View>
      ))}

      {set.driveMode === 'drag' ? <DragPanel width={W - 28} /> : (
        <>
          <View style={[d.row, { width: W - 28 }]}>
            <View style={d.card}>
              <Text style={d.cardLabel}>BOOST</Text>
              <ArcGauge size={(W - 28 - 12) / 2 - 24} value={boost} min={u === 'imperial' ? -15 : -1} max={u === 'imperial' ? 20 : 1.4} ticks={0} color={C.accent2} thickness={10} peak={pk.boost != null ? fmt.boost(pk.boost, u) : undefined}>
                <Text style={d.mid}>{boost.toFixed(u === 'imperial' ? 1 : 2)}</Text>
                <Text style={d.midUnit}>{fmt.boostUnit(u)}{boost < 0 ? ' vac' : ''}</Text>
              </ArcGauge>
            </View>
            <View style={d.card}>
              <Text style={d.cardLabel}>G-FORCE</Text>
              <GCircle size={(W - 28 - 12) / 2 - 24} gLat={s?.gLat ?? 0} gLon={s?.gLon ?? 0} trail={trail} peak={pk.gTot} />
              <Text style={d.gText}>{(s?.gTot ?? 0).toFixed(2)} g</Text>
              <Text style={d.gSub}>{(s?.gLat ?? 0) >= 0 ? 'R' : 'L'} {Math.abs(s?.gLat ?? 0).toFixed(2)} · {(s?.gLon ?? 0) >= 0 ? 'ACC' : 'BRK'} {Math.abs(s?.gLon ?? 0).toFixed(2)}</Text>
            </View>
          </View>

          <View style={[d.grid, { width: W - 28 }]}>
            <Tile style={d.cell} icon="temp" label="Oil" value={t('oil', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={oilState === 'hot'}
              color={oilState === 'cold' ? C.cold : undefined} sub={oilState === 'cold' ? 'WARMING' : pkT('oil', (x) => fmt.temp(x, u))} subColor={oilState === 'cold' ? C.cold : undefined} />
            <Tile style={d.cell} icon="temp" label="Coolant" value={t('coolant', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={(cool ?? 0) > set.coolantHotC} sub={pkT('coolant', (x) => fmt.temp(x, u))} />
            <Tile style={d.cell} icon="temp" label="Charge air" value={t('iat', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={catHot} sub={catHot ? 'HEAT SOAK' : pkT('iat', (x) => fmt.temp(x, u))} />
            <Tile style={d.cell} icon="peak" label="Throttle" value={s ? s.throttle.toFixed(0) : '--'} unit="%" />
            <Tile style={d.cell} icon="time" label="Timing" value={t('timing', (x) => x, 1)} unit="°" />
            <Tile style={d.cell} icon="rpm" label="Load" value={t('load', (x) => x)} unit="%" />
            <Tile style={d.cell} icon="boost" label="Battery" value={t('voltage', (x) => x, 1)} unit="V" warn={v.voltage != null && v.voltage < 12} />
            <Tile style={d.cell} icon="dist" label="Fuel" value={t('fuel', (x) => x)} unit="%" />
            <Tile style={d.cell} icon="g" label="Push" value={s ? Math.round(s.intensity * 100).toString() : '--'} unit="%" color={C.accent} />
          </View>
          <Text style={d.note}>Red ticks show this session's peaks. Long-press the big gauge to reset them.</Text>
          {st.status === 'live' && st.imuLearned < 0.5 && <Text style={d.note}>G-sensor is learning which way the phone faces. Drive normally for a minute.</Text>}
        </>
      )}
    </ScrollView>
  );
}

function DragPanel({ width }: { width: number }) {
  const st = useEngine();
  const u = useUnits();
  const d = useS();
  const color = st.drag.status === 'armed' ? C.good : st.drag.status === 'running' ? C.accent : C.faint;
  const label = st.drag.status === 'armed' ? 'ARMED · LAUNCH WHEN READY' : st.drag.status === 'running' ? 'RUNNING' : 'COME TO A FULL STOP TO ARM';
  const recent = [...st.runs].reverse().slice(0, 12);
  return (
    <View style={{ width }}>
      <View style={[d.dragCard, { borderColor: color }]}>
        <Text style={[d.dragStatus, { color }]}>{label}</Text>
        <Text style={d.dragTime}>{st.drag.status === 'running' ? st.drag.elapsed.toFixed(2) : '0.00'}<Text style={d.dragS}> s</Text></Text>
        <Text style={d.gSub}>{fmt.dist(st.drag.distM / 1000, u) < 1 && u === 'imperial' ? `${(st.drag.distM * 3.28084).toFixed(0)} ft` : `${st.drag.distM.toFixed(0)} m`}</Text>
      </View>
      <SectionTitle>RESULTS THIS SESSION</SectionTitle>
      {!recent.length && <Text style={d.note}>Times for 0-30, 0-60, 60 ft, 1/8 and 1/4 mile (with trap speed), plus rolling 30-70 and 40-80, appear here automatically. Only time runs where it's legal and safe.</Text>}
      {recent.map((r, i) => {
        const steep = r.slopePct != null && Math.abs(r.slopePct) > 1;
        return (
          <View key={i} style={d.runRow}>
            <Text style={d.runKind}>{r.kind}</Text>
            <Text style={d.runSlope}>{r.slopePct == null ? 'slope ?' : `${r.slopePct > 0 ? '+' : ''}${r.slopePct.toFixed(1)}%${steep ? ' ⚠' : ''}`}</Text>
            <Text style={d.runTime}>{r.seconds.toFixed(2)}s{r.trapKmh ? `  @ ${fmt.speed(r.trapKmh, u).toFixed(0)}` : ''}</Text>
          </View>
        );
      })}
      {recent.length > 0 && <Button small kind="ghost" title="CLEAR RESULTS" onPress={() => engine.clearRuns()} style={{ marginTop: 10, alignSelf: 'flex-start' }} />}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 10 },
  brand: { color: C.text, fontSize: 22, fontFamily: F.headItalic, letterSpacing: 4 },
  pill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, gap: 6, flexShrink: 1, backgroundColor: C.panel },
  dot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontSize: 10, fontFamily: F.label, letterSpacing: 1.2, flexShrink: 1 },
  rec: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recText: { color: C.dim, fontFamily: F.mono, fontSize: 11, letterSpacing: 1, fontVariant: ['tabular-nums'] },
  speed: { color: C.text, fontSize: 92, fontFamily: F.mono, fontVariant: ['tabular-nums'], lineHeight: 104, letterSpacing: -4, textShadowColor: 'rgba(255,255,255,0.25)', textShadowRadius: 18 },
  speedUnit: { color: C.dim, fontSize: 11, fontFamily: F.head, letterSpacing: 4, marginTop: -6 },
  rpm: { color: C.accent, fontSize: 18, fontFamily: F.mono, marginTop: 8, fontVariant: ['tabular-nums'] },
  throttleBar: { width: 120, height: 4, backgroundColor: C.panel2, borderRadius: 2, marginTop: 8, overflow: 'hidden' },
  throttleFill: { height: 4, backgroundColor: C.good },
  cta: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)', padding: 16, marginTop: -10, marginBottom: 6 },
  ctaTitle: { color: C.text, fontSize: 14, fontFamily: F.label, textAlign: 'center' },
  alert: { borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 8, backgroundColor: C.panel },
  row: { flexDirection: 'row', gap: 12, marginTop: 4 },
  card: { flex: 1, backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)', padding: 12, alignItems: 'center' },
  cardLabel: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2, alignSelf: 'flex-start', marginBottom: 4 },
  mid: { color: C.accent2, fontSize: 26, fontFamily: F.mono, fontVariant: ['tabular-nums'], textShadowColor: C.accent2, textShadowRadius: 10 },
  midUnit: { color: C.dim, fontSize: 10, fontFamily: F.label },
  gText: { color: C.text, fontFamily: F.mono, fontSize: 16, marginTop: 6, fontVariant: ['tabular-nums'] },
  gSub: { color: C.dim, fontSize: 10, fontFamily: F.monoMed, marginTop: 2, fontVariant: ['tabular-nums'] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  cell: { width: '31.5%' },
  note: { color: C.faint, fontSize: 11, fontFamily: F.label, marginTop: 12, textAlign: 'center' },
  dragCard: { borderWidth: 1.5, borderRadius: RADIUS + 4, padding: 18, alignItems: 'center', backgroundColor: C.panel, marginTop: 4 },
  dragStatus: { fontFamily: F.head, letterSpacing: 1.8, fontSize: 12 },
  dragTime: { color: C.text, fontSize: 64, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  dragS: { fontSize: 20, color: C.dim },
  runRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  runKind: { color: C.text, fontFamily: F.label, flex: 1 },
  runSlope: { color: C.dim, fontSize: 11, fontFamily: F.monoMed, width: 84 },
  runTime: { color: C.accent, fontFamily: F.mono, fontSize: 16, fontVariant: ['tabular-nums'] },
}));
