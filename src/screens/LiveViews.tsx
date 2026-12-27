/**
 * Live tab views (2026-12-21 redesign): the Showroom | Drive | Telemetry switch, the parked readiness card,
 * the glanceable Drive view and the Last Drive shortcut. Views are presentation only: they read the one engine
 * state and never start, stop or reset anything (rules in src/ui/liveView.ts).
 */
import { roadSpeed } from '../telemetry/types';
import { liveAir } from '../../packages/telemetry-core/src/chargeAir';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { C, F, RADIUS, SLATE, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { markerRpm } from '../../packages/telemetry-core/src/shiftPoints';
import { concreteMode, setSettings, useSettings } from '../telemetry/settings';
import { useEngineSel } from './useEngine';
import { gearLabel } from '../telemetry/gearSelect';
import { LIVE_VIEWS, LiveView } from '../ui/liveView';
import { initWatch, watchAvailable, watchLastHeard, watchNative } from '../wear/watchBridge';
import { WatchLink, watchLink } from '../wear/watchLink';
import { getTripEvents, listTrips, TripSummary } from '../db/trips';
import { captureLabels, pickLastDrive } from '../telemetry/lastDrive';
import { autoConnectText } from '../telemetry/autoConnect';
import { autoConnect } from '../telemetry/engine';
import { REDLINE } from '../telemetry/simModel';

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
    <View style={d.switch} accessibilityRole="tablist">
      {LIVE_VIEWS.map((v) => {
        const on = v.key === value;
        return (
          <Pressable key={v.key} onPress={() => onChange(v.key)} style={d.swItem} hitSlop={4} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${v.label} view`}>
            <Text style={[d.swT, on && { color: C.text }]}>{v.label.toUpperCase()}</Text>
            <View style={[d.swBar, on && { backgroundColor: C.accent }]} />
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
  const st = useEngineSel((e) => ({ status: e.status, reconnecting: e.reconnecting, source: e.source, recording: e.recording, tripStartedAt: e.tripStartedAt, autoConnect: e.autoConnect, park: e.status === 'live' && !e.reconnecting ? e.sample?.v.parkBrake ?? null : null }), 500);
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
      {st.park != null && ( // only once the car's own switch is bound and answering
        <View style={d.rRow} accessibilityLabel={st.park ? 'Parked: parking brake on' : 'Parking brake off'}>
          <View style={[d.dot, { backgroundColor: st.park ? C.good : C.warn }]} />
          <Text style={d.rKey}>BRAKE</Text>
          <Text style={d.rVal} numberOfLines={1}>{st.park ? 'PARKED · parking brake on' : 'Parking brake off'}</Text>
        </View>
      )}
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

/** Drive view: speed, gear and rpm above the fold, Coach entry, three vitals, quick actions. Steady: no motion. */
export function DriveView({ width, openCoach, onSheet }: { width: number; openCoach?: () => void; onSheet: (k: string) => void }) {
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const n = useEngineSel((e) => ({ s: e.sample, status: e.status, rec: e.reconnecting, recording: e.recording, neutral: e.neutral }), 200);
  const sl = useEngineSel((e) => ({ stage: e.shiftLight.stage, target: e.shiftLight.target, rpm: e.sample?.rpm ?? null }), 0);
  const [flash, setFlash] = useState<{ k: string; t: number } | null>(null);
  const live = n.status === 'live' && !n.rec;
  const phone = engine.connectKind === 'phone';
  const sim = engine.connectKind === 'sim' && n.status === 'live';
  const s = n.s, v = s?.v ?? {};
  // A connection alone doesn't make every PID current. Never paint a cached value as moving telemetry.
  const current = (k: string) => {
    if (!live) return false;
    const meta = engine.channelInfo(k);
    return meta.ageMs != null && meta.confidence !== 'STALE' && meta.confidence !== 'UNAVAILABLE';
  };
  const speedOk = !!s && current('speed');
  const speed = speedOk && s ? String(Math.round(fmt.speed(roadSpeed(s), u))) : '--';
  const rpmOk = !phone && sl.rpm != null && current('rpm');
  const gear = rpmOk && speedOk ? gearLabel({ gear: s?.gear ?? null, known: true }) : '--';
  const target = sl.target ?? markerRpm(concreteMode(set.driveMode), s?.gear);
  const frac = rpmOk ? Math.max(0, Math.min(1, (sl.rpm ?? 0) / REDLINE)) : 0;
  const fill = sl.stage === 'shift' || sl.stage === 'overRev' ? SLATE.crimson : sl.stage === 'ready' ? SLATE.amber : C.accent;
  const temp = (k: string) => (current(k) && v[k] != null ? Math.round(fmt.temp(v[k], u)).toString() : '--');
  const air = liveAir(v, set.verifiedSensors.includes('cact')), airKey = air.key;
  const hit = (k: string) => flash && flash.k === k && Date.now() - flash.t < 900;
  const W = width;
  return (
    <View style={{ width: W }}>
      <View style={[d.card, d.driveMain]}>
        {sim && <Text style={[d.tag, { color: C.warn, borderColor: C.warn }]}>DEMO · SIMULATED</Text>}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <Pressable style={{ flex: 1, minWidth: 0 }} onPress={() => onSheet('speed')} accessibilityLabel={`Speed ${speed} ${fmt.speedUnit(u)}${phone ? ', from GPS' : ''}`}>
            <Text style={[d.speed, !speedOk && { color: C.faint }]} numberOfLines={1} adjustsFontSizeToFit>{speed}</Text>
            <Text style={d.unit}>{fmt.speedUnit(u).toUpperCase()}{phone ? ' · GPS' : sim ? ' · SIM' : ''}</Text>
          </Pressable>
          <Pressable onPress={() => onSheet('rpm')} style={d.gearPod} accessibilityLabel={`Gear ${gear}`}>
            <Text style={d.gearLabel}>GEAR</Text>
            <Text style={[d.gear, (!rpmOk || !speedOk) && { color: C.faint }]}>{gear}</Text>
            {phone ? <Text style={d.gearHint}>NEEDS RPM</Text> : n.neutral && rpmOk && speedOk ? <Text style={d.gearHint}>NO RATIO</Text> : null}
          </Pressable>
        </View>
        <View style={d.rpmTrack} accessibilityLabel={`Engine speed ${rpmOk ? Math.round(sl.rpm!) : 'unavailable'} rpm, shift at ${target}`}>
          {Array.from({ length: 28 }, (_, i) => {
            const level = Math.min(1, Math.max(0, frac * 28 - i));
            const hot = (i + 1) / 28 * REDLINE > 6800;
            return <View key={i} style={[d.rpmSegment, { backgroundColor: hot ? 'rgba(244,63,94,0.16)' : C.panel2 }]}>
              {level > 0 && <View style={[d.rpmFill, { width: `${level * 100}%`, backgroundColor: fill }]} />}
            </View>;
          })}
          <View style={[d.rpmMark, { left: `${Math.min(0.99, target / REDLINE) * 100}%` }]} />
        </View>
        <View style={d.rpmScale}>{[0, 2000, 4000, 6000, REDLINE].map((rpm) => <Text key={rpm} style={[d.scaleT, { left: `${rpm / REDLINE * 100}%`, marginLeft: rpm === REDLINE ? -18 : rpm === 0 ? 0 : -3, color: rpm === REDLINE ? C.hot : C.dim }]}>{rpm / 1000}</Text>)}</View>
        <View style={d.rpmReadouts}>
          <Text style={d.rpmT}>{rpmOk ? Math.round(sl.rpm!).toLocaleString() : '--'} <Text style={d.unit}>RPM</Text></Text>
          <Text style={d.unit}>SHIFT {target.toLocaleString()}</Text>
        </View>
      </View>
      {openCoach && (
        <Pressable onPress={openCoach} style={d.coachBtn} accessibilityLabel="Open the full-screen Coach">
          <Svg width={16} height={16} viewBox="0 0 24 24"><Path d="M12 19V6M7 11l5-5 5 5" stroke={INK} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" /></Svg>
          <Text style={d.coachT}>OPEN COACH</Text>
        </Pressable>
      )}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <Vital label="OIL" value={temp('oil')} unit={fmt.tempUnit(u)} warn={current('oil') && v.oil != null && v.oil > set.oilHotC} cold={current('oil') && v.oil != null && v.oil < set.oilWarmC} onPress={() => onSheet('oil')} />
        <Vital label="COOLANT" value={temp('coolant')} unit={fmt.tempUnit(u)} warn={current('coolant') && v.coolant != null && v.coolant > set.coolantHotC} onPress={() => onSheet('coolant')} />
        <Vital label={air.charge ? 'CHARGE AIR' : 'INTAKE AIR'} value={temp(airKey)} unit={fmt.tempUnit(u)} warn={air.limit && current(airKey) && (v[airKey] ?? -99) > set.catHotC} onPress={() => onSheet(airKey)} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <Pressable onPress={() => { engine.bookmark(Date.now()); setFlash({ k: 'b', t: Date.now() }); }} style={[d.qa, hit('b') && { borderColor: C.accent }]} accessibilityLabel={n.recording ? 'Bookmark this moment' : 'Bookmark (needs a recording trip)'}>
          <Text style={[d.qaT, !n.recording && { color: C.faint }]}>{hit('b') ? (n.recording ? 'BOOKMARKED' : 'NOT RECORDING') : 'BOOKMARK'}</Text>
        </Pressable>
        <Pressable onPress={() => { engine.markIssue('phone', Date.now()); setFlash({ k: 'm', t: Date.now() }); }} style={[d.qa, { borderColor: 'rgba(244,63,94,0.5)' }]} accessibilityLabel="Mark issue in the drive black box">
          <Text style={[d.qaT, { color: C.hot }]}>{hit('m') ? 'LOGGED' : 'MARK ISSUE'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Vital({ label, value, unit, warn, cold, onPress }: { label: string; value: string; unit: string; warn?: boolean; cold?: boolean; onPress?: () => void }) {
  const d = useS();
  return (
    <Pressable onPress={onPress} style={[d.vital, warn && { borderColor: C.hot }]} accessibilityLabel={`${label} ${value} ${unit}${cold ? ', warming up' : ''}`}>
      <Text style={d.vitalL} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
      <Text style={[d.vitalV, warn && { color: C.hot }, cold && { color: C.cold }, value === '--' && { color: C.faint }]}>{value}<Text style={d.unit}> {unit}</Text></Text>
      {cold && <Text style={[d.vitalL, { color: C.warn, marginTop: 2 }]}>WARMING</Text>}
    </Pressable>
  );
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
  driveMain: { paddingVertical: 15, paddingHorizontal: 16, borderTopColor: C.accent, borderTopWidth: 2 },
  gearPod: { minWidth: 86, maxWidth: 115, alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch', borderWidth: 1, borderColor: C.line, borderLeftColor: C.accent, borderRadius: 12, backgroundColor: C.panel2, paddingHorizontal: 8, paddingVertical: 6, marginLeft: 6 },
  gearLabel: { color: C.dim, fontFamily: F.head, fontSize: 10, letterSpacing: 2 },
  gearHint: { color: C.dim, fontFamily: F.label, fontSize: 8, letterSpacing: 0.6 },
  tag: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, fontFamily: F.label, fontSize: 10, letterSpacing: 1.1, marginBottom: 4 },
  speed: { color: C.text, fontFamily: F.head, fontSize: 92, lineHeight: 98, fontVariant: ['tabular-nums'], letterSpacing: -2 },
  gear: { color: C.accent, fontFamily: F.head, fontSize: 72, lineHeight: 80, fontVariant: ['tabular-nums'] },
  unit: { color: C.dim, fontFamily: F.label, fontSize: 11, letterSpacing: 1.4 },
  rpmTrack: { height: 22, flexDirection: 'row', gap: 2, marginTop: 16, position: 'relative' },
  rpmSegment: { flex: 1, borderRadius: 2, overflow: 'hidden' },
  rpmFill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  rpmScale: { height: 14, marginTop: 3 },
  scaleT: { position: 'absolute', fontFamily: F.mono, fontSize: 9 },
  rpmReadouts: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderColor: C.line, marginTop: 8, paddingTop: 7 },
  rpmMark: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: SLATE.amber },
  rpmT: { color: C.text, fontFamily: F.mono, fontSize: 22, fontVariant: ['tabular-nums'] },
  coachBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 46, borderRadius: 12, backgroundColor: C.accent, marginTop: 10 },
  coachT: { color: INK, fontFamily: F.head, fontSize: 13, letterSpacing: 1.5 },
  vital: { flex: 1, backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.line, paddingVertical: 10, paddingHorizontal: 10 },
  vitalL: { color: C.dim, fontFamily: F.label, fontSize: 10, letterSpacing: 1.2 },
  vitalV: { color: C.text, fontFamily: F.mono, fontSize: 22, marginTop: 4, fontVariant: ['tabular-nums'] },
  qa: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', backgroundColor: C.panel },
  qaT: { color: C.text, fontFamily: F.head, fontSize: 11.5, letterSpacing: 1.2 },
  follow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, minHeight: 32 },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: C.dim },
  followT: { color: C.dim, fontFamily: F.label, fontSize: 12 },
  pa: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, backgroundColor: C.panel },
  paT: { color: C.text, fontFamily: F.head, fontSize: 10.5, letterSpacing: 1 },
}));
