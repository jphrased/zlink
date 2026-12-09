import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { C, heat, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { listTrips, TripSummary } from '../db/trips';
import { useEngine } from './useEngine';

export function Trips({ open }: { open: (t: TripSummary) => void }) {
  const u = useUnits();
  const st = useEngine();
  const t = useS();
  const [all, setAll] = useState<TripSummary[]>([]);
  const [hideShort, setHideShort] = useState(true);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => { setLoading(true); setAll(await listTrips().catch(() => [])); setLoading(false); }, []);
  useEffect(() => { load(); }, [load, st.recording]);
  const trips = hideShort ? all.filter((x) => !x.short) : all;
  const shortCount = all.length - all.filter((x) => !x.short).length;

  const total = trips.reduce((a, t) => a + t.distanceKm, 0);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.accent} />}>
      <Text style={t.h1}>Trips</Text>
      <Text style={t.p}>{trips.length} drives · {fmt.dist(total, u).toFixed(0)} {fmt.distUnit(u)} logged</Text>
      {shortCount > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: C.dim, fontSize: 13 }}>Hide {shortCount} short errand{shortCount > 1 ? 's' : ''} (under 0.5 mi or 2 min)</Text>
          <Switch value={hideShort} onValueChange={setHideShort} trackColor={{ true: C.accent }} />
        </View>
      )}
      {st.recording && <View style={[t.card, { borderColor: C.hot }]}><Text style={{ color: C.hot, fontWeight: '800' }}>● Recording a trip now</Text></View>}
      {!trips.length && !st.recording && (
        <View style={t.card}><Text style={{ color: C.dim }}>No trips yet. Trips record automatically once you're connected and moving. Try the demo drive in Garage.</Text></View>
      )}
      {trips.map((trip) => {
        const best60 = trip.runs?.find((r) => r.kind === '0-60 mph');
        const d = new Date(trip.startedAt);
        const mins = Math.round(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 60000);
        return (
          <Pressable key={trip.id} onPress={() => open(trip)} style={({ pressed }) => [t.card, pressed && { opacity: 0.7 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View>
                <Text style={t.date}>{d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</Text>
                <Text style={t.time}>{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {mins} min · {trip.mode ?? 'daily'}{trip.short ? ' · errand' : ''}{best60 ? ` · 0-60 ${best60.seconds.toFixed(2)}s` : ''}</Text>
              </View>
              <View style={[t.score, { borderColor: heat(trip.hardScore / 100) }]}>
                <Text style={[t.scoreNum, { color: heat(trip.hardScore / 100) }]}>{trip.hardScore}</Text>
                <Text style={t.scoreLbl}>PUSH</Text>
              </View>
            </View>
            <View style={t.stats}>
              <Stat v={fmt.dist(trip.distanceKm, u).toFixed(1)} l={fmt.distUnit(u)} />
              <Stat v={fmt.speed(trip.maxSpeed, u).toFixed(0)} l={`top ${fmt.speedUnit(u)}`} />
              <Stat v={trip.maxG.toFixed(2)} l="peak g" />
              <Stat v={fmt.boost(trip.maxBoost, u).toFixed(u === 'imperial' ? 1 : 2)} l={`${fmt.boostUnit(u)} boost`} />
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const Stat = ({ v, l }: { v: string; l: string }) => { const t = useS(); return (
  <View style={{ flex: 1 }}>
    <Text style={t.statV}>{v}</Text>
    <Text style={t.statL}>{l}</Text>
  </View>
); };

const useS = themed(() => StyleSheet.create({
  h1: { color: C.text, fontSize: 30, fontWeight: '900', marginBottom: 6 },
  p: { color: C.dim, fontSize: 14, marginBottom: 8 },
  card: { backgroundColor: C.panel, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  date: { color: C.text, fontSize: 17, fontWeight: '800' },
  time: { color: C.dim, fontSize: 13, marginTop: 2 },
  score: { width: 58, height: 58, borderRadius: 29, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  scoreNum: { fontSize: 20, fontWeight: '900' },
  scoreLbl: { color: C.dim, fontSize: 8, fontWeight: '800', letterSpacing: 1 },
  stats: { flexDirection: 'row', marginTop: 14, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 12 },
  statV: { color: C.text, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statL: { color: C.dim, fontSize: 11, marginTop: 2 },
}));
