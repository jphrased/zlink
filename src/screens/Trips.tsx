import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { C, F, RADIUS, themed } from '../ui/theme';
import { Chips, PushRing, RouteSilhouette, ScreenHeader, StatPill } from '../ui/components';
import { filterTrips, TRIP_FILTERS, TripFilter } from '../telemetry/tripFilter';
import { fmt, useUnits } from '../ui/units';
import { getBookmarks, getTripEvents, listMods, listTrips, ModEntry, TripSummary } from '../db/trips';
import { captureLabels, DriveMoment, lastDriveMoments, pickLastDrive } from '../telemetry/lastDrive';
import { useEngineSel } from './useEngine';
import { plausibleCarG } from '../telemetry/gForce';

export function Trips({ open }: { open: (t: TripSummary, moment?: DriveMoment) => void }) {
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

  const peakG = trips.length ? Math.max(...trips.map((x) => x.maxG)) : null;
  const suspectPeak = peakG != null && !plausibleCarG(peakG);
  const total = trips.reduce((a, t) => a + t.distanceKm, 0);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.accent} />}>
      <ScreenHeader title="TRIPS" sub={`${trips.length} DRIVE${trips.length === 1 ? '' : 'S'} · ${fmt.dist(total, u).toFixed(0)} ${fmt.distUnit(u).toUpperCase()}`} />
      <LastDrive trips={all} open={open} />
      <View style={[t.card, t.summary]}>
        <Sum v={String(trips.length)} l="DRIVES" />
        <Sum v={fmt.dist(total, u).toFixed(0)} l={fmt.distUnit(u).toUpperCase()} />
        <Sum v={trips.length ? fmt.speed(Math.max(...trips.map((x) => x.maxSpeed)), u).toFixed(0) : '--'} l={`TOP ${fmt.speedUnit(u).toUpperCase()}`} />
        <Sum v={peakG != null ? peakG.toFixed(2) : '--'} l={suspectPeak ? 'PEAK G?' : 'PEAK G'} c={suspectPeak ? C.warn : C.accent2} />
        <Sum v={trips.length ? String(Math.max(...trips.map((x) => x.hardScore))) : '--'} l="BEST PUSH" c={C.accent} />
      </View>
      {suspectPeak && <Text style={{ color: C.warn, fontSize: 11, marginBottom: 8 }}>Peak G exceeds the vehicle plausibility limit. Original recording preserved; treat it as suspect.</Text>}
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
              <View style={t.sil}>
                {[0.25, 0.5, 0.75].map((k) => <View key={k} style={[t.gridV, { left: `${k * 100}%` }]} />)}
                {[0.33, 0.66].map((k) => <View key={k} style={[t.gridH, { top: `${k * 100}%` }]} />)}
                <RouteSilhouette shape={trip.shape} width={84} height={68} color={C.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={t.date}>{d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()}</Text>
                <Text style={t.time}>{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {mins} MIN · {(trip.mode ?? 'daily').toUpperCase()}{trip.short ? ' · ERRAND' : ''}{trip.source === 'sim' ? <Text style={{ color: C.warn }}> · DEMO · SIMULATED</Text> : null}</Text>
                {best60 ? <Text style={[t.time, { color: C.accent }]}>0-60 {best60.seconds.toFixed(2)}s</Text> : null}
              </View>
              <PushRing score={trip.hardScore} size={56} />
            </View>
            <View style={t.stats}>
              <StatPill label="DISTANCE" value={fmt.dist(trip.distanceKm, u).toFixed(1)} unit={fmt.distUnit(u)} />
              <StatPill label="PEAK BOOST" value={fmt.boost(trip.maxBoost, u).toFixed(u === 'imperial' ? 1 : 2)} unit={fmt.boostUnit(u)} color={C.accent2} />
              <StatPill label={plausibleCarG(trip.maxG) ? "MAX G" : "MAX G?"} value={trip.maxG.toFixed(2)} unit="g" />
              <StatPill label="TOP" value={fmt.speed(trip.maxSpeed, u).toFixed(0)} unit={fmt.speedUnit(u)} />
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const KIND_TAG: Record<DriveMoment['kind'], { label: string; color: () => string }> = {
  bookmark: { label: 'BOOKMARK', color: () => C.accent }, issue: { label: 'ISSUE', color: () => C.hot },
  shift: { label: 'SHIFT', color: () => C.warn }, gap: { label: 'GAP', color: () => C.dim },
};

/** Last Drive: the newest finished real trip (demo drives excluded), a recap from local data and up to 3 moments. */
function LastDrive({ trips, open }: { trips: TripSummary[]; open: (t: TripSummary, m?: DriveMoment) => void }) {
  const u = useUnits();
  const t = useS();
  const last = pickLastDrive(trips);
  const [extra, setExtra] = useState<{ id: number; labels: string[]; moments: DriveMoment[] } | null>(null);
  useEffect(() => {
    if (!last) return;
    let alive = true;
    Promise.all([getBookmarks(last.id).catch(() => [] as number[]), getTripEvents(last.id).catch(() => [])]).then(([bm, ev]) => {
      if (alive) setExtra({ id: last.id, labels: captureLabels(last, ev), moments: lastDriveMoments(last, bm, ev) });
    });
    return () => { alive = false; };
  }, [last?.id]);
  if (!last) return null;
  const x = extra?.id === last.id ? extra : null;
  const mins = Math.max(1, Math.round(((last.endedAt ?? last.startedAt) - last.startedAt) / 60000));
  const d = new Date(last.startedAt);
  return (
    <View style={[t.card, { borderColor: 'rgba(56,189,248,0.35)' }]}>
      <Pressable onPress={() => open(last)} accessibilityLabel="Open the last drive">
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={t.ldK}>LAST DRIVE</Text>
          <Text style={{ color: C.accent, fontFamily: F.label, fontSize: 11, letterSpacing: 1 }}>REPLAY ›</Text>
        </View>
        <Text style={t.date}>{d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()} · {d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</Text>
        <Text style={t.time}>{mins} MIN{last.distanceKm > 0.05 ? ` · ${fmt.dist(last.distanceKm, u).toFixed(1)} ${fmt.distUnit(u).toUpperCase()}` : ''} · {(last.mode ?? 'daily').toUpperCase()}</Text>
        <Text style={[t.time, { color: x && x.labels.length ? C.warn : C.good }]}>{x ? (x.labels.length ? x.labels.join(' · ') : 'GPS route and OBD recorded · no link drops logged') : ' '}</Text>
      </Pressable>
      {x && x.moments.length > 0 && <Text style={[t.ldK, { marginTop: 10 }]}>MOMENTS</Text>}
      {x?.moments.map((m) => (
        <Pressable key={m.id} onPress={() => open(last, m)} style={({ pressed }) => [t.mRow, pressed && { opacity: 0.6 }]} accessibilityLabel={`Open ${m.label}`}>
          <Text style={[t.mTag, { color: KIND_TAG[m.kind].color(), borderColor: KIND_TAG[m.kind].color() }]}>{KIND_TAG[m.kind].label}</Text>
          <Text style={t.mLabel} numberOfLines={1}>{m.label}</Text>
          <Text style={{ color: C.accent, fontFamily: F.head }}>›</Text>
        </Pressable>
      ))}
      {x && !x.moments.length && <Text style={[t.time, { marginTop: 8 }]}>No bookmarks, notable shifts or gaps in this drive. Bookmark from the watch or the Drive view next time.</Text>}
    </View>
  );
}

const Sum = ({ v, l, c }: { v: string; l: string; c?: string }) => { const t = useS(); return (
  <View style={{ flex: 1, alignItems: 'center' }}>
    <Text style={[t.statV, { fontSize: 16 }, c ? { color: c } : null]}>{v}</Text>
    <Text style={[t.statL, { fontSize: 8 }]}>{l}</Text>
  </View>
); };

const useS = themed(() => StyleSheet.create({
  h1: { color: C.text, fontSize: 26, fontFamily: F.head, letterSpacing: 2, marginBottom: 4 },
  p: { color: C.dim, fontSize: 13, fontFamily: F.label, marginBottom: 8 },
  card: { backgroundColor: C.panel, borderRadius: RADIUS, padding: 14, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, marginTop: 10 },
  summary: { flexDirection: 'row', paddingVertical: 12, marginBottom: 6 },
  sil: { width: 88, height: 72, borderRadius: 12, backgroundColor: 'rgba(8,13,24,0.75)', borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  gridV: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(148,163,184,0.08)' },
  gridH: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: 'rgba(148,163,184,0.08)' },
  date: { color: C.text, fontSize: 15, fontFamily: F.head, letterSpacing: 1 },
  time: { color: C.dim, fontSize: 11, fontFamily: F.label, letterSpacing: 0.8, marginTop: 2 },
  stats: { flexDirection: 'row', gap: 6, marginTop: 12 },
  ldK: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2, marginBottom: 4 },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, borderTopWidth: 1, borderTopColor: C.line },
  mTag: { fontFamily: F.label, fontSize: 9, letterSpacing: 1, borderWidth: 1, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1, minWidth: 66, textAlign: 'center' },
  mLabel: { color: C.text, fontFamily: F.label, fontSize: 13, flex: 1 },
  statV: { color: C.text, fontSize: 17, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  statL: { color: C.dim, fontSize: 9, fontFamily: F.label, letterSpacing: 1, marginTop: 2 },
}));
