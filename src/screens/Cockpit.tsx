/**
 * Landscape ZLink Cockpit (live). Original digital instrument panel for the RZ34, sized for the Galaxy S25
 * in landscape (~780 × 360 dp): left 28 % instruments, centre 47 % RZ34 stage, right 25 % context panel.
 *
 *  - Top rail: wordmark, car, data source + measured rate, watch link, drive mode, REC, Coach, exit.
 *  - Left (fixed on every tab): speed and gear side by side, the linear RPM strip with the shift-target
 *    marker and the ShiftLight cue (same state machine as the watch ring), oil / coolant / intake-or-charge-air,
 *    one advisory slot.
 *  - Centre: the RZ34 wireframe (stable camera). A shift lights the drivetrain, boost lights the intake,
 *    speed lights the wheels. Demo inputs are labelled; stale or missing inputs dim the stage.
 *  - Right: Drive / Shifts / Thermals, and Diagnostics (raw OBD responses) while parked.
 *  - Mark Issue and Bookmark (drive black box) stay one tap away.
 *
 * Each region subscribes to only the engine slice it shows (useEngineSel), so the stage and the panel
 * don't re-render with every sample; shift cue state is read at full rate.
 */
import React, { useEffect, useState } from 'react';
import { DigitalTwin, twinAvailable, useViewerControl } from './DigitalTwin';
import { Showroom, stageModeFor } from '../ui/Showroom';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { F } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { connectionPill, engine, EngineState } from '../telemetry/engine';
import { useEngineSel } from './useEngine';
import { ModeChoice, setSettings, useSettings } from '../telemetry/settings';
import { autoLabel } from '../../packages/telemetry-core/src/autoMode';
import { isHeatSoak, KIND_LABEL, liveAlerts } from '../telemetry/alerts';
import { shiftPrompt } from '../../packages/telemetry-core/src/shiftLight';
import { cycleSmodeOverride } from './LiveWidgets';
import { K, SEM, useAccent } from '../cockpit/accent';
import { keyAge, valueState, ValueState } from '../cockpit/replayModel';
import { AccentPicker, Chip, Row, RpmStrip, Seg, SpeedGear, Tile, x as P } from './cockpit/parts';
import { RZ34Stage } from './cockpit/RZ34Stage';
import { useWatchLink } from './LiveViews';
import type { Sample } from '../telemetry/types';

const MODES: { key: ModeChoice; label: string }[] = [
  { key: 'auto', label: 'AUTO' }, { key: 'daily', label: 'DAILY' }, { key: 'backroad', label: 'BACKROAD' }, { key: 'circuit', label: 'CIRCUIT' }, { key: 'drag', label: 'DRAG' },
];
type Tab = 'drive' | 'shifts' | 'thermals' | 'diag';
const QUALITY: Record<string, { label: string; color: string }> = {
  good: { label: 'ON THE LIGHT', color: SEM.approach }, ok: { label: 'A LITTLE LATE', color: SEM.warn }, late: { label: 'LATE SHIFT', color: SEM.crit }, early: { label: 'SHORT SHIFT', color: '#22D3EE' },
};

/** Lock to landscape while mounted (the rest of ZLink stays portrait). */
function useLandscape() {
  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => undefined);
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined); };
  }, []);
}

const kindOf = () => engine.connectKind;
const isSim = () => kindOf() === 'sim';
const isPhone = () => kindOf() === 'phone';

/** Age of a PID key in the live history (ms since its last fresh reading), null when absent. */
function liveAge(hist: Sample[], key: string): number | null {
  if (!hist.length) return null;
  return keyAge(hist, hist.length - 1, key, 40);
}
const st8 = (present: boolean, age: number | null | undefined, derived = false): ValueState => valueState({ present, ageMs: age, derived, demo: isSim(), staleMs: 3000 });

export function Cockpit({ exit, openCoach }: { exit: () => void; openCoach?: () => void }) {
  useLandscape();
  const { width, height } = useWindowDimensions();
  const accent = useAccent();
  const [tab, setTab] = useState<Tab>('drive');
  // glass side panels with an 8 dp gutter; the outer sides keep 34 dp clear of the camera cut-out / rounded corners
  const GAP = 8, SIDE = 34;
  const leftW = Math.max(200, Math.round(width * 0.27));
  const rightW = Math.max(180, Math.round(width * 0.25));
  const centerW = width - leftW - rightW - SIDE * 2 - GAP * 2;
  const railH = 40;
  return (
    <View style={s.root}>
      <StatusBar hidden />
      <TopRail accent={accent} exit={exit} openCoach={openCoach} />
      <View style={{ flex: 1, flexDirection: 'row', paddingHorizontal: SIDE, paddingVertical: GAP, gap: GAP }}>
        <View style={[s.left, { width: leftW, borderTopColor: accent }]}><Instruments accent={accent} /></View>
        <View style={{ width: centerW }}><Stage accent={accent} tab={tab} w={centerW} h={height - railH - GAP * 2} /></View>
        <View style={[s.right, { width: rightW, borderTopColor: accent }]}>
          <Context accent={accent} tab={tab} setTab={setTab} />
        </View>
      </View>
    </View>
  );
}

function TopRail({ accent, exit, openCoach }: { accent: string; exit: () => void; openCoach?: () => void }) {
  const r = useEngineSel((e) => ({ status: e.status, source: e.source, hz: e.hz, reconnecting: e.reconnecting, recording: e.recording, hr: e.hr, auto: e.auto?.eff ?? null }), 500);
  const set = useSettings();
  const pill = connectionPill(r, kindOf());
  const w = useWatchLink();
  const pc = pill.tone === 'good' ? SEM.ok : pill.tone === 'warn' ? SEM.warn : K.faint;
  const nextMode = () => { const i = MODES.findIndex((m) => m.key === set.driveMode); const m = MODES[(i + 1) % MODES.length].key; setSettings({ driveMode: m }); engine.setSimDrag(m === 'drag'); };
  return (
    <View style={s.rail}>
      <Text style={s.word}><Text style={{ color: accent }}>Z</Text>Link</Text>
      <Text style={P.lab}>RZ34 · 2025 NISSAN Z</Text>
      <View style={{ flex: 1 }} />
      <View style={[s.railChip, { borderColor: K.line2 }]} accessibilityLabel={`Data source ${pill.label}`}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: pc }} />
        <Text style={[P.chipT, { color: K.text }]} numberOfLines={1}>{isSim() ? 'DEMO DRIVE · SIMULATED' : isPhone() ? 'PHONE SENSORS ONLY' : `LIVE OBD · ${pill.label}`}</Text>
      </View>
      {(w.kind === 'connected' || w.kind === 'lost' || r.hr != null) && (
        <View style={[s.railChip, { borderColor: w.kind === 'lost' ? SEM.warn : K.line2 }]} accessibilityLabel={`${w.label}. ${w.detail}`}>
          <Text style={[P.chipT, { color: w.kind === 'lost' ? SEM.warn : K.text }]} numberOfLines={1}>{w.kind === 'lost' ? 'WATCH LINK LOST' : 'WATCH'}{r.hr != null ? ` · ♥ ${Math.round(r.hr)}` : ''}</Text>
        </View>
      )}
      {r.recording && <View style={[s.railChip, { borderColor: SEM.crit }]}><View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: SEM.crit }} /><Text style={[P.chipT, { color: SEM.crit }]}>REC</Text></View>}
      <Pressable onPress={nextMode} hitSlop={6} style={[s.railChip, { borderColor: accent }]} accessibilityLabel="Drive mode, tap to change">
        <Text style={[P.chipT, { color: accent, fontFamily: F.head }]}>{set.driveMode === 'auto' ? autoLabel(r.auto ?? 'daily') : (MODES.find((m) => m.key === set.driveMode)?.label ?? 'DAILY')}</Text>
      </Pressable>
      {openCoach && (
        <Pressable onPress={openCoach} style={[s.railBtn, { backgroundColor: accent, shadowColor: accent, shadowOpacity: 0.8, shadowRadius: 10, elevation: 6 }]} accessibilityLabel="Open Coach">
          <Text style={{ color: K.ink, fontFamily: F.head, fontSize: 11, letterSpacing: 1 }}>COACH ›</Text>
        </Pressable>
      )}
      <Pressable onPress={exit} hitSlop={8} style={s.railBtn} accessibilityLabel="Exit cockpit"><Text style={{ color: K.sub, fontFamily: F.head, fontSize: 11 }}>✕</Text></Pressable>
    </View>
  );
}

function Instruments({ accent }: { accent: string }) {
  const u = useUnits();
  const set = useSettings();
  // numbers at 5 Hz; shift-light stage at full rate (never late)
  const n = useEngineSel((e) => ({ smp: e.sample, hist: e.history, status: e.status, rec: e.reconnecting, neutral: e.neutral }), 200);
  const sl = useEngineSel((e) => ({ stage: e.shiftLight.stage, target: e.shiftLight.target, next: e.shiftLight.nextGear, toShift: e.shiftLight.rpmToShift, rpm: e.sample?.rpm ?? null, last: e.lastShiftLight }), 0);
  const adv = useEngineSel((e) => advisory(e, set, u), 500);
  const smp = n.smp, v = smp?.v ?? {};
  const live = n.status === 'live' && !n.rec;
  const temp = (c: number | undefined) => (c == null ? '' : Math.round(fmt.temp(c, u)).toString());
  const gear = isPhone() || smp?.gear == null ? '—' : String(smp.gear);
  const target = sl.target ?? set.dashShiftRpm;
  const catKey = v.cact != null && set.verifiedSensors.includes('cact') ? 'cact' : 'iat';
  const cue = sl.stage === 'ready' ? { t: `${(sl.toShift ?? 0).toLocaleString()} RPM TO SHIFT`, c: SEM.warn } : sl.stage === 'shift' ? { t: shiftPrompt(sl.next) || 'SHIFT', c: SEM.crit } : sl.stage === 'overRev' ? { t: `OVER-REV ${shiftPrompt(sl.next)}`, c: SEM.crit } : sl.stage === 'approach' ? { t: `SHIFT AT ${target.toLocaleString()}`, c: SEM.approach } : null;
  const q = sl.last && Date.now() - sl.last.t < 2500 ? QUALITY[sl.last.quality] : null;
  return (
    <View style={{ flex: 1, gap: 7 }}>
      <SpeedGear speed={smp ? String(Math.round(fmt.speed(smp.speed, u))) : '—'} unit={fmt.speedUnit(u)} source={isPhone() ? 'GPS' : isSim() ? 'SIM' : 'OBD 0D'} gear={gear} gearSub={isPhone() ? 'NO GEAR SIGNAL' : n.neutral ? 'NO RATIO MATCH' : '≈ RATIO'} accent={accent} dim={!live} />
      <View>
        <RpmStrip rpm={sl.rpm} target={target} accent={accent} dim={!live} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 3 }}>
          <Text style={[P.num, { fontSize: 17 }]}>{sl.rpm == null ? '—' : Math.round(sl.rpm).toLocaleString()} <Text style={P.lab}>RPM</Text></Text>
          {cue ? <Text style={[P.lab, { color: cue.c, fontFamily: F.head }]} numberOfLines={1}>{cue.t}</Text> : q ? <Text style={[P.lab, { color: q.color, fontFamily: F.head }]}>{q.label}</Text> : <Text style={P.lab}>│ SHIFT {target.toLocaleString()}</Text>}
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 5 }}>
        <Tile label="OIL" value={temp(v.oil)} unit={fmt.tempUnit(u)} state={st8(v.oil != null, liveAge(n.hist, 'oil'))} />
        <Tile label="COOLANT" value={temp(v.coolant)} unit={fmt.tempUnit(u)} state={st8(v.coolant != null, liveAge(n.hist, 'coolant'))} />
        <Tile label={catKey === 'cact' ? 'CHARGE AIR' : 'INTAKE AIR'} value={temp(v[catKey])} unit={fmt.tempUnit(u)} state={st8(v[catKey] != null, liveAge(n.hist, catKey))} note={v[catKey] != null && catKey === 'cact' ? 'VERIFIED' : undefined} />
      </View>
      <View style={[s.adv, { borderColor: adv.color + '66', backgroundColor: adv.color + '14' }]} accessibilityLabel={`${adv.kind}: ${adv.text}`}>
        <Text style={[P.lab, { color: adv.color, fontFamily: F.head }]}>{adv.icon} {adv.kind}</Text>
        <Text style={{ color: K.text, fontFamily: F.label, fontSize: 11 }} numberOfLines={2}>{adv.text}</Text>
      </View>
    </View>
  );
}

function advisory(e: EngineState, set: ReturnType<typeof useSettings>, u: ReturnType<typeof useUnits>) {
  const smp = e.sample, v = smp?.v ?? {};
  const alerts = liveAlerts({ v, rpm: smp?.rpm ?? null, speed: smp?.speed ?? null, warmupSec: e.warmupSec, cooldownSec: e.cooldownSec, knockRetard: e.knock.retard, soak: e.soak, opc: e.opc, reconnecting: e.reconnecting, now: Date.now(), mil: e.mil, dtcCount: e.dtcs?.length ?? 0, verified: isSim() ? undefined : set.verifiedSensors }, set, u);
  const top = alerts[0];
  if (top) {
    const color = top.level === 'crit' ? SEM.crit : top.level === 'warn' || top.level === 'knock' ? SEM.warn : SEM.boost;
    return { kind: KIND_LABEL[top.kind] + (alerts.length > 1 ? ` +${alerts.length - 1}` : ''), text: top.text, color, icon: top.level === 'crit' ? '⚠' : '!' };
  }
  if (e.cooldownSec > 0) return { kind: 'ZLINK ADVISORY', text: `Turbo cool-down: idle about ${e.cooldownSec} s`, color: SEM.boost, icon: 'i' };
  if (v.oil != null && v.oil >= set.oilWarmC) return { kind: 'STATUS', text: `Oil warm · ${Math.round(fmt.temp(v.oil, u))}${fmt.tempUnit(u)} measured`, color: SEM.ok, icon: '✓' };
  if (v.oil != null) return { kind: 'STATUS', text: `Oil cold · ${Math.round(fmt.temp(v.oil, u))}${fmt.tempUnit(u)}, warming up`, color: SEM.warn, icon: '!' };
  return { kind: 'STATUS', text: e.status === 'live' ? 'No alerts' : 'Not connected', color: K.faint, icon: '·' };
}

function Stage({ accent, tab, w, h }: { accent: string; tab: Tab; w: number; h: number }) {
  const u = useUnits();
  const f = useEngineSel((e) => {
    const smp = e.sample;
    const boostFresh = !!smp && (!smp.fresh || smp.fresh.includes('map') || smp.fresh.includes('boost'));
    return {
      live: e.status === 'live' && !e.reconnecting,
      shift: e.shiftLight.stage === 'shift' || e.shiftLight.stage === 'post' || (!!e.lastShiftLight && Date.now() - e.lastShiftLight.t < 900),
      boost: smp && boostFresh ? Math.round(smp.boost) : null,
      speed: smp ? Math.round(smp.speed) : 0,
      cue: e.shiftLight.stage === 'shift' || e.shiftLight.stage === 'overRev' ? shiftPrompt(e.shiftLight.nextGear) || 'SHIFT' : null,
    };
  }, 120);
  const fx = { drive: f.shift, intake: f.boost != null && f.boost > 5 ? f.boost / 110 : 0, wheels: tab === 'drive' && f.speed > 3, engine: tab === 'thermals' };
  // the viewer keeps its own button bar (X-Ray, Exterior, Cockpit, Drivetrain X-Ray, Demo Pull, Cluster, MFD), wrapped
  // onto a second row when the centre is narrow; the host only reads its camera state for the stage lighting
  const { control, state: vs } = useViewerControl('wrap');
  const barH = 56, stageH = h - barH - 8;
  return (
    <View style={{ flex: 1, gap: 8 }}>
      {/* The offline 3D twin is the only car view. The old wireframe stays only where the twin can't run (not Android). */}
      <Showroom width={w} height={stageH} mode={stageModeFor(vs, twinAvailable)} topInset={twinAvailable ? 72 : 0}
        viewer={twinAvailable ? <DigitalTwin control={control} /> : <RZ34Stage width={w} height={stageH} accent={accent} fx={fx} dim={!f.live} staticOnly />}>
        {(isSim() || vs.demo) && <View pointerEvents="none" style={{ position: 'absolute', right: 10, bottom: 10 }}><Chip text={vs.demo ? 'DEMO PULL · SIMULATED' : 'SIMULATED INPUTS'} accent={accent} color={SEM.warn} /></View>}
        {f.cue && (
          <View pointerEvents="none" style={[s.cue, { borderColor: SEM.crit }]}>
            <Text style={{ color: '#fff', fontFamily: F.head, fontSize: 34, letterSpacing: 2 }}>{f.cue}</Text>
          </View>
        )}
      </Showroom>
      <View style={[s.bar, { height: barH }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[P.lab, { color: f.live ? K.sub : SEM.warn }]} numberOfLines={1}>{f.live ? 'LIVE · CAR FX' : 'NO LIVE DATA · READINGS SHOW --'}</Text>
          <View style={{ flexDirection: 'row', gap: 5, flexWrap: 'nowrap', overflow: 'hidden' }}>
            <Chip text="SHIFT" on={fx.drive} accent={accent} />
            <Chip text={f.boost == null || !f.live ? 'BOOST --' : `BOOST ${fmt.boost(f.boost, u).toFixed(1)} ${fmt.boostUnit(u)}`} on={fx.intake > 0} accent={accent} />
            <Chip text={`WHEELS · ${f.live ? Math.round(fmt.speed(f.speed, u)) : '--'}`} on={fx.wheels} accent={accent} />
          </View>
        </View>
        <AccentPicker accent={accent} />
      </View>
    </View>
  );
}

function Context({ accent, tab, setTab }: { accent: string; tab: Tab; setTab: (t: Tab) => void }) {
  const u = useUnits();
  const set = useSettings();
  const c = useEngineSel((e) => ({ smp: e.sample, hist: e.history, last: e.lastShiftLight, rev: e.shiftHud.revMatch, target: e.shiftLight.target, stage: e.shiftLight.stage, imu: e.imuLearned, hz: e.hz, adapter: e.adapter, drops: e.dropouts, supported: e.supported.length, dtcs: e.dtcs?.length ?? null, lastTrip: e.lastTrip, recording: e.recording, knock: e.knock }), 250);
  const [flash, setFlash] = useState<{ k: string; t: number } | null>(null);
  const smp = c.smp, v = smp?.v ?? {};
  const parked = !smp || smp.speed < 1;
  useEffect(() => { if (!parked && tab === 'diag') setTab('drive'); }, [parked, tab]);
  const age = (k: string) => liveAge(c.hist, k);
  const temp = (k: string) => (v[k] == null ? '' : Math.round(fmt.temp(v[k], u)).toString());
  const tabs: { key: Tab; label: string }[] = [{ key: 'drive', label: 'DRIVE' }, { key: 'shifts', label: 'SHIFTS' }, { key: 'thermals', label: 'THERM' }, ...(parked ? [{ key: 'diag' as Tab, label: 'DIAG' }] : [])];
  const rows = (() => {
    if (tab === 'drive') return [
      <Row key="b" label="BOOST" value={smp ? fmt.boost(smp.boost, u).toFixed(1) : ''} unit={fmt.boostUnit(u)} tag="MAP 0B − baro 33" state={st8(!!smp && !isPhone(), age('map'), true)} bar={smp ? smp.boost / 140 : null} accent={accent} meter />,
      <Row key="p" label="PEDAL" value={v.pedal != null ? Math.round(smp!.throttle).toString() : smp ? Math.round(smp.throttle).toString() : ''} unit="%" tag={v.pedal != null ? 'PID 49, RZ34 scaled' : 'throttle plate'} state={st8(!!smp && !isPhone(), age('pedal'), true)} bar={smp ? smp.throttle / 100 : null} accent={accent} meter />,
      <Row key="lg" label="LONG G" value={smp ? (smp.gLon >= 0 ? '+' : '') + smp.gLon.toFixed(2) : ''} unit="g" tag={c.imu > 0 ? 'phone IMU · calibrated' : 'phone IMU · learning'} state={st8(!!smp, null, true)} bar={smp ? Math.abs(smp.gLon) / 1.2 : null} accent={accent} meter />,
      <Row key="la" label="LAT G" value={smp ? Math.abs(smp.gLat).toFixed(2) : ''} unit="g" tag="phone IMU" state={st8(!!smp, null, true)} bar={smp ? Math.abs(smp.gLat) / 1.2 : null} accent={accent} meter />,
      <Row key="k" label="KNOCK RETARD" value={c.knock.estimated ? '' : c.knock.retard.toFixed(1)} unit="°" tag={c.knock.estimated ? 'not measured on this car' : 'measured'} state={c.knock.estimated ? 'unavailable' : 'measured'} />,
    ];
    if (tab === 'shifts') return [
      <Row key="cue" label="SHIFT CUE" value={c.stage === 'off' ? 'OFF' : c.stage.toUpperCase()} tag={`target ${(c.target ?? set.dashShiftRpm).toLocaleString()} rpm`} state={smp ? 'measured' : 'unavailable'} detail />,
      <Row key="last" label="LAST SHIFT" value={c.last ? `${c.last.from}→${c.last.to}` : ''} tag={c.last ? `${c.last.cueToLockMs != null ? `cue→lock ${c.last.cueToLockMs} ms · ` : ''}${c.last.quality}` : 'none yet'} state={c.last ? 'derived' : 'unavailable'} detail />,
      <Row key="rm" label={c.rev ? `REV-MATCH → ${c.rev.gear}` : 'REV-MATCH'} value={c.rev ? Math.round(c.rev.rpm).toLocaleString() : ''} unit="rpm" tag={c.rev ? (c.rev.inWindow ? 'in the window' : `blip to ${Math.round(c.rev.lo).toLocaleString()}–${Math.round(c.rev.hi).toLocaleString()}`) : 'shown while braking for a downshift'} state={c.rev ? 'derived' : 'unavailable'} detail />,
      <Row key="peak" label="PEAK RPM" value={c.last ? c.last.peakRpm.toLocaleString() : ''} tag="before last shift" state={c.last ? 'measured' : 'unavailable'} detail />,
      <Row key="slip" label="CLUTCH SLIP" value="" tag="no verified signal" state="unavailable" />,
    ];
    if (tab === 'thermals') return [
      <Row key="o" label="OIL" value={temp('oil')} unit={fmt.tempUnit(u)} tag="OBD 5C" state={st8(v.oil != null, age('oil'))} />,
      <Row key="c" label="COOLANT" value={temp('coolant')} unit={fmt.tempUnit(u)} tag="OBD 05" state={st8(v.coolant != null, age('coolant'))} />,
      <Row key="i" label="INTAKE AIR" value={temp('iat')} unit={fmt.tempUnit(u)} tag={v.iatSensor != null ? 'OBD 0168 sensor 1' : 'OBD 0F'} state={st8(v.iat != null, age('iat'))} />,
      <Row key="i2" label="INTAKE SENSOR 2" value={temp('iatSensor2')} unit={fmt.tempUnit(u)} tag="0168 S2 · identity unverified" tagColor={SEM.warn} state={st8(v.iatSensor2 != null, age('iatSensor2'))} />,
      <Row key="t" label="TURBO SPEED" value={v.turboRpm != null ? `${Math.round(v.turboRpm / 1000)}k` : ''} unit="rpm" tag="OBD 74" state={st8(v.turboRpm != null, age('turboRpm'))} />,
      <Row key="cat" label="CAT B1" value={temp('catTemp1')} unit={fmt.tempUnit(u)} tag="OBD 3C" state={st8(v.catTemp1 != null, age('catTemp1'))} />,
    ];
    return [
      <Row key="pb" label="BOOST SOURCE" value="" tag="MAP 0B − baro 33 (gauge)" state="measured" detail />,
      <Row key="pp" label="PEDAL SOURCE" value="" tag={v.pedal != null ? 'PID 49, rescaled for the RZ34' : 'throttle plate PID 11'} state="measured" detail />,
      <Row key="pg" label="G SOURCE" value="" tag={c.imu > 0 ? 'phone IMU, calibrated to the car' : 'phone IMU, still learning mount'} state="measured" detail />,
      <Row key="pt" label="TEMPS" value="" tag={`oil 5C · coolant 05 · intake ${v.iatSensor != null ? '0168 S1' : '0F'}`} state="measured" detail />,
      <Row key="src" label="OBD RESPONSES" value={c.hz > 0 ? c.hz.toFixed(1) : ''} unit="Hz" tag={c.adapter || 'no adapter'} state={c.hz > 0 ? 'measured' : 'unavailable'} detail />,
      <Row key="pid" label="PIDS ANSWERED" value={c.supported ? String(c.supported) : ''} tag={`${c.drops} reconnect${c.drops === 1 ? '' : 's'} this session`} state={c.supported ? 'measured' : 'unavailable'} detail />,
      <Row key="dtc" label="STORED DTCS" value={c.dtcs == null ? '' : String(c.dtcs)} tag="Mode 03" state={c.dtcs == null ? 'unavailable' : 'measured'} detail />,
      <Pressable key="sm" onPress={cycleSmodeOverride}><Row label="SYNCHROREV (PARKED)" value={set.smodeOverride.toUpperCase()} tag="tap to change" state="measured" detail /></Pressable>,
      ...(c.lastTrip ? [<Row key="lt" label="LAST TRIP PUSH" value={String(c.lastTrip.pushScore)} tag={c.lastTrip.best ? `${c.lastTrip.best.kind} ${c.lastTrip.best.seconds.toFixed(2)} s` : 'push score'} state="derived" />] : []),
    ];
  })();
  const hit = (k: string) => flash && flash.k === k && Date.now() - flash.t < 800;
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <Seg value={tab} options={tabs} onChange={setTab} accent={accent} size="s" />
      <View style={{ flex: 1, overflow: 'hidden' }}>{rows}</View>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        <Pressable onPress={() => { engine.markIssue('cockpit', Date.now()); setFlash({ k: 'm', t: Date.now() }); }} style={[s.bb, { borderColor: SEM.crit }, hit('m') && { backgroundColor: SEM.crit }]} accessibilityLabel="Mark issue">
          <Text style={[s.bbT, { color: hit('m') ? K.ink : SEM.crit }]}>{hit('m') ? 'LOGGED' : 'MARK ISSUE'}</Text>
        </Pressable>
        <Pressable onPress={() => { engine.bookmark(Date.now()); setFlash({ k: 'b', t: Date.now() }); }} style={[s.bb, { borderColor: accent }, hit('b') && { backgroundColor: accent }]} accessibilityLabel="Bookmark">
          <Text style={[s.bbT, { color: hit('b') ? K.ink : accent }]}>{c.recording ? 'BOOKMARK' : 'NOT REC'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: K.bg },
  rail: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 40, paddingRight: 34, borderBottomWidth: 1, borderBottomColor: K.line, backgroundColor: K.rail },
  word: { color: K.text, fontFamily: F.head, fontSize: 19, letterSpacing: 0.5 },
  railChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 8, paddingHorizontal: 9, height: 28, maxWidth: 220, backgroundColor: K.panel },
  railBtn: { height: 28, minWidth: 34, paddingHorizontal: 12, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  left: { padding: 10, borderRadius: 16, borderWidth: 1, borderColor: K.line, borderTopColor: K.top, backgroundColor: K.panel },
  right: { padding: 8, borderRadius: 16, borderWidth: 1, borderColor: K.line, borderTopColor: K.top, backgroundColor: K.panel },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 6, borderRadius: 16, borderWidth: 1, borderColor: K.line, borderTopColor: K.top, backgroundColor: K.panel },
  adv: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5 },
  cue: { position: 'absolute', top: 30, alignSelf: 'center', borderWidth: 2, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 4, backgroundColor: 'rgba(255,77,79,0.25)' },
  bb: { flex: 1, minHeight: 44, borderWidth: 1.5, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  bbT: { fontFamily: F.head, fontSize: 10.5, letterSpacing: 1 },
});
