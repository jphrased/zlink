/**
 * Live tab views (2026-12-21 redesign): the Showroom | Drive | Telemetry switch, the parked readiness card,
 * the glanceable Drive view and the Last Drive shortcut. Views are presentation only: they read the one engine
 * state and never start, stop or reset anything (rules in src/ui/liveView.ts).
 */
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { C, F, RADIUS, SLATE, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { setSettings, useSettings } from '../telemetry/settings';
import { useEngineSel } from './useEngine';
import { gearLabel } from '../telemetry/gearSelect';
import { LIVE_VIEWS, LiveView } from '../ui/liveView';
import { initWatch, watchAvailable, watchLastHeard, watchNative } from '../wear/watchBridge';
import { WatchLink, watchLink } from '../wear/watchLink';
import { getTripEvents, listTrips, TripSummary } from '../db/trips';
import { captureLabels, pickLastDrive } from '../telemetry/lastDrive';
import { autoConnectText } from '../telemetry/autoConnect';
import { autoConnect } from '../telemetry/engine';
import { DriveCluster, Bevel } from './DriveCluster';
import { ShiftHud } from './LiveWidgets';
import { finiteReading } from '../ui/driveCluster';

const INK = SLATE.canvas; // dark text on an ice-cyan fill (both themes)

/** Watch label for Coach / Live / Garage, re-checked every 2 s (Bluetooth link every 10 s while watch cues are on). */
export function useWatchLink(): WatchLink {
  const set = useSettings();
  const activeSession = useEngineSel((e) => ({ active: e.status === 'live' || e.recording }), 500).active;
  const make = () => watchLink({ enabled: set.watch, native: watchNative(), paired: watchAvailable(), lastHeard: watchLastHeard(), now: Date.now(), activeSession });
  const [w, setW] = useState<WatchLink>(make);
  useEffect(() => {
    let n = 0;
    const tick = () => { if (set.watch && n++ % 5 === 0) initWatch().catch(() => undefined); setW(make()); };
    tick();
    const iv = setInterval(tick, 2000);
    return () => clearInterval(iv);
  }, [set.watch, activeSession]);
  return w;
}

export const toneColor = (t: 'good' | 'warn' | 'off') => (t === 'good' ? C.good : t === 'warn' ? C.warn : C.faint);

/** Showroom | Drive | Telemetry: an underlined tab row, deliberately unlike the drive-mode pill bar under it. */
export function LiveViewSwitch({ value, onChange }: { value: LiveView; onChange: (v: LiveView) => void }) {
  const d = useS();
  return (
    <View style={[d.switch, value === 'drive' && d.arcSwitch]} accessibilityRole="tablist">
      {LIVE_VIEWS.map((v) => {
        const on = v.key === value;
        return (
          <Pressable key={v.key} onPress={() => onChange(v.key)} style={[d.swItem, value === 'drive' && d.arcTab]} hitSlop={4} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${v.label} view`}>
            {value === 'drive' && <Bevel kind="tab" color={C.accent} active={on}/>}
            <Text style={[d.swT, value === 'drive' && { paddingBottom: 0, letterSpacing: 0.8 }, on && { color: C.text }]}>{v.label.toUpperCase()}</Text>
            {value !== 'drive' && <View style={[d.swBar, on && { backgroundColor: C.accent }]} />}
          </Pressable>
        );
      })}
    </View>
  );
}

function adapterLine(st: { status: string; reconnecting: boolean; source: string }, lastAdapter: boolean) {
  const kind = engine.connectKind;
  if (st.reconnecting) return { text: 'Reconnecting…', tone: 'warn' as const };
  if (st.status === 'live') {
    if (kind === 'sim') return { text: 'Demo drive · simulated', tone: 'warn' as const };
    if (kind === 'phone') return { text: 'Phone sensors only · no OBD', tone: 'warn' as const };
    return { text: st.source ? st.source.replace(/\s*\(.*\)$/, '') : 'OBD adapter', tone: 'good' as const };
  }
  if (st.status === 'connecting') return { text: 'Connecting…', tone: 'warn' as const };
  if (st.status === 'error') return { text: 'Connection failed', tone: 'warn' as const };
  return { text: lastAdapter ? 'Saved adapter · not connected' : 'No adapter set up', tone: 'off' as const };
}

/** Showroom readiness: adapter, watch and trip capture, each on its own row. */
export function ReadinessCard({ width, onGarage }: { width: number; onGarage: () => void }) {
  const st = useEngineSel((e) => ({ status: e.status, reconnecting: e.reconnecting, source: e.source, recording: e.recording, tripStartedAt: e.tripStartedAt, autoConnect: e.autoConnect }), 500);
  const set = useSettings();
  const w = useWatchLink();
  const d = useS();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const a = adapterLine(st, !!set.lastAdapter);
  const auto = st.status !== 'live' ? autoConnectText(st.autoConnect, set.lastAdapter ? 'saved adapter' : null, Date.now()) : null;
  const secs = st.tripStartedAt ? Math.floor((Date.now() - st.tripStartedAt) / 1000) : 0;
  const rec = st.recording
    ? { text: `Recording · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, tone: 'warn' as const, color: C.hot }
    : st.status === 'live' ? { text: set.autoRecord ? 'Ready · starts with the engine' : 'Ready · tap REC to record', tone: 'good' as const, color: C.good }
    : { text: 'Starts when connected', tone: 'off' as const, color: C.faint };
  return (
    <View style={[d.card, { width }]}>
      <Text style={d.cardLabel}>READY TO DRIVE</Text>
      <Pressable onPress={onGarage} style={d.rRow} accessibilityLabel={`OBD adapter: ${a.text}. Open Garage connections`}>
        <View style={[d.dot, { backgroundColor: toneColor(a.tone) }]} />
        <Text style={d.rKey}>OBD</Text>
        <Text style={d.rVal} numberOfLines={1}>{auto ?? a.text}</Text>
      </Pressable>
      <Pressable onPress={onGarage} style={d.rRow} accessibilityLabel={`Galaxy Watch: ${w.label}. ${w.detail}`}>
        <View style={[d.dot, { backgroundColor: toneColor(w.tone) }]} />
        <Text style={d.rKey}>WATCH</Text>
        <Text style={d.rVal} numberOfLines={1}>{w.label.replace(/^WATCH /, '').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</Text>
      </Pressable>
      <View style={d.rRow} accessibilityLabel={`Trip capture: ${rec.text}`}>
        <View style={[d.dot, { backgroundColor: rec.color }]} />
        <Text style={d.rKey}>TRIP</Text>
        <Text style={d.rVal} numberOfLines={1}>{rec.text}</Text>
      </View>
    </View>
  );
}

/** Last Drive shortcut (Showroom): opens the same recap that heads the Trips tab. */
export function LastDriveShortcut({ width, onOpen }: { width: number; onOpen: () => void }) {
  const d = useS();
  const u = useUnits();
  const recording = useEngineSel((e) => e.recording);
  const [trip, setTrip] = useState<TripSummary | null | undefined>(undefined);
  const [labels, setLabels] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    listTrips().then(async (all) => {
      const t = pickLastDrive(all);
      if (!alive) return;
      setTrip(t);
      if (t) setLabels(captureLabels(t, await getTripEvents(t.id).catch(() => [])));
    }).catch(() => alive && setTrip(null));
    return () => { alive = false; };
  }, [recording]);
  if (trip === undefined) return null;
  const mins = trip ? Math.max(1, Math.round(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 60000)) : 0;
  return (
    <Pressable onPress={onOpen} style={[d.card, { width, flexDirection: 'row', alignItems: 'center', gap: 10 }]} accessibilityLabel="Open Last Drive in Trips">
      <View style={{ flex: 1 }}>
        <Text style={d.cardLabel}>LAST DRIVE</Text>
        {trip ? (
          <>
            <Text style={d.ldMain}>{new Date(trip.startedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · {mins} min{trip.distanceKm > 0.05 ? ` · ${fmt.dist(trip.distanceKm, u).toFixed(1)} ${fmt.distUnit(u)}` : ''}</Text>
            {labels.length > 0 && <Text style={d.ldSub} numberOfLines={1}>{labels.join(' · ')}</Text>}
          </>
        ) : <Text style={d.ldSub}>No recorded drive yet. Trips record once you're connected.</Text>}
      </View>
      <Text style={{ color: C.accent, fontFamily: F.head, fontSize: 18 }}>›</Text>
    </Pressable>
  );
}

/** Live data adapter for the portrait-only cluster. Missing/stale signals remain unavailable. */
export function DriveView({ width, openCoach, onSheet, warning = false }: { width: number; openCoach?: () => void; onSheet: (k: string) => void; warning?: boolean }) {
  const u = useUnits();
  const set = useSettings();
  // Numbers at 10 Hz, cue changes immediately; don't rerender the whole screen at the OBD polling rate.
  const n = useEngineSel((e) => ({ s: e.sample, status: e.status, rec: e.reconnecting, recording: e.recording, neutral: e.neutral, target: e.shiftLight.target, shiftFill: e.shiftLight.fill }), 100);
  const stage = useEngineSel((e) => e.shiftLight.stage);
  const [flash, setFlash] = useState<'b' | 'm' | null>(null);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 900); return () => clearTimeout(t); }, [flash]);
  const live = n.status === 'live' && !n.rec;
  const phone = engine.connectKind === 'phone';
  const sim = engine.connectKind === 'sim' && live;
  const s = n.s, v = s?.v ?? {};
  const current = (k: string, value: number | null | undefined): number | null => {
    if (!live) return null;
    const meta = engine.channelInfo(k);
    return meta.ageMs != null && meta.confidence !== 'STALE' && meta.confidence !== 'UNAVAILABLE' ? finiteReading(value) : null;
  };
  const speedKmh = current('speed', s?.speed);
  const rpm = phone ? null : current('rpm', s?.rpm);
  const gear = gearLabel({ gear: s?.gear, known: rpm != null && speedKmh != null });
  const throttle = phone ? null : current('throttle', s?.throttle);
  const airKey = v.cact != null && set.verifiedSensors.includes('cact') ? 'cact' : 'iat';
  const oil = current('oil', v.oil);
  const coolant = current('coolant', v.coolant);
  const air = current(airKey, v[airKey]);
  const cold = oil != null && oil < set.oilWarmC;
  const activeTarget = rpm != null && speedKmh != null ? n.target : null;
  return <DriveCluster width={width} units={u} r={{
    speedKmh, rpm, gear, throttle, throttleLabel: v.pedal != null ? 'PEDAL' : 'THROTTLE',
    gLon: current('gLon', s?.gLon), target: set.dashShiftRpm, activeTarget,
    stage: activeTarget == null ? 'off' : stage, shiftFill: activeTarget == null ? 0 : n.shiftFill,
    sim, phone, recording: n.recording, neutral: n.neutral && gear === 'N',
    effects: set.driveEffects, warning: warning || cold || (oil != null && oil > set.oilHotC) || (coolant != null && coolant > set.coolantHotC) || (air != null && air > set.catHotC),
    thermal: [
      { key: 'oil', label: 'OIL', c: oil, hot: set.oilHotC, cold },
      { key: 'coolant', label: 'COOLANT', c: coolant, hot: set.coolantHotC },
      { key: airKey, label: airKey === 'cact' ? 'CHARGE AIR' : 'INTAKE AIR', c: air, hot: set.catHotC },
    ],
  }} onSheet={onSheet} onCoach={openCoach}
    onBookmark={() => { engine.bookmark(Date.now()); setFlash('b'); }}
    onMark={() => { engine.markIssue('phone', Date.now()); setFlash('m'); }}
    bookmarked={flash === 'b'} marked={flash === 'm'}
    shiftGuide={live && rpm != null ? <ShiftHud width={width - 22} bare/> : undefined}/>;
}

/** Parked setting: follow motion on/off, shown under the Showroom readiness card. */
export function FollowMotionToggle() {
  const set = useSettings();
  const d = useS();
  return (
    <Pressable onPress={() => setSettings({ liveFollowMotion: !set.liveFollowMotion })} style={d.follow} accessibilityRole="switch" accessibilityState={{ checked: set.liveFollowMotion }}
      accessibilityLabel="Switch to Drive view when the car starts moving">
      <View style={[d.box, set.liveFollowMotion && { backgroundColor: C.accent, borderColor: C.accent }]} />
      <Text style={d.followT}>Switch to Drive view when the car moves</Text>
    </Pressable>
  );
}

/** Parked actions under the readiness card: reconnect / adapter setup / phone-only, the same ones the old CTA offered. */
export function ParkedActions({ width, goGarage }: { width: number; goGarage: () => void }) {
  const st = useEngineSel((e) => ({ status: e.status, phase: e.autoConnect.phase }), 500);
  const set = useSettings();
  if (st.status === 'live' || st.status === 'connecting') return null;
  return (
    <View style={{ width, flexDirection: 'row', gap: 8, marginTop: 8 }}>
      {set.lastAdapter && st.phase !== 'trying' && <SmallBtn label="RECONNECT" primary onPress={() => autoConnect.kick('manual')} />}
      <SmallBtn label={set.lastAdapter ? 'CHANGE ADAPTER' : 'CONNECT YOUR Z'} primary={!set.lastAdapter} onPress={goGarage} />
      <SmallBtn label="PHONE ONLY" onPress={() => engine.connect('phone')} />
    </View>
  );
}

function SmallBtn({ label, primary, onPress }: { label: string; primary?: boolean; onPress: () => void }) {
  const d = useS();
  return (
    <Pressable onPress={onPress} style={[d.pa, primary && { backgroundColor: C.accent, borderColor: C.accent }]} accessibilityRole="button" accessibilityLabel={label.toLowerCase()}>
      <Text style={[d.paT, primary && { color: INK }]} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
    </Pressable>
  );
}

const useS = themed(() => StyleSheet.create({
  switch: { flexDirection: 'row', marginBottom: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  arcSwitch: { borderBottomWidth: 0, gap: 2, marginBottom: 9 },
  arcTab: { minHeight: 36, justifyContent: 'center', paddingTop: 0 },
  swItem: { flex: 1, alignItems: 'center', paddingTop: 4 },
  swT: { color: C.dim, fontFamily: F.head, fontSize: 12, letterSpacing: 1.6, paddingBottom: 6 },
  swBar: { height: 2, alignSelf: 'stretch', marginHorizontal: 18, borderRadius: 1, backgroundColor: 'transparent', marginBottom: -1 },
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 12, marginTop: 10 },
  cardLabel: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2, marginBottom: 6 },
  rRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  rKey: { color: C.dim, fontFamily: F.label, fontSize: 11, letterSpacing: 1.2, width: 54 },
  rVal: { color: C.text, fontFamily: F.label, fontSize: 13, flex: 1 },
  ldMain: { color: C.text, fontFamily: F.label, fontSize: 14 },
  ldSub: { color: C.dim, fontFamily: F.label, fontSize: 11, marginTop: 3 },
  follow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, minHeight: 32 },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: C.dim },
  followT: { color: C.dim, fontFamily: F.label, fontSize: 12 },
  pa: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, backgroundColor: C.panel },
  paT: { color: C.text, fontFamily: F.head, fontSize: 10.5, letterSpacing: 1 },
}));
