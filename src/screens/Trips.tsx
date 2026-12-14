import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { C, F, pushColor, RADIUS, themed } from '../ui/theme';
import { Chips, PushRing, RouteSilhouette } from '../ui/components';
import { filterTrips, TRIP_FILTERS, TripFilter } from '../telemetry/tripFilter';
import { fmt, useUnits } from '../ui/units';
import { listMods, listTrips, ModEntry, TripSummary } from '../db/trips';
import { useEngineSel } from './useEngine';

export function Trips({ open }: { open: (t: TripSummary) => void }) {
  const u = useUnits();
  const st = useEngineSel((e) => ({ recording: e.recording }));
  const t = useS();
  const [all, setAll] = useState<TripSummary[]>([]);
  const [hideShort, setHideShort] = useState(true);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<TripFilter>('all');
  const [mods, setMods] = useState<ModEntry[]>([]);
  const load = useCallback(async () => { setLoading(true); setAll(await listTrips().catch(() => [])); setMods(await listMods().catch(() => [])); setLoading(false); }, []);
  useEffect(() => { load(); }, [load, st.recording]);
  const pool = filterTrips(all, filter, mods);
  const trips = hideShort ? pool.filter((x) => !x.short) : pool;
  const shortCount = pool.length - pool.filter((x) => !x.short).length;

  const total = trips.reduce((a, t) => a + t.distanceKm, 0);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.accent} />}>
      <Text style={t.h1}>TRIPS</Text>
      <View style={[t.card, t.summary]}>
        <Sum v={String(trips.length)} l="DRIVES" />
        <Sum v={fmt.dist(total, u).toFixed(0)} l={fmt.distUnit(u).toUpperCase()} />
        <Sum v={trips.length ? fmt.speed(Math.max(...trips.map((x) => x.maxSpeed)), u).toFixed(0) : '--'} l={`TOP ${fmt.speedUnit(u).toUpperCase()}`} />
        <Sum v={trips.length ? Math.max(...trips.map((x) => x.maxG)).toFixed(2) : '--'} l="PEAK G" c={C.accent2} />
        <Sum v={trips.length ? String(Math.max(...trips.map((x) => x.hardScore))) : '--'} l="BEST PUSH" c={C.accent} />
      </View>
      <View style={{ marginBottom: 8 }}>
        <Chips value={filter} options={TRIP_FILTERS} onChange={setFilter} />
      </View>
      {filter === 'sinceMod' && !mods.some((m) => m.kind === 'mod') && <Text style={{ color: C.faint, fontSize: 12, marginBottom: 6 }}>No mods logged yet (Garage → Mods), so this shows every trip.</Text>}
      {shortCount > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: C.dim, fontSize: 12, fontFamily: F.label, flex: 1 }}>Hide {shortCount} short errand{shortCount > 1 ? 's' : ''} (under 0.5 mi or 2 min)</Text>
          <Switch value={hideShort} onValueChange={setHideShort} trackColor={{ true: C.accent }} />
        </View>
      )}
      {st.recording && <View style={[t.card, { borderColor: C.hot }]}><Text style={{ color: C.hot, fontFamily: F.head, letterSpacing: 1.5, textShadowColor: C.hot, textShadowRadius: 8 }}>● REC  Recording a trip now</Text></View>}
      {!trips.length && !st.recording && (
        <View style={t.card}><Text style={{ color: C.dim }}>No trips yet. Trips record automatically once you're connected and moving. Try the demo drive in Garage.</Text></View>
      )}
      {trips.map((trip) => {
        const best60 = trip.runs?.find((r) => r.kind === '0-60 mph');
        const d = new Date(trip.startedAt);
        const mins = Math.round(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 60000);
        return (
          <Pressable key={trip.id} onPress={() => open(trip)} style={({ pressed }) => [t.card, pressed && { opacity: 0.7 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={t.sil}><RouteSilhouette shape={trip.shape} width={64} height={52} color={pushColor(trip.hardScore)} /></View>
              <View style={{ flex: 1 }}>
                <Text style={t.date}>{d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()}</Text>
                <Text style={t.time}>{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {mins} MIN · {(trip.mode ?? 'daily').toUpperCase()}{trip.short ? ' · ERRAND' : ''}</Text>
                {best60 ? <Text style={[t.time, { color: C.accent }]}>0-60 {best60.seconds.toFixed(2)}s</Text> : null}
              </View>
              <PushRing score={trip.hardScore} size={56} />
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

const Sum = ({ v, l, c }: { v: string; l: string; c?: string }) => { const t = useS(); return (
  <View style={{ flex: 1, alignItems: 'center' }}>
    <Text style={[t.statV, { fontSize: 16 }, c ? { color: c } : null]}>{v}</Text>
    <Text style={[t.statL, { fontSize: 8 }]}>{l}</Text>
  </View>
); };

const Stat = ({ v, l }: { v: string; l: string }) => { const t = useS(); return (
  <View style={{ flex: 1 }}>
    <Text style={t.statV}>{v}</Text>
    <Text style={t.statL}>{l}</Text>
  </View>
); };

const useS = themed(() => StyleSheet.create({
  h1: { color: C.text, fontSize: 26, fontFamily: F.head, letterSpacing: 2, marginBottom: 4 },
  p: { color: C.dim, fontSize: 13, fontFamily: F.label, marginBottom: 8 },
  card: { backgroundColor: C.panel, borderRadius: RADIUS, padding: 14, borderWidth: 1, borderColor: C.line, borderTopColor: 'rgba(255,255,255,0.14)', marginTop: 10 },
  summary: { flexDirection: 'row', paddingVertical: 12, marginBottom: 6 },
  sil: { width: 68, height: 56, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.35)', borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  date: { color: C.text, fontSize: 15, fontFamily: F.head, letterSpacing: 1 },
  time: { color: C.dim, fontSize: 11, fontFamily: F.label, letterSpacing: 0.8, marginTop: 2 },
  stats: { flexDirection: 'row', marginTop: 12, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10 },
  statV: { color: C.text, fontSize: 17, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  statL: { color: C.dim, fontSize: 9, fontFamily: F.label, letterSpacing: 1, marginTop: 2 },
}));
