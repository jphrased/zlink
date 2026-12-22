import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Button, SectionTitle, Tile } from '../ui/components';
import { ShiftHud, Stealth } from './LiveWidgets';
import { Showroom, stageModeFor } from '../ui/Showroom';
import { heroLayout } from '../ui/stageGeometry';
import { CoachCard, PerfCard, RouteCard, SpeedDial, StatusBadge, TraceCard, ViewKey, ViewPill } from './LiveBento';
import { C, F, RADIUS, themed } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { autoConnect, engine } from '../telemetry/engine';
import { customChannels } from '../telemetry/custom';
import { fmtAge } from '../telemetry/tripFilter';
import { ModeChoice, setSettings, useSettings } from '../telemetry/settings';
import { autoLabel } from '../../packages/telemetry-core/src/autoMode';
import { useEngineSel } from './useEngine';
import { autoConnectText } from '../telemetry/autoConnect';
import { DigitalTwin, twinAvailable, useViewerControl } from './DigitalTwin';
import { isHeatSoak, KIND_LABEL, liveAlerts } from '../telemetry/alerts';
import { ChannelSheet, confColor, SourceBadge } from './ChannelSheet';
import { dragPreflight, factoryLaunchControl } from '../telemetry/dragPreflight';
import type { RunResult } from '../telemetry/runs';
import { listMods, ModEntry } from '../db/trips';
import { DriveView, FollowMotionToggle, LastDriveShortcut, LiveViewSwitch, ParkedActions, ReadinessCard } from './LiveViews';
import { Bevel, DriveCluster, type ClusterReadings } from './DriveCluster';
import { LiveView, liveViewState, pickLiveView, setLiveViewState, stepLiveView } from '../ui/liveView';

const MODES: { key: ModeChoice; label: string }[] = [
  { key: 'auto', label: 'AUTO' }, { key: 'daily', label: 'DAILY' }, { key: 'backroad', label: 'BACKROAD' }, { key: 'circuit', label: 'CIRCUIT' }, { key: 'drag', label: 'DRAG' },
];

export function StatusPill() {
  const st = useEngineSel((e) => ({ status: e.status, source: e.source, reconnecting: e.reconnecting }));
  const d = useS();
  const color = st.reconnecting ? C.accent : st.status === 'live' ? C.good : st.status === 'error' ? C.hot : st.status === 'connecting' ? C.accent : C.faint;
  const label = st.reconnecting ? 'RECONNECTING' : st.status === 'live' ? `LIVE · ${engine.connectKind === 'sim' ? 'SIM' : engine.connectKind === 'phone' ? 'PHONE' : (st.source || 'OBD').replace(/\s*\(.*\)$/, '').slice(0, 12).toUpperCase()}` : st.status === 'connecting' ? 'CONNECTING' : st.status === 'error' ? 'ERROR' : 'OFFLINE';
  return (
    <View style={[d.pill, { borderColor: color }]}>
      <View style={[d.dot, { backgroundColor: color }]} />
      <Text style={[d.pillText, { color }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

function RecButton() {
  const st = useEngineSel((e) => ({ status: e.status, recording: e.recording, tripStartedAt: e.tripStartedAt }));
  const d = useS();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  if (st.status !== 'live') return null;
  const secs = st.tripStartedAt ? Math.floor((Date.now() - st.tripStartedAt) / 1000) : 0;
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  return (
    <Pressable onPress={() => (st.recording ? engine.stopTrip(true) : engine.startTrip())} style={[d.rec, st.recording && { borderColor: C.hot, backgroundColor: 'rgba(255,42,60,0.12)', shadowColor: C.hot, shadowOpacity: 0.8, shadowRadius: 10, elevation: 6 }]}>
      <View style={[d.recDot, st.recording ? { backgroundColor: C.hot, shadowColor: C.hot, shadowOpacity: 1, shadowRadius: 6 } : { backgroundColor: 'transparent', borderWidth: 2, borderColor: C.dim }]} />
      <Text style={[d.recText, st.recording && { color: C.hot }]}>{st.recording ? `REC ${mmss}` : 'REC'}</Text>
    </Pressable>
  );
}

/** Drive header combines the genuine connection and record controls into the single reference-style pill. */
function DriveRecordPill({ fixture }: { fixture?: ClusterReadings }) {
  const st = useEngineSel((e) => ({ status: e.status, source: e.source, recording: e.recording, tripStartedAt: e.tripStartedAt, reconnecting: e.reconnecting }));
  const d = useS();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!st.recording) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [st.recording]);
  if (!fixture && (st.status !== 'live' || st.reconnecting)) return <StatusPill />;
  const rec = fixture ? fixture.recording : st.recording;
  const sim = fixture?.sim || engine.connectKind === 'sim';
  const source = sim ? 'DEMO · SIMULATED' : engine.connectKind === 'phone' ? 'PHONE GPS' : (st.source || 'OBD').replace(/\s*\(.*\)$/, '').toUpperCase();
  const secs = fixture ? 756 : st.tripStartedAt ? Math.max(0, Math.floor((now - st.tripStartedAt) / 1000)) : 0;
  const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const color = rec ? C.hot : C.accent;
  return <Pressable disabled={!!fixture} onPress={() => rec ? engine.stopTrip(true) : engine.startTrip()} accessibilityLabel={rec ? 'Stop recording trip' : 'Start recording trip'} style={[d.driveRec, { borderColor: color }]}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}><View style={[d.recDot, { backgroundColor: color }]}/><Text style={[d.driveRecTitle, { color }]} numberOfLines={1}>{rec ? `REC · ${time}` : 'LIVE · TAP REC'}</Text></View>
    <Text numberOfLines={1} style={d.driveRecSource}>{source}</Text>
  </Pressable>;
}

export function Dashboard({ goGarage, openCockpit, askCoach, openCoach, openTrips, probeDrive }: { goGarage: () => void; openCockpit?: () => void; askCoach?: (q?: string) => void; openCoach?: () => void; openTrips?: () => void; /** Only the explicit CI test route supplies a clearly labelled simulated fixture. */ probeDrive?: ClusterReadings }) {
  const st = useEngineSel((e) => e, 200); // numbers and tiles at ~5 Hz; tach + shift lights subscribe on their own
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const { width } = useWindowDimensions();
  const s = st.sample;
  const v = s?.v ?? {};
  const pk = st.peaks;
  const W = Math.min(width, 520);
  const [sheet, setSheet] = useState<string | null>(null);
  const [peek, setPeek] = useState(false);
  // stage badges (speed dial, engine card): off on the parked Showroom hero, on in Telemetry; the Live View pill turns them on
  const [badgeBy, setBadgeBy] = useState({ showroom: false, telemetry: true });
  const hero = heroLayout(W - 28);
  const { control, state: vs, send } = useViewerControl('bare', hero.fit);
  const noRpm = engine.connectKind === 'phone';
  const t = (key: string, conv: (x: number) => number, dp = 0) => (v[key] != null ? conv(v[key]).toFixed(dp) : '--');
  const pkT = (key: string, conv: (x: number) => number) => (pk[key] != null ? `PEAK ${conv(pk[key]).toFixed(0)}` : undefined);

  // Showroom | Drive | Telemetry: presentation only (src/ui/liveView.ts). Steps twice a second from the engine snapshot.
  const [lv, setLv] = useState(liveViewState);
  useEffect(() => {
    const step = () => {
      const e = engine.getSnapshot(), cur = liveViewState();
      const next = stepLiveView(cur, { now: Date.now(), follow: set.liveFollowMotion, tripKey: e.tripStartedAt, speed: e.status === 'live' && e.sample ? e.sample.speed : null, sampleT: e.sample?.t ?? null, connected: e.status === 'live' || e.status === 'connecting' || e.reconnecting });
      if (next !== cur) { setLiveViewState(next); setLv(next); }
    };
    step();
    const iv = setInterval(step, 500);
    return () => clearInterval(iv);
  }, [set.liveFollowMotion]);
  const pickView = (k: LiveView) => { const n = pickLiveView(liveViewState(), k); setLiveViewState(n); setLv(n); };
  const lvView = lv.view;
  const badges = lvView === 'showroom' ? badgeBy.showroom : badgeBy.telemetry;
  const setBadges = (on: boolean) => setBadgeBy((b) => (lvView === 'showroom' ? { ...b, showroom: on } : { ...b, telemetry: on }));

  // Thermal guardrails and other alerts (rules in telemetry/alerts.ts, shared with the tests)
  const oil = v.oil, cool = v.coolant;
  const oilState = oil == null ? null : oil < set.oilWarmC ? 'cold' : oil > set.oilHotC ? 'hot' : 'ok';
  const catHot = isHeatSoak(v, set);
  const LEVEL_COLOR = { crit: C.hot, knock: C.violet, warn: C.accent, info: C.accent2 } as const;
  const alerts = liveAlerts({ v, rpm: s?.rpm ?? null, speed: s?.speed ?? null, warmupSec: st.warmupSec, cooldownSec: st.cooldownSec, knockRetard: st.knock.retard, soak: st.soak, opc: st.opc, reconnecting: st.reconnecting, now: Date.now(), mil: st.mil, dtcCount: st.dtcs?.length ?? 0, verified: engine.connectKind === 'sim' ? undefined : set.verifiedSensors }, set, u)
    .map((a) => ({ text: a.text, color: LEVEL_COLOR[a.level], kind: a.kind }));
  if (set.stealth) return <Stealth alerts={alerts} />;
  // one banner: the most serious alert (red > violet > amber > cyan); tap to see the next
  const ranked = alerts; // already sorted most serious first
  const top = ranked.length ? ranked[0] : null;
  const mode = (m: ModeChoice) => { setSettings({ driveMode: m }); engine.setSimDrag(m === 'drag'); };

  const live = st.status === 'live' && !st.reconnecting;
  const view = (k: ViewKey) => {
    if (k === 'demo') { if (!live) send('demo', vs.demo ? 'off' : 'on'); return; }
    setBadges(k === 'live');
    if (k === 'cockpit') send('camera', 'cockpit');
    else { send('camera', 'exterior'); if (k === 'live' && vs.demo) send('demo', 'off'); }
  };
  const xray = vs.xray || vs.cam === 'drivetrain';
  const exterior = vs.cam === 'exterior' && !vs.xray;
  const badgesOn = badges && vs.cam === 'exterior' && !vs.xray;
  const cw = (W - 28 - 10) / 2;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: lvView === 'drive' && set.theme === 'night' ? '#061019' : C.bg }} contentContainerStyle={{ padding: 14, paddingTop: 4, paddingBottom: 40, alignItems: 'center' }}>
      <View style={{ width: W - 28 }}>
        <View style={d.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Svg width={20} height={16} viewBox="0 0 26 20"><Path d="M2 2h20L6 16h18" stroke={C.text} strokeWidth={3.2} fill="none" strokeLinejoin="round" strokeLinecap="round" /><Path d="M5 9h14" stroke={C.accent} strokeWidth={2.4} strokeLinecap="round" /></Svg>
            <Text style={[d.brand, lvView === 'drive' && { color: C.accent2, fontFamily: F.headItalic, fontSize: 25 }]}>Link</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexShrink: 1 }}>
            {lvView !== 'drive' && <RecButton />}
            {openCockpit && (
              <Pressable onPress={openCockpit} hitSlop={8} style={d.iconBtn} accessibilityLabel="Landscape cockpit">
                <Svg width={17} height={15} viewBox="0 0 24 20"><Path d="M2 4h20v12H2zM6 8h4M14 8h4M6 12h12" stroke={C.text} strokeWidth={1.8} fill="none" strokeLinejoin="round" /></Svg>
              </Pressable>
            )}
            <Pressable onPress={() => setSettings({ stealth: true })} hitSlop={8} style={d.iconBtn} accessibilityLabel="Stealth mode">
              <Svg width={15} height={15} viewBox="0 0 24 24"><Path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" stroke={C.text} strokeWidth={1.8} fill="none" strokeLinejoin="round" /></Svg>
            </Pressable>
            {lvView === 'drive' ? <DriveRecordPill fixture={probeDrive}/> : <StatusPill />}
          </View>
        </View>
        <LiveViewSwitch value={lvView} onChange={pickView} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ModeBar value={set.driveMode} onChange={mode} cluster={lvView === 'drive'} />
          {lvView !== 'drive' && <SourceBadge />}
        </View>
        {lvView === 'drive' && st.status === 'live' && <View style={{ alignItems: 'flex-end', marginTop: 3 }}><SourceBadge /></View>}
      </View>

      <ChannelSheet channel={sheet} onClose={() => setSheet(null)} />
      {lvView === 'showroom' && (
        <>
      {/* Showroom stage: the 3D twin (live at ~30 Hz, drag to orbit) with the host-drawn turntable lighting around it. */}
      <Showroom width={W - 28} height={hero.height} viewerTop={exterior ? hero.viewerTop : 0} fit={hero.fit} mode={stageModeFor(vs, twinAvailable)} style={{ marginTop: 8 }}
        viewer={twinAvailable ? <DigitalTwin control={control} /> : null}>
        {badgesOn && (
          <>
            <View style={{ position: 'absolute', left: 4, top: hero.hudTop }}>
              <SpeedDial size={hero.dial} onPress={() => setSheet(noRpm ? 'speed' : 'rpm')} />
            </View>
            <View style={{ position: 'absolute', right: 8, top: hero.hudTop + 4 }}>
              <StatusBadge width={hero.badgeW} onPick={(k) => setSheet(k === 'load' ? 'load' : k)} />
            </View>
          </>
        )}
        {/* state plaque on the pedestal's front face */}
        {(vs.demo || !live) && (
          <View pointerEvents="none" style={[d.plaque, vs.demo && { borderColor: C.warn }]}>
            <Text style={[d.stageChipT, vs.demo && { color: C.warn }]}>{vs.demo ? 'DEMO PULL · SIMULATED' : 'OFFLINE · READINGS --'}</Text>
          </View>
        )}
        {twinAvailable && (
          <Pressable onPress={() => send('camera', xray ? 'exterior' : 'drivetrain')} style={[d.xray, xray && d.xrayOn]} hitSlop={6} accessibilityLabel={`Drivetrain X-Ray ${xray ? 'on' : 'off'}`}>
            <Text style={[d.xrayT, xray && { color: C.text }]}>X-RAY</Text>
          </Pressable>
        )}
      </Showroom>
      {twinAvailable && (
        <View style={{ marginTop: 6 }}>
          <ViewPill width={Math.min(W - 60, 360)} onPick={view} active={{ live: badgesOn && !vs.demo, exterior: !badges && vs.cam === 'exterior' && !vs.xray, cockpit: vs.cam === 'cockpit', demo: vs.demo }} />
        </View>
      )}
          <ReadinessCard width={W - 28} onGarage={goGarage} />
      {/* one strip for the shift guide and the most serious alert (tap the alert for the rest) */}
      {top && (
        <CueStrip width={W - 28} live={false} top={top} more={ranked.length - 1} open={peek}
          onAlert={() => (ranked.length > 1 ? setPeek((p) => !p) : undefined)} />
      )}
      {top && peek && ranked.length > 1 && (
        <View style={[d.drawer, { width: W - 28 }]}>
          {ranked.filter((a) => a !== top).map((a, i) => (
            <View key={i} style={d.drawerRow}>
              <View style={[d.drawerDot, { backgroundColor: a.color }]} />
              <View style={{ flex: 1 }}>
                <Text style={[d.kindTag, { color: a.color }]}>{KIND_LABEL[a.kind]}</Text>
                <Text style={{ color: C.text, fontSize: 12 }}>{a.text}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

          <ParkedActions width={W - 28} goGarage={goGarage} />
          {openTrips && <LastDriveShortcut width={W - 28} onOpen={openTrips} />}
          <View style={{ width: W - 28 }}><FollowMotionToggle /></View>
        </>
      )}
      {lvView === 'drive' && (
        <>
          {probeDrive ? <DriveCluster width={W - 28} units={u} r={probeDrive} onCoach={openCoach} onSheet={() => undefined} onBookmark={() => undefined} onMark={() => undefined} bookmarked={false} marked={false}/>
            : <DriveView width={W - 28} openCoach={openCoach} onSheet={setSheet} warning={!!top && top.color !== C.accent2} />}
      {/* one strip for the shift guide and the most serious alert (tap the alert for the rest) */}
      {top && (
        <CueStrip width={W - 28} live={false} top={top} more={ranked.length - 1} open={peek}
          onAlert={() => (ranked.length > 1 ? setPeek((p) => !p) : undefined)} />
      )}
      {top && peek && ranked.length > 1 && (
        <View style={[d.drawer, { width: W - 28 }]}>
          {ranked.filter((a) => a !== top).map((a, i) => (
            <View key={i} style={d.drawerRow}>
              <View style={[d.drawerDot, { backgroundColor: a.color }]} />
              <View style={{ flex: 1 }}>
                <Text style={[d.kindTag, { color: a.color }]}>{KIND_LABEL[a.kind]}</Text>
                <Text style={{ color: C.text, fontSize: 12 }}>{a.text}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

          {!probeDrive && <ParkedActions width={W - 28} goGarage={goGarage} />}
          {st.status === 'live' && st.imuLearned < 0.5 && <Text style={d.note}>G-sensor is learning which way the phone faces. Drive normally for a minute.</Text>}
          {/* Drive-only preference: do not add controls or appearance changes to Garage or other tabs. */}
          {!probeDrive && <View style={{ width: W - 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
            <Text style={{ flex: 1, color: C.dim, fontFamily: F.label, fontSize: 11 }}>Drive visual effects</Text>
            <Switch accessibilityLabel="Drive visual effects" value={set.driveEffects} onValueChange={(x) => setSettings({ driveEffects: x })} trackColor={{ true: C.accent }} />
          </View>}
        </>
      )}
      {lvView === 'telemetry' && (
        <>
      {/* Showroom stage: the 3D twin (live at ~30 Hz, drag to orbit) with the host-drawn turntable lighting around it. */}
      <Showroom width={W - 28} height={hero.height} viewerTop={exterior ? hero.viewerTop : 0} fit={hero.fit} mode={stageModeFor(vs, twinAvailable)} style={{ marginTop: 8 }}
        viewer={twinAvailable ? <DigitalTwin control={control} /> : null}>
        {badgesOn && (
          <>
            <View style={{ position: 'absolute', left: 4, top: hero.hudTop }}>
              <SpeedDial size={hero.dial} onPress={() => setSheet(noRpm ? 'speed' : 'rpm')} />
            </View>
            <View style={{ position: 'absolute', right: 8, top: hero.hudTop + 4 }}>
              <StatusBadge width={hero.badgeW} onPick={(k) => setSheet(k === 'load' ? 'load' : k)} />
            </View>
          </>
        )}
        {/* state plaque on the pedestal's front face */}
        {(vs.demo || !live) && (
          <View pointerEvents="none" style={[d.plaque, vs.demo && { borderColor: C.warn }]}>
            <Text style={[d.stageChipT, vs.demo && { color: C.warn }]}>{vs.demo ? 'DEMO PULL · SIMULATED' : 'OFFLINE · READINGS --'}</Text>
          </View>
        )}
        {twinAvailable && (
          <Pressable onPress={() => send('camera', xray ? 'exterior' : 'drivetrain')} style={[d.xray, xray && d.xrayOn]} hitSlop={6} accessibilityLabel={`Drivetrain X-Ray ${xray ? 'on' : 'off'}`}>
            <Text style={[d.xrayT, xray && { color: C.text }]}>X-RAY</Text>
          </Pressable>
        )}
      </Showroom>
      {twinAvailable && (
        <View style={{ marginTop: 6 }}>
          <ViewPill width={Math.min(W - 60, 360)} onPick={view} active={{ live: badgesOn && !vs.demo, exterior: !badges && vs.cam === 'exterior' && !vs.xray, cockpit: vs.cam === 'cockpit', demo: vs.demo }} />
        </View>
      )}
      {/* one strip for the shift guide and the most serious alert (tap the alert for the rest) */}
      {(st.status === 'live' || top) && (
        <CueStrip width={W - 28} live={st.status === 'live'} top={top} more={ranked.length - 1} open={peek}
          onAlert={() => (ranked.length > 1 ? setPeek((p) => !p) : undefined)} />
      )}
      {top && peek && ranked.length > 1 && (
        <View style={[d.drawer, { width: W - 28 }]}>
          {ranked.filter((a) => a !== top).map((a, i) => (
            <View key={i} style={d.drawerRow}>
              <View style={[d.drawerDot, { backgroundColor: a.color }]} />
              <View style={{ flex: 1 }}>
                <Text style={[d.kindTag, { color: a.color }]}>{KIND_LABEL[a.kind]}</Text>
                <Text style={{ color: C.text, fontSize: 12 }}>{a.text}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {st.status !== 'live' && (
        <View style={[d.cta, { width: W - 28 }]}>
          <Text style={d.ctaTitle}>{autoConnectText(st.autoConnect, set.lastAdapter ? 'OBDLink MX+' : null, Date.now()) ?? (st.status === 'connecting' || st.status === 'error' ? st.message : 'Not connected')}</Text>
          {st.status !== 'connecting' && set.lastAdapter && st.autoConnect.phase !== 'trying' && <Button title="RECONNECT" onPress={() => autoConnect.kick('manual')} style={{ marginTop: 12, alignSelf: 'stretch' }} />}
          {st.status !== 'connecting' && <Button title={set.lastAdapter ? 'CHANGE ADAPTER' : 'CONNECT TO YOUR Z'} kind={set.lastAdapter ? 'ghost' : undefined} onPress={goGarage} style={{ marginTop: set.lastAdapter ? 8 : 12, alignSelf: 'stretch' }} />}
          {st.status !== 'connecting' && <Button title="PHONE ONLY (NO ADAPTER)" kind="ghost" onPress={() => engine.connect('phone')} style={{ marginTop: 8, alignSelf: 'stretch' }} />}
        </View>
      )}

      {st.phone && <PhonePanel width={W - 28} />}
      {/* bento: route + performance, then the rolling trace + AI Coach; cards span both columns when they need to */}
      <View style={[d.row, { width: W - 28 }]}>
        <RouteCard width={cw} height={208} />
        <PerfCard width={cw} height={208} onPick={setSheet} />
      </View>
      {set.driveMode === 'drag' && <DragPanel width={W - 28} />}
      <View style={[d.row, { width: W - 28 }]}>
        <TraceCard width={cw} height={262} />
        <CoachCard width={cw} height={262} ask={askCoach} />
      </View>
      {set.driveMode !== 'drag' && (
        <View style={[d.grid, { width: W - 28 }]}>
          {set.liveTiles.map((k) => {
            switch (k) {
              case 'oil': return <Tile key={k} style={d.cell} icon="temp" label="Oil temp" onPress={() => setSheet('oil')} confColor={st.status === 'live' ? confColor('oil') : undefined} value={t('oil', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={oilState === 'hot'}
                color={oilState === 'cold' ? C.cold : undefined} sub={oilState === 'cold' ? 'WARMING UP' : pkT('oil', (x) => fmt.temp(x, u))} subColor={oilState === 'cold' ? C.warn : undefined} />;
              case 'coolant': return <Tile key={k} style={d.cell} icon="temp" label="Coolant" onPress={() => setSheet('coolant')} confColor={st.status === 'live' ? confColor('coolant') : undefined} value={t('coolant', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={(cool ?? 0) > set.coolantHotC} sub={pkT('coolant', (x) => fmt.temp(x, u))} />;
              case 'cat': { const cact = v.cact != null && set.verifiedSensors.includes('cact');
                return <Tile key={k} style={d.cell} icon="boost" label={cact ? 'Charge air' : 'Intake air'} onPress={() => setSheet(cact ? 'cact' : 'iat')} confColor={st.status === 'live' ? confColor(cact ? 'cact' : 'iat') : undefined} value={t(cact ? 'cact' : 'iat', (x) => fmt.temp(x, u))} unit={fmt.tempUnit(u)} warn={catHot} sub={catHot ? 'HEAT SOAK' : pkT('iat', (x) => fmt.temp(x, u))} />; }
              case 'timing': return <Tile key={k} style={d.cell} icon="speed" label="Ign. timing" onPress={() => setSheet('timing')} confColor={st.status === 'live' ? confColor('timing') : undefined} value={t('timing', (x) => x, 1)} unit="°" />;
              case 'battery': return <Tile key={k} style={d.cell} icon="rpm" label="Battery" onPress={() => setSheet('voltage')} confColor={st.status === 'live' ? confColor('voltage') : undefined} value={t('voltage', (x) => x, 1)} unit="V" warn={v.voltage != null && v.voltage < 12} />;
              case 'push': return <Tile key={k} style={d.cell} icon="g" label="Push score" onPress={() => setSheet('intensity')} confColor={st.status === 'live' ? confColor('intensity') : undefined} value={s && live ? Math.round(s.intensity * 100).toString() : '--'} unit="%" color={C.accent} />;
              default: {
                // a channel promoted from the Data tab: value, or the last good value and its age when it goes quiet
                const ch = customChannels().find((c) => c.key === k);
                const lg = engine.lastGood(k);
                const stale = lg != null && lg.ageMs > 3000;
                return <Tile key={k} style={d.cell} icon="boost" label={ch?.name ?? k} value={lg ? lg.v.toFixed(Math.abs(lg.v) < 100 ? 1 : 0) : '--'} unit={ch?.unit} color={stale ? C.dim : undefined}
                  sub={!ch ? 'NO CODE YET' : stale ? `LAST GOOD ${fmtAge(lg!.ageMs).toUpperCase()}` : set.verifiedSensors.includes(k) ? 'VERIFIED' : 'UNVERIFIED'} />;
              }
            }
          })}
        </View>
      )}
      {set.driveMode !== 'drag' && <Text style={d.note}>Tap any reading to see where its number comes from. Drag the car to orbit it. Engine health and tires are on the Data tab.</Text>}
      {st.status === 'live' && st.imuLearned < 0.5 && <Text style={d.note}>G-sensor is learning which way the phone faces. Drive normally for a minute.</Text>}
        </>
      )}
    </ScrollView>
  );
}

/** Drive modes as one compact segmented bar (never wraps). */
function ModeBar({ value, onChange, cluster = false }: { value: ModeChoice; onChange: (m: ModeChoice) => void; cluster?: boolean }) {
  const d = useS();
  const eff = useEngineSel((e) => e.auto?.eff ?? null);
  return (
    <View style={[d.modeBar, cluster && { height: 34, borderWidth: 0, borderRadius: 0, backgroundColor: 'transparent', padding: 0, gap: 4 }]}>
      {MODES.map((m) => {
        const on = m.key === value;
        return (
          <Pressable key={m.key} onPress={() => onChange(m.key)} style={[d.modeSeg, !cluster && on && d.modeOn, cluster && { borderRadius: 0, minWidth: 0, paddingHorizontal: 3 }, on && m.key === 'auto' && { flex: 2.2 }]} accessibilityLabel={`${m.key === 'auto' && on ? autoLabel(eff ?? 'daily') : m.label} drive mode`}>
            {cluster && <Bevel kind={on ? "button" : "tab"} color={C.accent} active={on}/>}
            <Text style={[d.modeT, cluster && { letterSpacing: 0.1, fontSize: 10 }, on && { color: C.accent }]} numberOfLines={1} adjustsFontSizeToFit>{m.key === 'auto' && on ? autoLabel(eff ?? 'daily') : m.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Shift guide and the most serious alert in one glass strip: the shift cue on top, one alert line under it.
 *  A critical alert tints the strip; tapping the alert opens the rest. */
function CueStrip({ width, live, top, more, open, onAlert }: { width: number; live: boolean; top: { text: string; color: string; kind: keyof typeof KIND_LABEL } | null; more: number; open: boolean; onAlert: () => void }) {
  const d = useS();
  return (
    <View style={[d.cue, { width }, top && top.color === C.hot && { borderColor: C.hot, backgroundColor: 'rgba(244,63,94,0.10)' }]}>
      {live && <ShiftHud width={width - 2} bare />}
      {live && top && <View style={d.cueRule} />}
      {top && (
        <Pressable onPress={onAlert} style={d.cueAlert} accessibilityLabel={`${KIND_LABEL[top.kind]}: ${top.text}`}>
          <Svg width={14} height={14} viewBox="0 0 24 24"><Path d="M12 3L2 21h20zM12 10v5M12 18h.01" stroke={top.color} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" /></Svg>
          <Text style={[d.kindTag, { color: top.color, marginBottom: 0 }]}>{KIND_LABEL[top.kind]}</Text>
          <Text style={{ flex: 1, color: top.color === C.hot ? C.hot : C.text, fontFamily: F.label, fontSize: 12 }} numberOfLines={open ? undefined : 1}>{top.text}</Text>
          {more > 0 && <View style={[d.peekBtn, { borderColor: top.color }]}><Text style={{ color: top.color, fontFamily: F.mono, fontSize: 10 }}>{open ? '▲' : `+${more}`}</Text></View>}
        </Pressable>
      )}
    </View>
  );
}

/** Phone-only session (no OBD-II): estimated gear, shifts from the phone's own G, timers, grade, cabin sound. */
function PhonePanel({ width }: { width: number }) {
  const st = useEngineSel((e) => e, 200);
  const u = useUnits();
  const d = useS();
  const p = st.phone!;
  const s = st.sample;
  const imp = u === 'imperial';
  return (
    <View style={[d.card, { width, flex: 0, marginTop: 10 }]}>
      <Text style={d.cardLabel}>PHONE ONLY · NO OBD-II</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginTop: 8 }}>
        <View style={{ alignItems: 'center' }}><Text style={d.gText}>{s ? fmt.speed(s.speed, u).toFixed(0) : '--'}</Text><Text style={d.cardLabel}>{imp ? 'MPH (GPS)' : 'KM/H (GPS)'}</Text></View>
        <View style={{ alignItems: 'center' }}><Text style={[d.gText, { color: C.faint }]}>--</Text><Text style={d.cardLabel}>GEAR · NEEDS RPM</Text></View>
        <View style={{ alignItems: 'center' }}><Text style={d.gText}>{p.best060 != null ? p.best060.toFixed(1) : '--'}</Text><Text style={d.cardLabel}>BEST 0-60 S</Text></View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginTop: 10 }}>
        <Text style={d.note}>Shifts {p.shifts}{p.avgShiftMs != null ? ` · avg ${p.avgShiftMs} ms` : ''}</Text>
        <Text style={d.note}>Grade {p.gradePct != null ? `${p.gradePct > 0 ? '+' : ''}${p.gradePct.toFixed(1)}%` : '--'}</Text>
        <Text style={d.note}>Cabin {p.db != null ? `${p.db} dB` : 'off'}{p.dbPeak ? ` (pk ${p.dbPeak})` : ''}</Text>
      </View>
      {p.best600 != null && <Text style={d.note}>Best 60-0: {imp ? `${Math.round(p.best600 * 3.281)} ft` : `${Math.round(p.best600)} m`}</Text>}
      <Text style={d.note}>Speed is measured by GPS; shifts are estimated from the phone's G-sensor. Gear needs engine rpm, so it shows -- until an adapter connects. Connect one any time and this session upgrades without ending the trip.</Text>
    </View>
  );
}

function DragPanel({ width }: { width: number }) {
  const st = useEngineSel((e) => e, 100); // drag timer at 10 Hz
  const u = useUnits();
  const set = useSettings();
  const d = useS();
  const [saving, setSaving] = useState<RunResult | null>(null);
  const [label, setLabel] = useState('');
  const [mods, setMods] = useState<ModEntry[]>([]);
  useEffect(() => { listMods().then((m) => setMods(m.filter((x) => x.kind === 'mod'))).catch(() => undefined); }, []);
  const color = st.drag.status === 'armed' ? C.good : st.drag.status === 'running' ? C.accent : C.faint;
  const label0 = st.drag.status === 'armed' ? 'ARMED · LAUNCH WHEN READY' : st.drag.status === 'running' ? 'RUNNING' : 'COME TO A FULL STOP TO ARM';
  const recent = [...st.runs].reverse().slice(0, 12);
  const v = st.sample?.v ?? {};
  const pf = dragPreflight({ oilC: v.oil ?? null, steerDeg: v.steer ?? null, slopePct: engine.gradePct }, (c) => `${fmt.temp(c, u).toFixed(0)}${fmt.tempUnit(u)}`);
  const lc = factoryLaunchControl(set.transmission, v.launchCtl);
  const pc = (x: string) => (x === 'ok' ? C.good : x === 'fail' ? C.hot : C.faint);
  const latestMod = mods[0];
  const startSave = (r: RunResult) => { setSaving(r); setLabel(latestMod ? `After ${latestMod.title}` : 'Baseline'); };
  return (
    <View style={{ width }}>
      <View style={[d.preflight, { borderColor: pf.ready ? C.good : C.line }]}>
        <Text style={[d.dragStatus, { color: pf.ready ? C.good : C.dim, marginBottom: 4 }]}>PRE-FLIGHT {pf.ready ? '· READY' : ''}</Text>
        {pf.checks.map((c) => (
          <Text key={c.id} style={d.gSub}><Text style={{ color: pc(c.state) }}>{c.state === 'ok' ? '✓' : c.state === 'fail' ? '✕' : '?'}</Text> {c.label}: {c.detail}</Text>
        ))}
      </View>
      <View style={[d.dragCard, { borderColor: color }]}>
        <Text style={d.timerName}>ZLINK LAUNCH TIMER</Text>
        <Text style={[d.dragStatus, { color }]}>{label0}</Text>
        <Text style={d.dragTime}>{st.drag.status === 'running' ? st.drag.elapsed.toFixed(2) : '0.00'}<Text style={d.dragS}> s</Text></Text>
        <Text style={d.gSub}>{fmt.dist(st.drag.distM / 1000, u) < 1 && u === 'imperial' ? `${(st.drag.distM * 3.28084).toFixed(0)} ft` : `${st.drag.distM.toFixed(0)} m`}</Text>
        <View style={{ flexDirection: 'row', gap: 18, marginTop: 10 }}>
          <Text style={d.gSub}>RPM <Text style={{ color: C.accent }}>{Math.round(st.sample?.rpm ?? 0).toLocaleString()}</Text></Text>
          <Text style={d.gSub}>WHEEL SLIP <Text style={{ color: (st.sample?.v.slip ?? 0) > 15 ? C.hot : C.good }}>{st.sample?.v.slip != null ? `${st.sample.v.slip.toFixed(0)}%` : '--'}</Text></Text>
        </View>
        <Text style={[d.gSub, { marginTop: 8 }]}>Factory 6MT Launch Control: <Text style={{ color: lc === 'active' ? C.good : C.dim }}>{lc === 'active' ? 'ACTIVE' : lc === 'off' ? 'OFF' : lc === 'n/a' ? 'not on 9AT setup' : 'unknown (code not mapped)'}</Text></Text>
      </View>
      <SectionTitle>RESULTS THIS SESSION</SectionTitle>
      {!recent.length && <Text style={d.note}>Times for 0-30, 0-60, 0-100 mph, 60 ft, 1/8 and 1/4 mile (with trap speed and launch RPM), plus rolling 30-70 and 40-80, appear here automatically. Only time runs where it's legal and safe.</Text>}
      {recent.map((r, i) => {
        const steep = r.slopePct != null && Math.abs(r.slopePct) > 1;
        return (
          <View key={`${r.t}-${r.kind}`} style={d.runRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={d.runKind}>{r.kind}</Text>
              <Text style={d.runSlope}>{r.slopePct == null ? 'slope ?' : `${r.slopePct > 0 ? '+' : ''}${r.slopePct.toFixed(1)}%${steep ? ' ⚠' : ''}`}</Text>
              <View style={{ alignItems: 'flex-end', flex: 1 }}>
                <Text style={d.runTime}>{r.seconds.toFixed(2)}s{r.trapKmh ? `  @ ${fmt.speed(r.trapKmh, u).toFixed(0)}` : ''}</Text>
                {r.launchRpm != null && <Text style={d.gSub}>launch {r.launchRpm.toLocaleString()} rpm{r.slipPct != null ? ` · slip ${r.slipPct.toFixed(0)}%` : ''}</Text>}
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              <Button small kind="ghost" title="DISCARD RUN" onPress={() => engine.discardRun(r)} />
              {st.recording && <Button small kind="ghost" title="SAVE AS LABELED PULL" onPress={() => startSave(r)} />}
            </View>
            {saving === r && (
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                <TextInput value={label} onChangeText={setLabel} placeholder="Label (e.g. Baseline, After intake)" placeholderTextColor={C.faint} style={d.input} />
                <Button small title="SAVE" onPress={async () => { if (label.trim()) { await engine.saveRunAsPull(r, label.trim(), latestMod?.id ?? null); setSaving(null); } }} />
              </View>
            )}
          </View>
        );
      })}
      {recent.length > 0 && <Text style={d.note}>Labeled pulls join Setup A/B (Garage → Mods) with their label when the trip is saved. Discarded runs are left out of the trip.</Text>}
      {recent.length > 0 && <Button small kind="ghost" title="CLEAR RESULTS" onPress={() => engine.clearRuns()} style={{ marginTop: 10, alignSelf: 'flex-start' }} />}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  driveRec: { borderWidth: 1.25, borderRadius: 22, paddingHorizontal: 8, paddingVertical: 5, maxWidth: 145, minWidth: 112, flexShrink: 1, backgroundColor: C.panel },
  driveRecTitle: { fontSize: 10.5, fontFamily: F.head, letterSpacing: 0.25 },
  driveRecSource: { fontSize: 9.5, color: C.dim, fontFamily: F.label, textAlign: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, marginBottom: 8 },
  brand: { color: C.text, fontSize: 21, fontFamily: F.head, letterSpacing: 0.3, marginLeft: -3, textShadowColor: 'rgba(56,189,248,0.35)', textShadowRadius: 10 },
  iconBtn: { width: 30, height: 30, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, alignItems: 'center', justifyContent: 'center' },
  plaque: { position: 'absolute', bottom: 8, alignSelf: 'center', borderWidth: 1, borderColor: 'rgba(148,163,184,0.22)', borderRadius: 6, paddingHorizontal: 9, paddingVertical: 3, backgroundColor: 'rgba(11,17,30,0.85)' },
  modeBar: { flex: 1, flexDirection: 'row', height: 30, borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, padding: 2 },
  modeSeg: { flex: 1, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  modeOn: { backgroundColor: 'rgba(56,189,248,0.16)', borderWidth: 1, borderColor: 'rgba(56,189,248,0.55)' },
  modeT: { color: C.dim, fontFamily: F.head, fontSize: 10.5, letterSpacing: 0.9 },
  cue: { marginTop: 8, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, overflow: 'hidden' },
  cueRule: { height: 1, backgroundColor: C.line, marginHorizontal: 12 },
  cueAlert: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, paddingVertical: 8 },
  stageChip: { position: 'absolute', borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4, backgroundColor: 'rgba(11,17,30,0.8)' },
  stageChipT: { color: C.dim, fontFamily: F.label, fontSize: 9.5, letterSpacing: 1.1 },
  xray: { position: 'absolute', right: 8, bottom: 8, minWidth: 50, height: 26, borderRadius: 15, borderWidth: 1, borderColor: C.line, backgroundColor: 'rgba(11,17,30,0.8)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  xrayOn: { borderColor: C.accent, backgroundColor: 'rgba(56,189,248,0.22)' },
  xrayT: { color: C.dim, fontFamily: F.label, fontSize: 10, letterSpacing: 1.2 },
  pill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4, gap: 5, flexShrink: 1, backgroundColor: C.panel },
  dot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontSize: 10, fontFamily: F.label, letterSpacing: 1.2, flexShrink: 1 },
  rec: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  stealthBtn: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recText: { color: C.dim, fontFamily: F.mono, fontSize: 11, letterSpacing: 1, fontVariant: ['tabular-nums'] },
  speed: { color: C.text, fontSize: 96, fontFamily: F.head, fontVariant: ['tabular-nums'], lineHeight: 104, letterSpacing: -2, textShadowColor: 'rgba(255,255,255,0.25)', textShadowRadius: 18 },
  speedUnit: { color: C.dim, fontSize: 11, fontFamily: F.head, letterSpacing: 4, marginTop: -6 },
  rpm: { color: C.accent, fontSize: 24, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  rpmL: { color: C.dim, fontSize: 11, fontFamily: F.label, letterSpacing: 1.2 },
  gUnit: { color: C.dim, fontSize: 12, fontFamily: F.monoMed },
  bars: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, paddingHorizontal: 14, paddingVertical: 10, marginTop: 12 },
  throttleBar: { width: 120, height: 4, backgroundColor: C.panel2, borderRadius: 2, marginTop: 8, overflow: 'hidden' },
  throttleFill: { height: 4, backgroundColor: C.good },
  cta: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 16, marginTop: 12 },
  ctaTitle: { color: C.text, fontSize: 14, fontFamily: F.label, textAlign: 'center' },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 12, padding: 12, marginTop: 12, shadowOpacity: 0.5, shadowRadius: 12, elevation: 4 },
  kindTag: { fontFamily: F.label, fontSize: 9, letterSpacing: 1, opacity: 0.85, marginBottom: 1 },
  preflight: { backgroundColor: C.panel, borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10 },
  timerName: { color: C.faint, fontFamily: F.label, fontSize: 9, letterSpacing: 1.4, marginBottom: 2 },
  input: { flex: 1, color: C.text, fontFamily: F.mono, fontSize: 13, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  peekBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  drawer: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 10, marginTop: 6, gap: 8 },
  drawerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  drawerDot: { width: 8, height: 8, borderRadius: 4, marginTop: 4 },
  row: { flexDirection: 'row', gap: 10, marginTop: 10 },
  card: { flex: 1, backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 12, alignItems: 'center' },
  cardLabel: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2, alignSelf: 'flex-start', marginBottom: 4 },
  mid: { color: C.accent2, fontSize: 26, fontFamily: F.mono, fontVariant: ['tabular-nums'], textShadowColor: C.accent2, textShadowRadius: 10 },
  midUnit: { color: C.dim, fontSize: 10, fontFamily: F.label },
  gText: { color: C.text, fontFamily: F.mono, fontSize: 20, marginTop: 4, fontVariant: ['tabular-nums'] },
  gSub: { color: C.dim, fontSize: 10, fontFamily: F.monoMed, marginTop: 2, fontVariant: ['tabular-nums'] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  cell: { width: '31.5%' },
  note: { color: C.faint, fontSize: 11, fontFamily: F.label, marginTop: 12, textAlign: 'center' },
  dragCard: { borderWidth: 1.5, borderRadius: RADIUS + 4, padding: 18, alignItems: 'center', backgroundColor: C.panel, marginTop: 4 },
  dragStatus: { fontFamily: F.head, letterSpacing: 1.8, fontSize: 12 },
  dragTime: { color: C.text, fontSize: 64, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  dragS: { fontSize: 20, color: C.dim },
  runRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  runKind: { color: C.text, fontFamily: F.label, flex: 1 },
  runSlope: { color: C.dim, fontSize: 11, fontFamily: F.monoMed, width: 84 },
  runTime: { color: C.accent, fontFamily: F.mono, fontSize: 16, fontVariant: ['tabular-nums'] },
}));
