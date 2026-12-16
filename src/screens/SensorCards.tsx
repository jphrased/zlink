/**
 * DATA tab overview: 2-column slate-glass sensor cards (engine thermals, boost & intake, timing, battery, tyre
 * pressures) with thin ice-cyan bars. Shown connected or not: every reading is "--" until the car reports it,
 * and a temperature is called "Charge air" only when a verified charge-air sensor is the source.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { C, F, RADIUS, SLATE, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { useSettings } from '../telemetry/settings';
import { engine } from '../telemetry/engine';
import { useEngineSel } from './useEngine';

type Item = { label: string; value: string; unit?: string; f: number | null; warn?: boolean };
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function SensorCards({ width }: { width: number }) {
  const u = useUnits();
  const set = useSettings();
  const x = useS();
  const r = useEngineSel((e) => ({ live: e.status === 'live' && !e.reconnecting && engine.connectKind !== 'phone', s: e.sample }), 300);
  const v = r.live ? r.s?.v ?? {} : {};
  const T = (c: number | undefined, lo = 0, hi = 140): Item['f'] => (c == null ? null : clamp01((c - lo) / (hi - lo)));
  const tv = (c: number | undefined) => (c == null ? '--' : Math.round(fmt.temp(c, u)).toString());
  const cact = v.cact != null && set.verifiedSensors.includes('cact');
  const air = cact ? v.cact : v.iat;
  const boost = r.live && r.s ? r.s.boost : null;
  const psi = (k: string) => (v[`tp_${k}`] == null ? '--' : (u === 'imperial' ? v[`tp_${k}`] * 0.145038 : v[`tp_${k}`] / 100).toFixed(u === 'imperial' ? 1 : 2));
  const cards: { title: string; items: Item[] }[] = [
    { title: 'ENGINE THERMALS', items: [
      { label: 'Oil', value: tv(v.oil), unit: fmt.tempUnit(u), f: T(v.oil), warn: v.oil != null && v.oil > set.oilHotC },
      { label: 'Coolant', value: tv(v.coolant), unit: fmt.tempUnit(u), f: T(v.coolant), warn: v.coolant != null && v.coolant > set.coolantHotC },
    ] },
    { title: 'BOOST & INTAKE', items: [
      { label: 'Boost', value: boost == null ? '--' : fmt.boost(boost, u).toFixed(u === 'imperial' ? 1 : 2), unit: fmt.boostUnit(u), f: boost == null ? null : clamp01((boost + 30) / 170) },
      { label: cact ? 'Charge air' : 'Intake air', value: tv(air), unit: fmt.tempUnit(u), f: T(air, -10, 80) },
    ] },
    { title: 'TIMING', items: [
      { label: 'Ign. advance', value: v.timing == null ? '--' : v.timing.toFixed(1), unit: '°', f: v.timing == null ? null : clamp01((v.timing + 10) / 50) },
      { label: 'Engine load', value: v.load == null ? '--' : Math.round(v.load).toString(), unit: '%', f: v.load == null ? null : v.load / 100 },
    ] },
    { title: 'BATTERY', items: [
      { label: 'Module voltage', value: v.voltage == null ? '--' : v.voltage.toFixed(1), unit: 'V', f: v.voltage == null ? null : clamp01((v.voltage - 11) / 4), warn: v.voltage != null && v.voltage < 12 },
    ] },
  ];
  const cw = (width - 10) / 2;
  return (
    <View style={{ width }}>
      <View style={x.grid}>
        {cards.map((c) => (
          <View key={c.title} style={[x.card, { width: cw }]}>
            <Text style={x.title} numberOfLines={1}>{c.title}</Text>
            {c.items.map((it) => (
              <View key={it.label} style={{ marginTop: 8 }}>
                <View style={x.line}>
                  <Text style={x.label} numberOfLines={1}>{it.label}</Text>
                  <Text style={[x.value, it.value === '--' && { color: C.faint }, it.warn && { color: SLATE.crimson }]} numberOfLines={1}>{it.value}{it.unit && it.value !== '--' ? <Text style={x.unit}> {it.unit}</Text> : null}</Text>
                </View>
                <View style={x.track}><View style={[x.fill, { width: `${(it.f ?? 0) * 100}%` }, it.warn && { backgroundColor: SLATE.crimson }]} /></View>
              </View>
            ))}
          </View>
        ))}
        <View style={[x.card, { width }]}>
          <Text style={x.title}>TIRE PRESSURES</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {(['fl', 'fr', 'rl', 'rr'] as const).map((k) => (
              <View key={k} style={x.tyre}>
                <Text style={x.label}>{k.toUpperCase()}</Text>
                <Text style={[x.value, psi(k) === '--' && { color: C.faint }]}>{psi(k)}</Text>
                <Text style={x.unit}>{u === 'imperial' ? 'PSI' : 'BAR'}</Text>
              </View>
            ))}
          </View>
          {!['fl', 'fr', 'rl', 'rr'].some((k) => v[`tp_${k}`] != null) && <Text style={x.note}>No TPMS reading from the car yet (needs a mapped Mode 22 channel).</Text>}
        </View>
      </View>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 12 },
  title: { color: C.dim, fontFamily: F.head, fontSize: 10, letterSpacing: 1.6 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 },
  label: { color: C.dim, fontFamily: F.label, fontSize: 12, flexShrink: 1 },
  value: { color: C.text, fontFamily: F.mono, fontSize: 16, fontVariant: ['tabular-nums'] },
  unit: { color: C.dim, fontFamily: F.monoMed, fontSize: 10 },
  track: { height: 3, borderRadius: 2, backgroundColor: 'rgba(148,163,184,0.16)', marginTop: 5, overflow: 'hidden' },
  fill: { height: 3, borderRadius: 2, backgroundColor: C.accent },
  tyre: { flex: 1, alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel2, paddingVertical: 8 },
  note: { color: C.faint, fontFamily: F.label, fontSize: 11, marginTop: 8 },
}));
