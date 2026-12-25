/**
 * Portrait Live, slate-glass layout (2026-12-16 mockup): floating stage badges, the viewer pill bar and the
 * 2-column bento cards. Data honesty: every reading is "--" unless the engine is live and that value was
 * measured; phone-only GPS speed and G stay visible with their source named; Demo Pull is labelled simulated.
 */
import { liveAir } from '../../packages/telemetry-core/src/chargeAir';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Polyline, Stop, Text as SvgText } from 'react-native-svg';
import { GCircle } from '../ui/components';
import { C, F, RADIUS, SLATE, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { markerRpm } from '../../packages/telemetry-core/src/shiftPoints';
import { concreteMode, useSettings } from '../telemetry/settings';
import { REDLINE } from '../telemetry/simModel';
import { useEngineSel } from './useEngine';
import { gearLabel } from '../telemetry/gearSelect';
import { getDebrief, listMods, listTrips } from '../db/trips';
import { askYourZ } from '../ai/raceEngineer';
import type { ChatTurn } from '../../packages/telemetry-core/src/llm';
import type { Sample } from '../telemetry/types';
import { traceSeries } from '../ui/trace';
import { measuredDriveBoost } from '../ui/driveCluster';

const polar = (cx: number, cy: number, r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
};
const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const p0 = polar(cx, cy, r, a0), p1 = polar(cx, cy, r, a1);
  return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
};
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const isLive = (e: { status: string; reconnecting: boolean }) => e.status === 'live' && !e.reconnecting;
const kind = () => engine.connectKind;

/** Source word shown next to a reading. */
export function sourceWord(): 'SIM' | 'GPS' | 'OBD' {
  const k = kind();
  return k === 'sim' ? 'SIM' : k === 'phone' ? 'GPS' : 'OBD';
}

// ---------------------------------------------------------------------------------------------- stage badges

/** Left stage badge: tach ring (0–7,000 rpm, shift target amber, redline crimson) around the speed, gear + rpm plate. */
export function SpeedDial({ size, onPress }: { size: number; onPress?: () => void }) {
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const t = useEngineSel((e) => ({
    live: isLive(e), speed: e.sample?.speed ?? null, rpm: e.sample?.rpm ?? null, gear: e.sample?.gear ?? null,
    stage: e.shiftLight.stage, target: e.shiftLight.target,
  }), 33);
  const phone = kind() === 'phone';
  const rpmOk = t.live && !phone && t.rpm != null;
  const target = t.target ?? markerRpm(concreteMode(set.driveMode), t.gear);
  const MAX = 7000, A0 = -125, A1 = 125;
  const at = (rpm: number) => A0 + (A1 - A0) * clamp01(rpm / MAX);
  const cx = size / 2, cy = size / 2, r = size / 2 - 12;
  const fillCol = t.stage === 'shift' || t.stage === 'overRev' ? SLATE.crimson : t.stage === 'ready' ? SLATE.amber : C.accent;
  const speed = t.live && t.speed != null ? String(Math.round(fmt.speed(t.speed, u))) : '--';
  const gear = rpmOk ? gearLabel({ gear: t.gear, known: true }) : '--';
  return (
    <Pressable onPress={onPress} style={[d.dial, { width: size }]} accessibilityLabel={`Speed ${speed} ${fmt.speedUnit(u)}, gear ${gear}`}>
      <Svg width={size} height={size * 0.86}>
        <Defs>
          <LinearGradient id="dialFill" x1="0" y1="1" x2="1" y2="0">
            <Stop offset="0" stopColor={fillCol} stopOpacity="0.35" />
            <Stop offset="1" stopColor={fillCol} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Circle cx={cx} cy={cy} r={r + 7} fill="rgba(11,17,30,0.72)" stroke={SLATE.border} strokeWidth={1} />
        <Path d={arc(cx, cy, r, A0, A1)} stroke="rgba(148,163,184,0.16)" strokeWidth={6} fill="none" strokeLinecap="round" />
        <Path d={arc(cx, cy, r, at(REDLINE), A1)} stroke={SLATE.crimson} strokeOpacity={0.75} strokeWidth={6} fill="none" />
        {rpmOk && (t.rpm ?? 0) > 30 && <Path d={arc(cx, cy, r, A0, at(t.rpm!))} stroke="url(#dialFill)" strokeWidth={6} fill="none" strokeLinecap="round" />}
        {Array.from({ length: 8 }, (_, i) => {
          const a = at(i * 1000), p0 = polar(cx, cy, r - 6, a), p1 = polar(cx, cy, r - 11, a), pl = polar(cx, cy, r - 19, a);
          return (
            <G key={i}>
              <Line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={i * 1000 >= REDLINE ? SLATE.crimson : C.dim} strokeWidth={1.5} />
              <SvgText x={pl.x} y={pl.y + 3} fill={C.faint} fontSize={size * 0.062} textAnchor="middle" fontFamily={F.monoMed}>{i}</SvgText>
            </G>
          );
        })}
        {(() => { const a = at(target), p0 = polar(cx, cy, r + 5, a), p1 = polar(cx, cy, r - 5, a); return <Line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={SLATE.amber} strokeWidth={2.5} strokeLinecap="round" />; })()}
        <Circle cx={cx} cy={cy} r={r * 0.52} fill="rgba(11,17,30,0.9)" stroke={C.accent} strokeOpacity={0.45} strokeWidth={1.2} />
      </Svg>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', paddingTop: size / 2 - size * 0.2 }]}>
        <Text style={[d.dialSpeed, { fontSize: size * 0.21, lineHeight: size * 0.25 }, speed === '--' && { color: C.faint }]}>{speed}</Text>
        <Text style={d.dialUnit}>{fmt.speedUnit(u).toUpperCase()}{t.live ? ` · ${sourceWord()}` : ''}</Text>
      </View>
      <View style={d.plate}>
        <Text style={d.plateGear}>{gear}</Text>
        <Text style={d.plateRpm}>{rpmOk ? `${Math.round(t.rpm!).toLocaleString()} RPM` : phone ? 'NO RPM · PHONE' : '-- RPM'}</Text>
      </View>
    </Pressable>
  );
}

/** Right stage badge: engine load, oil temperature and boost as thin bars. */
export function StatusBadge({ width, onPick }: { width: number; onPick?: (k: string) => void }) {
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const r = useEngineSel((e) => {
    const live = isLive(e) && kind() !== 'phone';
    const v = e.sample?.v ?? {};
    return { live, load: live ? v.load ?? null : null, oil: live ? v.oil ?? null : null, boost: live && e.sample ? e.sample.boost : null };
  }, 200);
  const imp = u === 'imperial';
  const rows = [
    { k: 'load', label: 'Engine load', val: r.load == null ? '--' : `${Math.round(r.load)}%`, f: r.load == null ? 0 : r.load / 100, col: C.accent },
    { k: 'oil', label: 'Oil temp', val: r.oil == null ? '--' : `${Math.round(fmt.temp(r.oil, u))}${fmt.tempUnit(u)}`, f: r.oil == null ? 0 : r.oil / 140, col: r.oil != null && r.oil > set.oilHotC ? SLATE.crimson : r.oil != null && r.oil < set.oilWarmC ? SLATE.amber : C.accent },
    { k: 'boost', label: 'Boost', val: r.boost == null ? '--' : `${fmt.boost(r.boost, u).toFixed(imp ? 1 : 2)} ${fmt.boostUnit(u)}`, f: r.boost == null ? 0 : r.boost / 140, col: C.accent2 },
  ];
  return (
    <View style={[d.badge, { width }]}>
      <Text style={d.badgeTitle} numberOfLines={1}>ENGINE · OBD</Text>
      {rows.map((x) => (
        <Pressable key={x.k} onPress={() => onPick?.(x.k)} style={{ marginTop: 6 }} hitSlop={4}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={d.badgeLabel} numberOfLines={1}>{x.label}</Text>
            <Text style={[d.badgeVal, x.val === '--' && { color: C.faint }]} numberOfLines={1}>{x.val}</Text>
          </View>
          <View style={d.track}><View style={[d.fill, { width: `${clamp01(x.f) * 100}%`, backgroundColor: x.col }]} /></View>
        </Pressable>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- pill bar

export type ViewKey = 'live' | 'exterior' | 'cockpit' | 'demo';
const VIEWS: { key: ViewKey; label: string }[] = [
  { key: 'live', label: 'Live View' }, { key: 'exterior', label: 'Exterior' }, { key: 'cockpit', label: 'Cockpit' }, { key: 'demo', label: 'Demo Pull' },
];
/** One pill row, never wider than the screen: segments share the width and the labels shrink before they clip. */
export function ViewPill({ active, onPick, width }: { active: Record<ViewKey, boolean>; onPick: (k: ViewKey) => void; width: number }) {
  const d = useS();
  const fs = width < 330 ? 11 : 13;
  return (
    <View style={[d.pill, { width }]}>
      {VIEWS.map((v) => (
        <Pressable key={v.key} onPress={() => onPick(v.key)} style={[d.seg, active[v.key] && d.segOn]} accessibilityRole="button" accessibilityState={{ selected: active[v.key] }}>
          <Text style={[d.segT, { fontSize: fs }, active[v.key] && { color: C.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {v.key === 'demo' && active.demo ? 'Demo · ON' : v.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- bento cards

export function Card({ title, right, children, style, onPress }: { title?: string; right?: React.ReactNode; children: React.ReactNode; style?: object; onPress?: () => void }) {
  const d = useS();
  const body = (
    <>
      {title != null && (
        <View style={d.cardHead}>
          <Text style={d.cardTitle} numberOfLines={1}>{title}</Text>
          {right}
        </View>
      )}
      {children}
    </>
  );
  return onPress ? <Pressable onPress={onPress} style={[d.card, style]}>{body}</Pressable> : <View style={[d.card, style]}>{body}</View>;
}

/** Dark vector route of the last ~60 s of GPS (no basemap tiles: works offline, never leaves the phone). */
export function RouteCard({ width, height }: { width: number; height: number }) {
  const d = useS();
  const r = useEngineSel((e) => ({ live: isLive(e), pts: e.history.filter((h) => h.lat != null && h.lon != null).map((h) => [h.lat!, h.lon!] as [number, number]), heading: e.sample?.heading ?? null }), 1000);
  const W = width - 24, H = height - 46;
  const path = useMemo(() => {
    if (r.pts.length < 2) return null;
    const lats = r.pts.map((p) => p[0]), lons = r.pts.map((p) => p[1]);
    const la0 = Math.min(...lats), la1 = Math.max(...lats), lo0 = Math.min(...lons), lo1 = Math.max(...lons);
    const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
    const w = Math.max((lo1 - lo0) * k, 0.0006), h = Math.max(la1 - la0, 0.0006), pad = 14;
    const sc = Math.min((W - pad * 2) / w, (H - pad * 2) / h);
    const ox = (W - (lo1 - lo0) * k * sc) / 2, oy = (H - (la1 - la0) * sc) / 2;
    return r.pts.map(([la, lo]) => [ox + (lo - lo0) * k * sc, oy + (la1 - la) * sc] as [number, number]);
  }, [r.pts, W, H]);
  const last = path?.[path.length - 1];
  return (
    <Card title="GPS Route" right={<Text style={d.cardTag}>{r.live && path ? 'LAST 60 S' : ''}</Text>} style={{ width, height }}>
      <View style={[d.mapBox, { width: W, height: H }]}>
        <Svg width={W} height={H}>
          {Array.from({ length: 7 }, (_, i) => <Line key={`v${i}`} x1={(W / 6) * i} y1={0} x2={(W / 6) * i + 12} y2={H} stroke="rgba(148,163,184,0.09)" strokeWidth={i % 3 ? 1 : 3} />)}
          {Array.from({ length: 5 }, (_, i) => <Line key={`h${i}`} x1={0} y1={(H / 4) * i} x2={W} y2={(H / 4) * i - 8} stroke="rgba(148,163,184,0.09)" strokeWidth={i % 2 ? 1 : 3} />)}
          {path && (
            <>
              <Polyline points={path.map((p) => p.join(',')).join(' ')} stroke={C.accent} strokeOpacity={0.25} strokeWidth={7} fill="none" strokeLinejoin="round" strokeLinecap="round" />
              <Polyline points={path.map((p) => p.join(',')).join(' ')} stroke={C.accent} strokeWidth={2.4} fill="none" strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}
          {last && (
            <G transform={`translate(${last[0]},${last[1]}) rotate(${r.heading ?? 0})`}>
              <Circle r={12} fill={C.accent} fillOpacity={0.18} stroke={C.accent} strokeOpacity={0.6} />
              <Path d="M0 -7 L5 5 L0 2 L-5 5 Z" fill={C.text} />
            </G>
          )}
        </Svg>
        {!path && <Text style={[d.empty, StyleSheet.absoluteFill, { textAlignVertical: 'center', paddingTop: H / 2 - 16 }]}>{r.live ? 'Waiting for a GPS fix' : 'No GPS · not connected'}</Text>}
      </View>
    </Card>
  );
}

function MiniGauge({ size, value, frac, unit, label, warnFrom, color }: { size: number; value: string; frac: number | null; unit: string; label: string; warnFrom?: number; color?: string }) {
  const d = useS();
  const c = size / 2, r = c - 5, A0 = -120, A1 = 120;
  const at = (f: number) => A0 + (A1 - A0) * clamp01(f);
  return (
    <View style={{ width: size, alignItems: 'center' }}>
      <Svg width={size} height={size * 0.84}>
        <Path d={arc(c, c, r, A0, A1)} stroke="rgba(148,163,184,0.16)" strokeWidth={4} fill="none" strokeLinecap="round" />
        {warnFrom != null && <Path d={arc(c, c, r, at(warnFrom), A1)} stroke={SLATE.crimson} strokeOpacity={0.7} strokeWidth={4} fill="none" />}
        {frac != null && frac > 0.005 && <Path d={arc(c, c, r, A0, at(frac))} stroke={color ?? C.accent} strokeWidth={4} fill="none" strokeLinecap="round" />}
      </Svg>
      <View pointerEvents="none" style={{ position: 'absolute', top: size * 0.26, alignItems: 'center', width: size }}>
        <Text style={[d.miniVal, { fontSize: size * 0.24 }, value === '--' && { color: C.faint }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
        <Text style={d.miniUnit}>{unit}</Text>
      </View>
      <Text style={d.miniLabel} numberOfLines={1}>{label}</Text>
    </View>
  );
}

/** BOOST · G-FORCE · RPM mini gauges, then trip time and the 60 s average speed. */
export function PerfCard({ width, height, onPick }: { width: number; height: number; onPick?: (k: string) => void }) {
  const u = useUnits();
  const d = useS();
  const p = useEngineSel((e) => {
    const live = isLive(e), s = e.sample, obd = live && kind() !== 'phone';
    const sp = e.history.filter((h) => h.speed != null).map((h) => h.speed);
    const current = (k: string) => { const m = engine.channelInfo(k); return m.ageMs != null && m.confidence !== 'STALE' && m.confidence !== 'UNAVAILABLE'; };
    const boost = obd && s && current('boost') ? measuredDriveBoost(s.v.map, s.v.baro, engine.channelInfo('baro').ageMs) : null;
    return {
      live, obd, boost, g: live && s ? s.gTot : null, rpm: obd && s && current('rpm') ? s.rpm : null,
      avg: live && sp.length > 5 ? sp.reduce((a, b) => a + b, 0) / sp.length : null,
      start: e.recording ? e.tripStartedAt : null,
    };
  }, 200);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const imp = u === 'imperial';
  const g = (width - 24 - 8) / 3;
  const secs = p.start ? Math.floor((Date.now() - p.start) / 1000) : null;
  const trip = secs == null ? '--' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const avg = p.avg == null ? '--' : `${Math.round(fmt.speed(p.avg, u))}`;
  return (
    <Card title="Performance" right={<Text style={d.cardTag}>{p.live ? sourceWord() === 'GPS' ? 'PHONE' : sourceWord() : 'OFFLINE'}</Text>} style={{ width, height }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
        <Pressable onPress={() => onPick?.('boost')}><MiniGauge size={g} label="BOOST" unit={fmt.boostUnit(u).toUpperCase()} value={p.boost == null ? '--' : fmt.boost(p.boost, u).toFixed(imp ? 1 : 2)} frac={p.boost == null ? null : (p.boost + 30) / 170} color={C.accent2} /></Pressable>
        <Pressable onPress={() => onPick?.('gLat')}><MiniGauge size={g} label="G-FORCE" unit={p.live && kind() === 'phone' ? 'g · IMU' : 'g'} value={p.g == null ? '--' : p.g.toFixed(2)} frac={p.g == null ? null : p.g / 1.3} /></Pressable>
        <Pressable onPress={() => onPick?.('rpm')}><MiniGauge size={g} label="RPM" unit="×1000" value={p.rpm == null ? '--' : (p.rpm / 1000).toFixed(1)} frac={p.rpm == null ? null : p.rpm / 7000} warnFrom={REDLINE / 7000} /></Pressable>
      </View>
      <View style={d.statRow}>
        <View style={{ flex: 1 }}>
          <View style={d.statLine}><Text style={d.statK}>Trip</Text><Text style={[d.statV, trip === '--' && { color: C.faint }]}>{trip}</Text></View>
          <View style={d.track}><View style={[d.fill, { width: secs == null ? '0%' : `${clamp01(secs / 3600) * 100}%` }]} /></View>
        </View>
        <View style={d.statSep} />
        <View style={{ flex: 1 }}>
          <View style={d.statLine}><Text style={d.statK}>Avg</Text><Text style={[d.statV, avg === '--' && { color: C.faint }]}>{avg}<Text style={d.statU}> {fmt.speedUnit(u)}</Text></Text></View>
          <View style={d.track}><View style={[d.fill, { width: p.avg == null ? '0%' : `${clamp01(p.avg / 200) * 100}%` }]} /></View>
        </View>
      </View>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- rolling trace

export type TraceKind = 'boostAir' | 'thermal' | 'launch' | 'friction';
const TRACE_TITLE: Record<TraceKind, string> = { boostAir: 'Boost & Air Temp', thermal: 'Thermal Health', launch: 'Launch Timer', friction: 'Friction Circle' };

export function TraceCard({ width, height }: { width: number; height: number }) {
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const [mode, setMode] = useState<TraceKind>('boostAir');
  const [open, setOpen] = useState(false);
  const tr = useEngineSel((e) => ({ live: isLive(e), obd: isLive(e) && kind() !== 'phone', hist: e.history, now: e.sample?.t ?? Date.now(), drag: e.drag, runs: e.runs, s: e.sample, peakG: e.peaks.gTot }), 250);
  // "Charge air" only for a verified charge-air sensor; otherwise it is the intake air the car measured.
  const last = tr.s?.v ?? {};
  const airKey = liveAir(last, set.verifiedSensors.includes('cact')).key;
  const airName = airKey === 'cact' ? 'Charge air' : 'Intake air';
  const W = width - 24, H = Math.max(60, height - 112);
  const temp = (c: number | undefined | null) => (c == null ? '--' : `${Math.round(fmt.temp(c, u))}${fmt.tempUnit(u)}`);
  const imp = u === 'imperial';
  const hist = tr.obd ? tr.hist : [];
  const title = mode === 'boostAir' ? `Boost & ${airName}` : TRACE_TITLE[mode];
  const peakBoost = hist.reduce<number | null>((m, s) => (m == null || s.boost > m ? s.boost : m), null);
  let legend: React.ReactNode = null, plot: React.ReactNode = null;
  if (mode === 'boostAir' || mode === 'thermal') {
    const A = mode === 'boostAir'
      ? { name: 'Boost', col: C.accent, get: (s: Sample) => s.boost, lo: -30, hi: 140, val: tr.obd && tr.s ? `${fmt.boost(tr.s.boost, u).toFixed(imp ? 1 : 2)} ${fmt.boostUnit(u)}` : '--' }
      : { name: 'Oil', col: C.accent, get: (s: Sample) => s.v.oil, lo: 20, hi: 140, val: tr.obd ? temp(last.oil) : '--' };
    const B = mode === 'boostAir'
      ? { name: airName, col: SLATE.amber, get: (s: Sample) => s.v[airKey], lo: 0, hi: 80, val: tr.obd ? temp(last[airKey]) : '--' }
      : { name: 'Coolant', col: SLATE.amber, get: (s: Sample) => s.v.coolant, lo: 20, hi: 140, val: tr.obd ? temp(last.coolant) : '--' };
    const sa = traceSeries(hist, tr.now, A.get, A.lo, A.hi, W, H), sb = traceSeries(hist, tr.now, B.get, B.lo, B.hi, W, H);
    legend = (
      <View style={{ marginBottom: 4 }}>
        <Text style={[d.legend, { color: A.col }]} numberOfLines={1}>● {A.name}: {A.val}</Text>
        <Text style={[d.legend, { color: B.col }]} numberOfLines={1}>● {B.name}: {B.val}</Text>
        {mode === 'boostAir' && <Text style={d.legendDim} numberOfLines={1}>Peak {peakBoost == null ? '--' : `${fmt.boost(peakBoost, u).toFixed(imp ? 1 : 2)} ${fmt.boostUnit(u)}`}</Text>}
      </View>
    );
    plot = (
      <Svg width={W} height={H + 14}>
        <Defs>
          <LinearGradient id="trA" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={A.col} stopOpacity="0.28" /><Stop offset="1" stopColor={A.col} stopOpacity="0" /></LinearGradient>
        </Defs>
        {[0, 0.25, 0.5, 0.75, 1].map((k) => <Line key={k} x1={W * k} y1={0} x2={W * k} y2={H} stroke="rgba(148,163,184,0.10)" />)}
        {[0, 0.5, 1].map((k) => <Line key={`h${k}`} x1={0} y1={H * k} x2={W} y2={H * k} stroke="rgba(148,163,184,0.10)" />)}
        {sa.map((p, i) => <Path key={`fa${i}`} d={`M${p.split(' ')[0]} L${p.split(' ').join(' L')} L${p.split(' ').slice(-1)[0].split(',')[0]},${H} L${p.split(' ')[0].split(',')[0]},${H} Z`} fill="url(#trA)" />)}
        {sa.map((p, i) => <Polyline key={`a${i}`} points={p} stroke={A.col} strokeWidth={2} fill="none" strokeLinejoin="round" />)}
        {sb.map((p, i) => <Polyline key={`b${i}`} points={p} stroke={B.col} strokeWidth={1.8} fill="none" strokeLinejoin="round" />)}
        {['-60s', '-45s', '-30s', '-15s', 'now'].map((l, i) => <SvgText key={l} x={Math.min(W - 10, Math.max(10, (W / 4) * i))} y={H + 12} fill={C.faint} fontSize={8} textAnchor="middle" fontFamily={F.monoMed}>{l}</SvgText>)}
      </Svg>
    );
    if (!sa.length && !sb.length) plot = <View style={{ width: W, height: H + 14, justifyContent: 'center' }}><Text style={d.empty}>{tr.obd ? 'Collecting samples…' : tr.live ? 'Needs the OBD adapter' : 'No live data · --'}</Text></View>;
  } else if (mode === 'launch') {
    const best = [...tr.runs].filter((r) => /0-60/.test(r.kind)).sort((a, b) => a.seconds - b.seconds)[0];
    const col = tr.drag.status === 'armed' ? C.good : tr.drag.status === 'running' ? C.accent : C.faint;
    plot = (
      <View style={{ width: W, height: H + 14 + 30, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={[d.legend, { color: col }]}>{tr.drag.status === 'armed' ? 'ARMED' : tr.drag.status === 'running' ? 'RUNNING' : 'STOP TO ARM (DRAG MODE)'}</Text>
        <Text style={d.bigNum}>{tr.drag.status === 'running' ? tr.drag.elapsed.toFixed(2) : '--'}<Text style={d.statU}> s</Text></Text>
        <Text style={d.legendDim}>Best 0-60 {best ? `${best.seconds.toFixed(2)} s` : '--'}</Text>
      </View>
    );
  } else {
    const sz = Math.min(W, H + 44);
    const trail = tr.hist.slice(-30).map((h) => ({ gLat: h.gLat, gLon: h.gLon }));
    plot = (
      <View style={{ width: W, alignItems: 'center' }}>
        {tr.live && tr.s ? <GCircle size={sz} gLat={tr.s.gLat} gLon={tr.s.gLon} trail={trail} peak={tr.peakG} /> : <View style={{ height: sz, justifyContent: 'center' }}><Text style={d.empty}>No live data · --</Text></View>}
      </View>
    );
  }
  return (
    <Card style={{ width, height }}>
      <Pressable onPress={() => setOpen((o) => !o)} style={d.cardHead} hitSlop={6} accessibilityLabel="Choose what this card shows">
        <Text style={d.cardTitle} numberOfLines={1}>{title} <Text style={{ color: C.accent }}>{open ? '▴' : '▾'}</Text></Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 6 }}>
          {(Object.keys(TRACE_TITLE) as TraceKind[]).map((k) => (
            <Pressable key={k} onPress={() => { setMode(k); setOpen(false); }} style={[d.opt, mode === k && d.optOn]}>
              <Text style={[d.optT, mode === k && { color: C.accent }]}>{k === 'boostAir' ? `Boost & ${airName}` : TRACE_TITLE[k]}</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <>
          {legend}
          {plot}
          {(mode === 'boostAir' || mode === 'thermal') && <Text style={d.foot} numberOfLines={1}>Rolling 60 s · gaps = no data</Text>}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- AI coach

/**
 * Docked AI Coach: tap the box, type any question, get the answer right here (no canned prompts). The model sees your
 * latest drive (stats, debrief, moments, trends; never GPS) plus, while connected, a one-line snapshot of the car now.
 */
export function CoachCard({ width, height, ask }: { width: number; height: number; ask?: (q?: string) => void }) {
  const set = useSettings();
  const d = useS();
  const lastTrip = useEngineSel((e) => e.lastTrip, 2000);
  const [line, setLine] = useState<string | null>(null);
  const [has, setHas] = useState<boolean | null>(null);
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    (async () => {
      const trips = await listTrips(false);
      if (off) return;
      setHas(trips.length > 0);
      if (!trips.length) return;
      const db = lastTrip?.debrief ? { text: lastTrip.debrief } : await getDebrief(trips[0].id);
      if (!off) setLine(db?.text ? db.text.split(/(?<=[.!?])\s/)[0] : null);
    })().catch(() => setHas(false));
    return () => { off = true; };
  }, [lastTrip?.id]);
  useEffect(() => { setTurns([]); setErr(null); }, [lastTrip?.id]);
  const enabled = set.ai !== 'off' && has === true;
  const send = async () => {
    const text = q.trim();
    if (!text || busy || !enabled) return;
    const shown: ChatTurn[] = [...turns, { role: 'user', text }];
    setTurns(shown); setQ(''); setBusy(true); setErr(null);
    try {
      const [recent, mods] = await Promise.all([listTrips(false), listMods()]);
      const trip = recent[0];
      if (!trip) throw new Error('Record a drive first.');
      const debrief = lastTrip?.id === trip.id && lastTrip.debrief ? lastTrip.debrief : (await getDebrief(trip.id))?.text ?? null;
      const st = engine.getSnapshot();
      const now = liveSnapshotLine(st.status === 'live' ? st.sample : null, set.units === 'imperial');
      // the snapshot rides on the latest question only; the chat shows what you typed
      const sent = shown.map((t, i) => (i === shown.length - 1 && now ? { ...t, text: `${t.text}\n\n(${now})` } : t));
      const r = await askYourZ(trip, sent, { recent, debrief, mods });
      setTurns([...shown, { role: 'assistant', text: r.text }]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const last = [...turns].reverse().find((t) => t.role === 'assistant');
  const lastQ = [...turns].reverse().find((t) => t.role === 'user');
  return (
    <Card title="AI Coach" right={<View style={[d.dot, { backgroundColor: enabled ? C.good : C.faint }]} />} style={{ width, height }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 6 }} nestedScrollEnabled>
        {lastQ && <View style={d.userBubble}><Text style={d.userT}>{lastQ.text}</Text></View>}
        <View style={d.bubble}>
          {busy ? <ActivityIndicator color={C.accent} /> : (
            <Text style={d.bubbleT}>
              {set.ai === 'off' ? 'AI Race Engineer is off. Turn it on in Garage.'
                : has === false ? 'Record a drive, then ask me anything about it here.'
                : err ? err
                : last ? last.text.replace(/\[(\d+:\d{2})\]/g, '$1')
                : line ?? 'Ask me anything about your last drive or the car right now.'}
            </Text>
          )}
        </View>
      </ScrollView>
      <View style={[d.composer, !enabled && { opacity: 0.5 }]}>
        <TextInput value={q} onChangeText={setQ} editable={enabled && !busy} placeholder="Tap to ask AI Coach…" placeholderTextColor={C.faint}
          style={d.composerIn} returnKeyType="send" onSubmitEditing={send} blurOnSubmit accessibilityLabel="Ask AI Coach a question" />
        <Pressable onPress={send} disabled={!enabled || busy || !q.trim()} hitSlop={8} accessibilityLabel="Send question">
          <Svg width={18} height={18} viewBox="0 0 24 24"><Path d="M3 11l18-8-8 18-2-8z" fill={q.trim() ? C.accent : C.faint} /></Svg>
        </Pressable>
      </View>
      {turns.length > 0 && ask && <Text style={d.legendDim} onPress={() => ask()}>Open the full chat on that drive ›</Text>}
    </Card>
  );
}

/** One line about the car right now for the Coach (no GPS). Null when not connected. */
export function liveSnapshotLine(s: Sample | null, imperial: boolean): string | null {
  if (!s) return null;
  const parts: string[] = [];
  if (s.gear != null) parts.push(`gear ${s.gear}`);
  parts.push(`${Math.round(s.rpm)} rpm`);
  parts.push(imperial ? `${Math.round(s.speed * 0.621371)} mph` : `${Math.round(s.speed)} km/h`);
  if (s.v.map != null) parts.push(imperial ? `boost ${(s.boost * 0.145038).toFixed(1)} psi` : `boost ${Math.round(s.boost)} kPa`);
  const T = (c: number) => (imperial ? `${Math.round(c * 1.8 + 32)} °F` : `${Math.round(c)} °C`);
  if (s.v.oil != null) parts.push(`oil ${T(s.v.oil)}`);
  if (s.v.coolant != null) parts.push(`coolant ${T(s.v.coolant)}`);
  return `Car right now: ${parts.join(', ')}`;
}

const useS = themed(() => StyleSheet.create({
  dial: { alignItems: 'center' },
  dialSpeed: { color: C.text, fontFamily: F.mono, fontVariant: ['tabular-nums'], textShadowColor: 'rgba(186,230,253,0.35)', textShadowRadius: 12 },
  dialUnit: { color: C.dim, fontFamily: F.label, fontSize: 9, letterSpacing: 1.4 },
  plate: { marginTop: -16, minWidth: 92, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, borderWidth: 1, borderColor: SLATE.border, backgroundColor: 'rgba(19,28,46,0.9)', alignItems: 'center' },
  plateGear: { color: C.text, fontFamily: F.head, fontSize: 18, lineHeight: 21 },
  plateRpm: { color: C.dim, fontFamily: F.monoMed, fontSize: 9.5, fontVariant: ['tabular-nums'] },
  badge: { backgroundColor: 'rgba(19,28,46,0.78)', borderRadius: 14, borderWidth: 1, borderColor: SLATE.border, borderTopColor: SLATE.borderTop, padding: 10 },
  badgeTitle: { color: C.text, fontFamily: F.label, fontSize: 11, letterSpacing: 1.2 },
  badgeLabel: { color: C.dim, fontFamily: F.label, fontSize: 11, flexShrink: 1 },
  badgeVal: { color: C.text, fontFamily: F.mono, fontSize: 11.5, fontVariant: ['tabular-nums'] },
  track: { height: 3, borderRadius: 2, backgroundColor: 'rgba(148,163,184,0.16)', marginTop: 4, overflow: 'hidden' },
  fill: { height: 3, borderRadius: 2, backgroundColor: C.accent },
  pill: { flexDirection: 'row', alignSelf: 'center', padding: 3, borderRadius: 14, borderWidth: 1, borderColor: SLATE.border, backgroundColor: 'rgba(19,28,46,0.88)' },
  seg: { flex: 1, minHeight: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  segOn: { backgroundColor: 'rgba(56,189,248,0.16)', borderWidth: 1, borderColor: 'rgba(56,189,248,0.55)' },
  segT: { color: C.dim, fontFamily: F.label },
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 12, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 6 },
  cardTitle: { color: C.text, fontFamily: F.label, fontSize: 14, flexShrink: 1 },
  cardTag: { color: C.faint, fontFamily: F.label, fontSize: 9, letterSpacing: 1.1 },
  mapBox: { borderRadius: 10, overflow: 'hidden', backgroundColor: 'rgba(8,13,24,0.85)', borderWidth: 1, borderColor: 'rgba(148,163,184,0.10)' },
  empty: { color: C.faint, fontFamily: F.label, fontSize: 11, textAlign: 'center' },
  miniVal: { color: C.text, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  miniUnit: { color: C.dim, fontFamily: F.label, fontSize: 8, letterSpacing: 0.8 },
  miniLabel: { color: C.dim, fontFamily: F.label, fontSize: 9.5, letterSpacing: 1.1, marginTop: -4 },
  statRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10, gap: 10, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 8 },
  statLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  statK: { color: C.dim, fontFamily: F.label, fontSize: 11 },
  statV: { color: C.text, fontFamily: F.mono, fontSize: 12, fontVariant: ['tabular-nums'] },
  statU: { color: C.dim, fontFamily: F.monoMed, fontSize: 9 },
  statSep: { width: 1, height: 22, backgroundColor: C.line },
  legend: { fontFamily: F.label, fontSize: 11 },
  legendDim: { color: C.faint, fontFamily: F.label, fontSize: 10 },
  foot: { color: C.faint, fontFamily: F.label, fontSize: 9.5, marginTop: 2 },
  bigNum: { color: C.text, fontFamily: F.mono, fontSize: 34, fontVariant: ['tabular-nums'], marginVertical: 4 },
  opt: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: C.line },
  optOn: { borderColor: C.accent, backgroundColor: SLATE.iceSoft },
  optT: { color: C.text, fontFamily: F.label, fontSize: 12 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bubble: { backgroundColor: 'rgba(30,41,64,0.85)', borderRadius: 12, borderTopLeftRadius: 4, padding: 9 },
  bubbleT: { color: C.text, fontFamily: F.label, fontSize: 12, lineHeight: 16 },
  userBubble: { alignSelf: 'flex-end', maxWidth: '100%', backgroundColor: 'rgba(56,189,248,0.22)', borderWidth: 1, borderColor: 'rgba(56,189,248,0.45)', borderRadius: 12, borderBottomRightRadius: 4, paddingHorizontal: 9, paddingVertical: 5 },
  userT: { color: C.text, fontFamily: F.label, fontSize: 11 },
  composer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 12, minHeight: 38, marginTop: 8, backgroundColor: 'rgba(8,13,24,0.6)' },
  composerT: { color: C.faint, fontFamily: F.label, fontSize: 12, flex: 1 },
  composerIn: { color: C.text, fontFamily: F.label, fontSize: 13, flex: 1, paddingVertical: 6 },
}));
