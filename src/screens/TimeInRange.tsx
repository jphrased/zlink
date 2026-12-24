import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Sample } from '../telemetry/types';
import type { AirSource, IatLocation } from '../../packages/telemetry-core/src/chargeAir';
import { airMetric, METRICS, MetricKey, mmss, timeInRange } from '../telemetry/histogram';
import { Chips } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';

type View3 = 'time' | 'pct' | 'count';
const ORDER: MetricKey[] = ['oil', 'cat', 'coolant', 'boost', 'rpm', 'throttle'];

/** AiM-style time-in-range drawer: buckets in mm:ss / % / samples, plus the longest excursion per upper bucket. */
export function TimeInRange({ samples, metric, airSource, iatLocation, onClose, onJump }: {
  samples: Sample[]; metric: MetricKey | null; onClose: () => void;
  /** what this trip's air sensor measured, and where PID 0F sat */
  airSource: AirSource; iatLocation?: IatLocation;
  onJump: (startIdx: number, endIdx: number, focus: string) => void;
}) {
  const x = useS();
  const u = useUnits();
  const [m, setM] = useState<MetricKey>(metric ?? 'oil');
  const [view, setView] = useState<View3>('time');
  React.useEffect(() => { if (metric) setM(metric); }, [metric]);
  const air = useMemo(() => airMetric(airSource, iatLocation), [airSource, iatLocation]);
  const def = m === 'cat' ? air : METRICS[m];
  const h = useMemo(() => timeInRange(samples, m, def), [samples, m, def]);
  const colors: Record<string, string> = { cold: C.cold, ok: C.good, warm: C.accent, hot: '#FF7A1A', crit: C.hot, dim: C.faint };
  const val = (v: number) => {
    if (!Number.isFinite(v)) return '';
    switch (def.unitKind) {
      case 'temp': return `${fmt.temp(v, u).toFixed(0)}${fmt.tempUnit(u)}`;
      case 'boost': return `${fmt.boost(v, u).toFixed(u === 'imperial' ? 0 : 1)} ${fmt.boostUnit(u)}`;
      case 'rpm': return `${Math.round(v).toLocaleString()}`;
      case 'pct': return `${Math.round(v)}%`;
    }
  };
  const range = (b: { min: number; max: number }) => (!Number.isFinite(b.min) ? `< ${val(b.max)}` : !Number.isFinite(b.max) ? `> ${val(b.min)}` : `${val(b.min)}–${val(b.max)}`);
  const focus = m === 'cat' ? 'cat' : m === 'oil' || m === 'coolant' ? 'oil' : m;
  const maxPct = Math.max(1, ...h.buckets.map((b) => b.pct));
  return (
    <Modal visible={metric != null} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={x.scrim} onPress={onClose} />
      <View style={x.sheet}>
        <View style={x.grab} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {ORDER.map((k) => (
            <Pressable key={k} onPress={() => setM(k)} style={[x.tab, m === k && x.tabOn]}>
              <Text style={[x.tabT, m === k && { color: C.bg }]}>{(k === 'cat' ? air : METRICS[k]).name.toUpperCase()}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <View style={{ marginTop: 12 }}>
          <Chips value={view} options={[{ key: 'time', label: 'Time' }, { key: 'pct', label: '%' }, { key: 'count', label: 'Samples' }]} onChange={setView} />
        </View>
        <Text style={x.meta}>ACTIVE {mmss(h.totalMs)}{h.excludedMs > 0 ? ` · ${mmss(h.excludedMs)} OF DROPOUTS EXCLUDED` : ''} · {h.totalSamples.toLocaleString()} SAMPLES</Text>
        {h.totalSamples === 0 ? <Text style={x.empty}>This trip has no {def.name.toLowerCase()} data.</Text> : h.buckets.map((b, i) => (
          <View key={i} style={x.row}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={[x.bLabel, { color: colors[b.color] }]}>{b.label.toUpperCase()} <Text style={x.bRange}>{range(b)}</Text></Text>
              <Text style={x.bVal}>{view === 'time' ? mmss(b.ms) : view === 'pct' ? `${b.pct.toFixed(1)}%` : b.samples.toLocaleString()}</Text>
            </View>
            <View style={x.track}><View style={[x.bar, { width: `${(b.pct / maxPct) * 100}%`, backgroundColor: colors[b.color] }]} /></View>
            {b.excursion && (
              <View style={x.exc}>
                <Text style={x.excT}>Longest: {mmss(b.excursion.durationMs)} straight, peak {val(b.excursion.peakValue)}</Text>
                <Pressable onPress={() => { onJump(b.excursion!.startIdx, b.excursion!.endIdx, focus); onClose(); }} hitSlop={8}>
                  <Text style={x.jump}>JUMP TO EXCURSION →</Text>
                </Pressable>
              </View>
            )}
          </View>
        ))}
        <Text style={x.fine}>Time is summed from real timestamps between frames. Any gap over 0.5 s (Bluetooth dropout) is left out, so changing poll rates don't skew the totals.</Text>
      </View>
    </Modal>
  );
}

const useS = themed(() => StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, borderColor: C.line, padding: 16, paddingBottom: 34, maxHeight: '82%' },
  grab: { alignSelf: 'center', width: 42, height: 4, borderRadius: 2, backgroundColor: C.line, marginBottom: 12 },
  tab: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: C.line },
  tabOn: { backgroundColor: C.accent, borderColor: C.accent },
  tabT: { color: C.text, fontFamily: F.label, fontSize: 11, letterSpacing: 1 },
  meta: { color: C.faint, fontFamily: F.label, fontSize: 10, letterSpacing: 1, marginTop: 12, marginBottom: 4 },
  empty: { color: C.dim, marginTop: 16 },
  row: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 8 },
  bLabel: { fontFamily: F.label, fontSize: 13, letterSpacing: 1 },
  bRange: { color: C.dim, fontFamily: F.mono, fontSize: 11, letterSpacing: 0 },
  bVal: { color: C.text, fontFamily: F.mono, fontSize: 16 },
  track: { height: 6, borderRadius: 3, backgroundColor: C.panel2, marginTop: 8, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3 },
  exc: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 8 },
  excT: { color: C.dim, fontSize: 12, flex: 1 },
  jump: { color: C.accent, fontFamily: F.label, fontSize: 11, letterSpacing: 1 },
  fine: { color: C.faint, fontSize: 11, lineHeight: 16, marginTop: 12 },
}));
