import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getSamples, listMods, listTrips, ModEntry, TripSummary } from '../db/trips';
import { ABKind, ABResult, compareSetups, guessKind, PullAB, pullMetrics, Stat } from '../telemetry/abtest';
import { Button, Chips } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';

/** Setup A/B test: pick a mod from the log; comparable pulls before vs after, side by side. */
export function SetupAB({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const x = useS();
  const u = useUnits();
  const [mods, setMods] = useState<ModEntry[]>([]);
  const [pick, setPick] = useState<number | null>(null);
  const [kind, setKind] = useState<ABKind>('power');
  const [pulls, setPulls] = useState<PullAB[] | null>(null);
  const [progress, setProgress] = useState('');

  useEffect(() => {
    if (!visible) return;
    listMods().then((m) => { const ms = m.filter((e) => e.kind === 'mod'); setMods(ms); if (ms[0]) { setPick(ms[0].id); setKind(guessKind(ms[0].title)); } }).catch(() => undefined);
    (async () => {
      setPulls(null);
      const trips = (await listTrips(false)).filter((t) => (t.pulls?.length ?? 0) > 0 && t.source !== 'sim' && t.source !== 'phone' && t.source !== 'watch');
      const out: PullAB[] = [];
      for (let i = 0; i < trips.length; i++) {
        const t: TripSummary = trips[i];
        if (t.pullAB) { out.push(...t.pullAB); continue; }
        setProgress(`Analysing older trip ${i + 1} of ${trips.length}…`);
        const s = await getSamples(t.id);
        out.push(...t.pulls!.map((p) => pullMetrics(t.id, s, p, t.ambientC ?? null)));
      }
      setProgress('');
      setPulls(out);
    })().catch(() => setPulls([]));
  }, [visible]);

  const mod = mods.find((m) => m.id === pick) ?? null;
  const result: ABResult | null = useMemo(() => {
    if (!pulls || !mod) return null;
    const sorted = [...mods].sort((a, b) => a.at - b.at);
    const i = sorted.findIndex((m) => m.id === mod.id);
    const prev = sorted[i - 1]?.at ?? 0, next = sorted[i + 1]?.at ?? Infinity;
    return compareSetups(pulls.filter((p) => p.t >= prev && p.t < mod.at), pulls.filter((p) => p.t >= mod.at && p.t < next), kind);
  }, [pulls, mod, kind, mods]);

  const temp = (c: number) => `${fmt.temp(c, u).toFixed(0)}${fmt.tempUnit(u)}`;
  const val = (st: Stat, unit: string, abs = false) => {
    if (!st) return '--';
    const f = (v: number) => unit === '°C' ? (abs ? fmt.temp(v, u).toFixed(0) : u === 'imperial' ? (v * 9 / 5).toFixed(1) : v.toFixed(1)) : unit === 's' ? v.toFixed(2) : unit === 'rpm' ? Math.round(v).toLocaleString() : unit === 'ms' ? Math.round(v).toString() : v.toFixed(1);
    return `${f(st.median)}  (${f(st.min)}–${f(st.max)}, n=${st.n})`;
  };
  const unitLabel = (unit: string) => unit === '°C' ? (u === 'imperial' ? '°F' : '°C') : unit;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={x.title}>SETUP A/B TEST</Text>
          <Text style={x.close} onPress={onClose}>✕</Text>
        </View>
        <Text style={x.hint}>Pick a mod from your Garage log. ZLink compares full-throttle pulls before it (A) with pulls after it (B), only in the same gear, at similar outside temperature and on flat road.</Text>
        {!mods.length && <Text style={x.empty}>No mods logged yet. Add one in Garage → My Vehicle → Mods, setup & fuel log (for example "Z1 intake"), then drive a few pulls before and after.</Text>}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }} contentContainerStyle={{ gap: 6 }}>
          {mods.map((m) => (
            <Pressable key={m.id} onPress={() => { setPick(m.id); setKind(guessKind(m.title)); }} style={[x.chip, pick === m.id && { borderColor: C.accent, backgroundColor: C.accent + '22' }]}>
              <Text style={[x.chipText, pick === m.id && { color: C.accent }]}>{m.title}</Text>
              <Text style={x.chipDate}>{new Date(m.at).toLocaleDateString()}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {mod && <View style={{ marginTop: 10 }}><Chips value={kind} options={[{ key: 'power', label: 'INTAKE / POWER' }, { key: 'cooling', label: 'HEAT EXCHANGER / COOLING' }]} onChange={setKind} /></View>}
        {!pulls && <View style={{ marginTop: 20, alignItems: 'center' }}><ActivityIndicator color={C.accent} /><Text style={x.hint}>{progress || 'Loading pulls…'}</Text></View>}
        {result && mod && (
          <View style={x.card}>
            <View style={x.headRow}>
              <Text style={[x.h, { flex: 1.3 }]}>METRIC</Text>
              <Text style={[x.h, { flex: 1 }]}>A · BEFORE</Text>
              <Text style={[x.h, { flex: 1 }]}>B · {mod.title.toUpperCase().slice(0, 14)}</Text>
            </View>
            {result.rows.map((r) => {
              const d = r.a && r.b ? r.b.median - r.a.median : null;
              const good = d == null ? null : r.better === 'lower' ? d < 0 : d > 0;
              return (
                <View key={r.key} style={x.row}>
                  <View style={{ flex: 1.3 }}>
                    <Text style={x.k}>{r.label}</Text>
                    <Text style={x.unit}>{unitLabel(r.unit)}{d != null ? '  ' : ''}{d != null && <Text style={{ color: good ? C.good : C.hot }}>{d > 0 ? '+' : ''}{r.unit === '°C' && u === 'imperial' ? (d * 9 / 5).toFixed(1) : r.unit === 's' ? d.toFixed(2) : r.unit === 'rpm' || r.unit === 'ms' ? Math.round(d) : d.toFixed(1)} {good ? 'better' : 'worse'}</Text>}</Text>
                  </View>
                  <Text style={[x.v, { flex: 1 }]}>{val(r.a, r.unit, r.key === 'catStart')}</Text>
                  <Text style={[x.v, { flex: 1 }]}>{val(r.b, r.unit, r.key === 'catStart')}</Text>
                </View>
              );
            })}
            <View style={x.row}>
              <Text style={[x.k, { flex: 1.3 }]}>Conditions</Text>
              {[result.a, result.b].map((sd, i) => (
                <Text key={i} style={[x.v, { flex: 1 }]}>
                  {sd.n} pulls · {sd.trips.length} trips{'\n'}{result.gear ? `${result.gear === 3 ? '3rd' : '4th'} gear` : 'any gear'}{sd.ambient ? ` · ${temp(sd.ambient.median)}` : ''}{sd.slope ? ` · ${sd.slope.median.toFixed(1)}% slope` : ''}
                </Text>
              ))}
            </View>
            {result.note && <Text style={[x.hint, { color: C.accent }]}>{result.note}</Text>}
            <Text style={x.hint}>Median, then the spread (min–max) and number of pulls. Differences inside the spread can be noise; more pulls on each side make it clearer.</Text>
          </View>
        )}
        <Button title="CLOSE" kind="ghost" onPress={onClose} style={{ marginTop: 16 }} />
      </ScrollView>
    </Modal>
  );
}

const useS = themed(() => StyleSheet.create({
  title: { color: C.text, fontFamily: F.label, fontSize: 20, letterSpacing: 2 },
  close: { color: C.dim, fontSize: 22, padding: 6 },
  hint: { color: C.dim, fontSize: 12, lineHeight: 17, marginTop: 8 },
  empty: { color: C.text, fontSize: 13, marginTop: 14 },
  chip: { borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  chipText: { color: C.text, fontFamily: F.label, fontSize: 12 },
  chipDate: { color: C.faint, fontFamily: F.mono, fontSize: 10 },
  card: { backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 14 },
  headRow: { flexDirection: 'row', gap: 8, paddingBottom: 6, borderBottomWidth: 1, borderColor: C.line },
  h: { color: C.accent, fontFamily: F.label, fontSize: 10, letterSpacing: 1 },
  row: { flexDirection: 'row', gap: 8, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  k: { color: C.text, fontSize: 13 },
  unit: { color: C.faint, fontFamily: F.mono, fontSize: 10, marginTop: 2 },
  v: { color: C.text, fontFamily: F.mono, fontSize: 11 },
}));
