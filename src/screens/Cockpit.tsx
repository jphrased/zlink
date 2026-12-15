/**
 * Landscape ZLink Cockpit (live), Galaxy S25 in landscape (~832 × 384 dp, minus the camera cutout and
 * gesture-navigation insets).
 *
 *  - Header: ZLink · RZ34, connection source, small REC indicator, drive mode, one-tap Coach, exit.
 *  - Left (fixed in every state): one compact cluster: speed and gear side by side, RPM strip with the
 *    configured shift-target tick, and the oil / coolant / intake strip built into the same surface.
 *    Em dashes when offline. A completed shift shows once beside the gear ("2 → 3") and fades.
 *  - Centre: the RZ34 (rear ¾, same camera in every state). A confirmed shift briefly lights the
 *    drivetrain path; a live shift cue is a separate red prompt over the stage.
 *  - Right: Drive / Shifts / Thermals rows, Bookmark as the footer action, Mark Issue and raw OBD under "⋯".
 *    Offline, centre and right merge: the car with one connection bar (Connect to your Z + phone sensors).
 *
 * Each region subscribes only to the engine slice it shows (useEngineSel); shift cue state is read at
 * full rate so the cue is never late.
 */
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { F } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { engine, EngineState } from '../telemetry/engine';
import { connectToZ, connLabel } from './Dashboard';
import { useEngineSel } from './useEngine';
import { DriveMode, setSettings, useSettings } from '../telemetry/settings';
import { isHeatSoak, KIND_LABEL, liveAlerts } from '../telemetry/alerts';
import { shiftPrompt } from '../../packages/telemetry-core/src/shiftLight';
import { cycleSmodeOverride } from './LiveWidgets';
import { K, SEM, useAccent } from '../cockpit/accent';
import { keyAge, valueState, ValueState } from '../cockpit/replayModel';
import { AccentPicker, Instrument, Row, RpmStrip, Seg, TempStrip, x as P } from './cockpit/parts';
import { RZ34Stage } from './cockpit/RZ34Stage';
import type { Sample } from '../telemetry/types';

const MODES: { key: DriveMode; label: string }[] = [
  { key: 'daily', label: 'DAILY' }, { key: 'backroad', label: 'BACKROAD' }, { key: 'circuit', label: 'CIRCUIT' }, { key: 'drag', label: 'DRAG' },
];
type Tab = 'drive' | 'shifts' | 'thermals' | 'more';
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

export function Cockpit({ exit, openCoach, goGarage }: { exit: () => void; openCoach?: () => void; goGarage?: () => void }) {
  useLandscape();
  const { width, height } = useWindowDimensions();
  const ins = useSafeAreaInsets();
  const accent = useAccent();
  const [tab, setTab] = useState<Tab>('drive');
  const live = useEngineSel((e) => e.status === 'live', 0);
  const padL = Math.max(ins.left, 12), padR = Math.max(ins.right, 12), padB = ins.bottom;
  const innerW = width - padL - padR;
  const leftW = Math.round(Math.max(216, innerW * 0.28));
  const rightW = Math.round(Math.max(188, innerW * 0.24));
  const centerW = innerW - leftW - rightW;
  const railH = 40;
  const bodyH = height - railH - padB;
  const barH = 64; // offline connection bar under the car
  return (
    <View style={[s.root, { paddingLeft: padL, paddingRight: padR, paddingBottom: padB }]}>
      <StatusBar hidden />
      <TopRail accent={accent} exit={exit} openCoach={openCoach} />
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={{ width: leftW, paddingVertical: 8 }}><Instruments accent={accent} /></View>
        {live ? (
          <>
            <View style={{ width: centerW }}><Stage accent={accent} w={centerW} h={bodyH} /></View>
            <View style={{ width: rightW, paddingVertical: 8, paddingLeft: 4 }}><Context accent={accent} tab={tab} setTab={setTab} /></View>
          </>
        ) : (
          <View style={{ width: centerW + rightW, paddingLeft: 8 }}>
            <Stage accent={accent} w={centerW + rightW - 8} h={bodyH - barH - 8} />
            <Offline goGarage={goGarage ?? exit} height={barH} />
          </View>
        )}
      </View>
    </View>
  );
}

function TopRail({ accent, exit, openCoach }: { accent: string; exit: () => void; openCoach?: () => void }) {
  const r = useEngineSel((e) => ({ status: e.status, source: e.source, hz: e.hz, reconnecting: e.reconnecting, recording: e.recording, hr: e.hr, started: e.tripStartedAt }), 500);
  const set = useSettings();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const c = connLabel(r, kindOf());
  const pc = c.tone === 'good' ? SEM.ok : c.tone === 'warn' || c.tone === 'sim' ? SEM.warn : c.tone === 'bad' ? SEM.crit : K.faint;
  const text = c.tone === 'good' ? `CONNECTED · ${c.text}${r.hz > 0 ? ` · ${r.hz < 10 ? r.hz.toFixed(1) : Math.round(r.hz)} Hz` : ''}` : c.text;
  const nextMode = () => { const i = MODES.findIndex((m) => m.key === set.driveMode); const m = MODES[(i + 1) % MODES.length].key; setSettings({ driveMode: m }); engine.setSimDrag(m === 'drag'); };
  const secs = r.started ? Math.floor((Date.now() - r.started) / 1000) : 0;
  return (
    <View style={s.rail}>
      <Text style={s.word}><Text style={{ color: accent }}>Z</Text>LINK</Text>
      <View style={{ width: 1, height: 16, backgroundColor: K.line2 }} />
      <Text style={[P.lab, { fontSize: 10, color: K.sub }]}>RZ34</Text>
      <View style={{ flex: 1 }} />
      <View style={s.status} accessibilityLabel={`Connection ${text}`}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: pc }} />
        <Text style={[s.statusT, { color: c.tone === 'off' ? K.sub : c.tone === 'good' ? K.text : pc }]} numberOfLines={1}>{text}</Text>
      </View>
      {r.hr != null && <Text style={[s.statusT, { color: K.sub }]}>⌚ ♥ {Math.round(r.hr)}</Text>}
      {r.recording && r.status === 'live' && (
        <View style={s.status} accessibilityLabel="Recording">
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: SEM.crit }} />
          <Text style={[s.statusT, { color: K.text, fontFamily: F.mono }]}>{`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`}</Text>
        </View>
      )}
      <Pressable onPress={nextMode} hitSlop={6} style={s.railChip} accessibilityLabel="Drive mode, tap to change">
        <Text style={[s.railChipT, { color: K.text }]}>{(MODES.find((m) => m.key === set.driveMode)?.label ?? 'DAILY')}</Text>
      </Pressable>
      {openCoach && (
        <Pressable onPress={openCoach} hitSlop={6} style={[s.railChip, { borderColor: accent }]} accessibilityLabel="Open Coach">
          <Text style={[s.railChipT, { color: accent }]}>COACH ›</Text>
        </Pressable>
      )}
      <Pressable onPress={exit} hitSlop={8} style={s.exit} accessibilityLabel="Exit cockpit"><Text style={{ color: K.sub, fontFamily: F.head, fontSize: 13 }}>✕</Text></Pressable>
    </View>
  );
}

function Instruments({ accent }: { accent: string }) {
  const u = useUnits();
  const set = useSettings();
  // numbers at 5 Hz; shift-light stage at full rate (never late)
  const n = useEngineSel((e) => ({ smp: e.status === 'live' ? e.sample : null, hist: e.history, rec: e.reconnecting, neutral: e.neutral }), 200);
  const sl = useEngineSel((e) => ({ stage: e.shiftLight.stage, target: e.shiftLight.target, next: e.shiftLight.nextGear, toShift: e.shiftLight.rpmToShift, rpm: e.status === 'live' && kindOf() !== 'phone' ? e.sample?.rpm ?? null : null, last: e.lastShiftLight }), 0);
  const adv = useEngineSel((e) => advisory(e, set, u), 500);
  const smp = n.smp, v = smp?.v ?? {};
  const temp = (c: number | undefined) => (c == null || !smp ? null : Math.round(fmt.temp(c, u)).toString());
  const gear = !smp || isPhone() ? null : smp.gear == null ? 'N' : String(smp.gear);
  const target = sl.target ?? set.dashShiftRpm;
  const catKey = v.cact != null && set.verifiedSensors.includes('cact') ? 'cact' : 'iat';
  const cue = sl.stage === 'ready' ? { t: `${(sl.toShift ?? 0).toLocaleString()} TO SHIFT`, c: SEM.warn } : sl.stage === 'shift' ? { t: shiftPrompt(sl.next) || 'SHIFT', c: SEM.crit } : sl.stage === 'overRev' ? { t: `OVER-REV ${shiftPrompt(sl.next)}`, c: SEM.crit } : sl.stage === 'approach' ? { t: `SHIFT AT ${target.toLocaleString()}`, c: SEM.approach } : null;
  // completed shift: shown once beside the gear, fading back to the confirmed gear over ~2.5 s; the timing
  // judgment only when the recorded event has a cue → lock time to judge
  const sinceShift = sl.last ? Date.now() - sl.last.t : Infinity;
  const done = sinceShift < 2500 ? { from: sl.last!.from, to: sl.last!.to, fade: sinceShift < 900 ? 1 : 1 - (sinceShift - 900) / 1600 } : null;
  const q = done && sl.last!.cueToLockMs != null ? QUALITY[sl.last!.quality] ?? null : null;
  const stale = (k: string) => { const a = liveAge(n.hist, k); return a != null && a > 3000; };
  return (
    <View style={{ flex: 1, gap: 8 }}>
      <Instrument fill speed={smp ? String(Math.round(fmt.speed(smp.speed, u))) : null} unit={fmt.speedUnit(u)} gear={gear} gearSub={isPhone() ? 'NEEDS RPM' : undefined} accent={accent} shift={done}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 8 }}>
          <Text style={P.lab}>RPM  <Text style={[P.num, { fontSize: 15, color: sl.rpm == null ? K.faint : K.text }]}>{sl.rpm == null ? '—' : Math.round(sl.rpm).toLocaleString()}</Text></Text>
          {cue ? <Text style={[P.lab, { color: cue.c, fontFamily: F.head }]} numberOfLines={1}>{cue.t}</Text>
            : q ? <Text style={[P.lab, { color: q.color, fontFamily: F.head }]}>{q.label}</Text>
            : <Text style={P.lab}><Text style={{ color: accent }}>▍</Text>SHIFT {target.toLocaleString()}</Text>}
        </View>
        <RpmStrip rpm={sl.rpm} target={target} accent={accent} n={36} height={14} />
        <TempStrip bare items={[
        { label: 'OIL', value: temp(v.oil), unit: fmt.tempUnit(u), warn: v.oil != null && v.oil > set.oilHotC, note: stale('oil') ? 'STALE' : undefined },
        { label: 'COOLANT', value: temp(v.coolant), unit: fmt.tempUnit(u), warn: v.coolant != null && v.coolant > set.coolantHotC, note: stale('coolant') ? 'STALE' : undefined },
        { label: catKey === 'cact' ? 'CHARGE AIR' : 'INTAKE', value: temp(v[catKey]), unit: fmt.tempUnit(u), note: stale(catKey) ? 'STALE' : undefined },
        ]} />
      </Instrument>
      {adv && (
        <View style={[s.adv, { borderColor: adv.color + '66', backgroundColor: adv.color + '14' }]} accessibilityLabel={`${adv.kind}: ${adv.text}`}>
          <Text style={[P.lab, { color: adv.color, fontFamily: F.head }]}>{adv.icon} {adv.kind}</Text>
          <Text style={{ color: K.text, fontFamily: F.label, fontSize: 11 }} numberOfLines={2}>{adv.text}</Text>
        </View>
      )}
    </View>
  );
}

/** Only real alerts and the turbo cool-down get the advisory slot; quiet otherwise. */
function advisory(e: EngineState, set: ReturnType<typeof useSettings>, u: ReturnType<typeof useUnits>) {
  if (e.status !== 'live') return null;
  const smp = e.sample, v = smp?.v ?? {};
  const alerts = liveAlerts({ v, rpm: smp?.rpm ?? null, speed: smp?.speed ?? null, warmupSec: e.warmupSec, cooldownSec: e.cooldownSec, knockRetard: e.knock.retard, soak: e.soak, opc: e.opc, reconnecting: e.reconnecting, now: Date.now(), mil: e.mil, dtcCount: e.dtcs?.length ?? 0, verified: isSim() ? undefined : set.verifiedSensors }, set, u);
  const top = alerts[0];
  if (top) {
    const color = top.level === 'crit' ? SEM.crit : top.level === 'warn' || top.level === 'knock' ? SEM.warn : SEM.boost;
    return { kind: KIND_LABEL[top.kind] + (alerts.length > 1 ? ` +${alerts.length - 1}` : ''), text: top.text, color, icon: top.level === 'crit' ? '⚠' : '!' };
  }
  if (e.cooldownSec > 0) return { kind: 'TURBO COOL-DOWN', text: `Idle about ${e.cooldownSec} s before switching off`, color: SEM.boost, icon: 'i' };
  return null;
}

function Stage({ accent, w, h }: { accent: string; w: number; h: number }) {
  const set = useSettings();
  const f = useEngineSel((e) => {
    const recent = e.lastShiftLight && Date.now() - e.lastShiftLight.t < 900 ? e.lastShiftLight : null;
    return {
      live: e.status === 'live' && !e.reconnecting,
      // completed (confirmed) shift: a brief drivetrain highlight; the gear change itself shows by the gear readout
      shift: !!recent || (e.status === 'live' && e.shiftLight.stage === 'post'),
      // live cue: shift now (before the driver has shifted), a separate red prompt
      cue: e.status === 'live' && (e.shiftLight.stage === 'shift' || e.shiftLight.stage === 'overRev') ? shiftPrompt(e.shiftLight.nextGear) || 'SHIFT' : null,
    };
  }, 120);
  return (
    <View style={{ flex: 1 }}>
      <RZ34Stage width={w} height={h} accent={accent} fx={{ drive: f.shift, intake: 0, wheels: false, engine: false }} dim={!f.live} staticOnly={set.cockpitStage === 'static'} view={set.stageView} fill={0.94} />
      {f.cue && (
        <View pointerEvents="none" style={[s.cue, { borderColor: SEM.crit }]} accessibilityLabel={`Shift cue: ${f.cue}`}>
          <Text style={{ color: '#fff', fontFamily: F.head, fontSize: 26, letterSpacing: 2 }}>{f.cue}</Text>
        </View>
      )}
    </View>
  );
}

/** Offline: one connection bar under the car. Primary Connect to your Z, secondary phone sensors, one instruction. */
function Offline({ goGarage, height }: { goGarage: () => void; height: number }) {
  const st = useEngineSel((e) => ({ status: e.status }), 300);
  const set = useSettings();
  const accent = useAccent();
  const busy = st.status === 'connecting';
  const title = busy ? 'Connecting to your Z…' : st.status === 'error' ? 'Adapter didn’t answer' : set.lastAdapter ? 'Adapter disconnected' : 'No adapter paired yet';
  const hint = busy ? 'Keep the ignition on.' : st.status === 'error' ? 'Check the ignition is on, then try again.' : set.lastAdapter ? 'Turn the ignition on, then reconnect.' : 'Plug in the adapter, ignition on, then pair it.';
  return (
    <View style={[s.off, { height }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.offT} numberOfLines={1}>{title}</Text>
        <Text style={s.offS} numberOfLines={2}>{hint}</Text>
      </View>
      {!busy && (
        <>
          <Pressable onPress={() => engine.connect('phone')} style={({ pressed }) => [s.offBtn2, { opacity: pressed ? 0.75 : 1 }]} accessibilityRole="button">
            <Text style={s.offBtn2T}>Use phone sensors</Text>
          </Pressable>
          <Pressable onPress={() => connectToZ(goGarage)} style={({ pressed }) => [s.offBtn, { backgroundColor: accent, opacity: pressed ? 0.75 : 1 }]} accessibilityRole="button">
            <Text style={s.offBtnT}>CONNECT TO YOUR Z</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

function Context({ accent, tab, setTab }: { accent: string; tab: Tab; setTab: (t: Tab) => void }) {
  const u = useUnits();
  const set = useSettings();
  const c = useEngineSel((e) => ({ smp: e.sample, hist: e.history, last: e.lastShiftLight, rev: e.shiftHud.revMatch, target: e.shiftLight.target, stage: e.shiftLight.stage, imu: e.imuLearned, hz: e.hz, adapter: e.adapter, drops: e.dropouts, supported: e.supported.length, dtcs: e.dtcs?.length ?? null, lastTrip: e.lastTrip, recording: e.recording, knock: e.knock }), 250);
  const [flash, setFlash] = useState<{ k: string; t: number } | null>(null);
  const hit = (k: string) => !!flash && flash.k === k && Date.now() - flash.t < 1200;
  const smp = c.smp, v = smp?.v ?? {};
  const age = (k: string) => liveAge(c.hist, k);
  const temp = (k: string) => (v[k] == null ? '' : Math.round(fmt.temp(v[k], u)).toString());
  const tabs: { key: Tab; label: string }[] = [{ key: 'drive', label: 'DRIVE' }, { key: 'shifts', label: 'SHIFTS' }, { key: 'thermals', label: 'THERMALS' }];
  const hasMap = !!smp && !isPhone() && v.map != null;
  const rows = (() => {
    if (tab === 'drive') return [
      <Row key="b" label="BOOST" value={hasMap ? fmt.boost(smp!.boost, u).toFixed(1) : ''} unit={fmt.boostUnit(u)} state={hasMap ? st8(true, age('map')) : 'unavailable'} bar={hasMap ? Math.max(0, smp!.boost) / 140 : null} accent={SEM.boost} />,
      <Row key="p" label="PEDAL" value={smp && !isPhone() ? Math.round(smp.throttle).toString() : ''} unit="%" state={smp && !isPhone() ? st8(true, age('pedal')) : 'unavailable'} bar={smp && !isPhone() ? smp.throttle / 100 : null} accent={accent} />,
      <Row key="lg" label="LONG G" value={smp ? (smp.gLon >= 0 ? '+' : '−') + Math.abs(smp.gLon).toFixed(2) : ''} unit="g" state={smp ? 'measured' : 'unavailable'} bar={smp ? Math.abs(smp.gLon) / 1.2 : null} accent={K.text} />,
      <Row key="la" label="LAT G" value={smp ? Math.abs(smp.gLat).toFixed(2) : ''} unit="g" state={smp ? 'measured' : 'unavailable'} bar={smp ? Math.abs(smp.gLat) / 1.2 : null} accent={K.text} />,
    ];
    if (tab === 'shifts') return [
      <Row key="cue" label="SHIFT CUE" value={c.stage === 'off' ? 'OFF' : c.stage.toUpperCase()} tag={`target ${(c.target ?? set.dashShiftRpm).toLocaleString()} rpm`} state={smp ? 'measured' : 'unavailable'} detail />,
      <Row key="last" label="LAST SHIFT" value={c.last ? `${c.last.from}→${c.last.to}` : ''} tag={c.last ? `${c.last.cueToLockMs != null ? `cue→lock ${c.last.cueToLockMs} ms · ` : ''}${c.last.quality}` : 'none yet'} state={c.last ? 'derived' : 'unavailable'} detail />,
      <Row key="rm" label={c.rev ? `REV-MATCH → ${c.rev.gear}` : 'REV-MATCH'} value={c.rev ? Math.round(c.rev.rpm).toLocaleString() : ''} unit="rpm" tag={c.rev ? (c.rev.inWindow ? 'in the window' : `blip to ${Math.round(c.rev.lo).toLocaleString()}–${Math.round(c.rev.hi).toLocaleString()}`) : 'shown while braking for a downshift'} state={c.rev ? 'derived' : 'unavailable'} detail />,
      <Row key="peak" label="PEAK RPM" value={c.last ? c.last.peakRpm.toLocaleString() : ''} tag="before last shift" state={c.last ? 'measured' : 'unavailable'} detail />,
    ];
    if (tab === 'thermals') return [
      <Row key="o" label="OIL" value={temp('oil')} unit={fmt.tempUnit(u)} state={st8(v.oil != null, age('oil'))} />,
      <Row key="c" label="COOLANT" value={temp('coolant')} unit={fmt.tempUnit(u)} state={st8(v.coolant != null, age('coolant'))} />,
      <Row key="i" label="INTAKE AIR" value={temp('iat')} unit={fmt.tempUnit(u)} state={st8(v.iat != null, age('iat'))} />,
      <Row key="t" label="TURBO SPEED" value={v.turboRpm != null ? `${Math.round(v.turboRpm / 1000)}k` : ''} unit="rpm" state={st8(v.turboRpm != null, age('turboRpm'))} />,
      <Row key="cat" label="CAT B1" value={temp('catTemp1')} unit={fmt.tempUnit(u)} state={st8(v.catTemp1 != null, age('catTemp1'))} />,
    ];
    // "⋯" details: raw OBD and provenance, car view, highlights, accent
    return [
      <Pressable key="mi" onPress={() => { engine.markIssue('cockpit', Date.now()); setFlash({ k: 'm', t: Date.now() }); }} style={[s.mark, hit('m') && { borderColor: SEM.crit }]} accessibilityLabel="Mark issue">
        <Text style={[s.bbT, { color: hit('m') ? SEM.crit : K.text }]}>{hit('m') ? 'ISSUE LOGGED' : 'MARK ISSUE'}</Text>
        <Text style={[P.note, { marginTop: 0 }]}>adds this moment to the drive report</Text>
      </Pressable>,
      <Row key="src" label="OBD RESPONSES" value={c.hz > 0 ? c.hz.toFixed(1) : ''} unit="Hz" tag={c.adapter || 'no adapter'} state={c.hz > 0 ? 'measured' : 'unavailable'} detail />,
      <Row key="pid" label="PIDS ANSWERED" value={c.supported ? String(c.supported) : ''} tag={`${c.drops} reconnect${c.drops === 1 ? '' : 's'} this session`} state={c.supported ? 'measured' : 'unavailable'} detail />,
      <Row key="dtc" label="STORED DTCS" value={c.dtcs == null ? '' : String(c.dtcs)} tag="Mode 03" state={c.dtcs == null ? 'unavailable' : 'measured'} detail />,
      <Row key="pb" label="BOOST SOURCE" value="" tag="MAP 0B − baro 33 (gauge)" state="measured" detail />,
      <Row key="pp" label="PEDAL SOURCE" value="" tag={v.pedal != null ? 'PID 49, rescaled for the RZ34' : 'throttle plate PID 11'} state="measured" detail />,
      <Row key="pg" label="G SOURCE" value="" tag={c.imu > 0 ? 'phone IMU, calibrated to the car' : 'phone IMU, still learning mount'} state="measured" detail />,
      <Row key="pt" label="TEMP SOURCES" value="" tag={`oil 5C · coolant 05 · intake ${v.iatSensor != null ? '0168 S1' : '0F'}`} state="measured" detail />,
      <Row key="i2" label="INTAKE SENSOR 2" value={temp('iatSensor2')} unit={fmt.tempUnit(u)} tag="0168 S2 · identity unverified" tagColor={SEM.warn} state={st8(v.iatSensor2 != null, age('iatSensor2'))} />,
      <Row key="k" label="KNOCK RETARD" value={c.knock.estimated ? '' : c.knock.retard.toFixed(1)} unit="°" tag={c.knock.estimated ? 'not measured on this car' : 'measured'} state={c.knock.estimated ? 'unavailable' : 'measured'} />,
      <Pressable key="sm" onPress={cycleSmodeOverride}><Row label="SYNCHROREV (PARKED)" value={set.smodeOverride.toUpperCase()} tag="tap to change" state="measured" detail /></Pressable>,
      ...(c.lastTrip ? [<Row key="lt" label="LAST TRIP PUSH" value={String(c.lastTrip.pushScore)} tag={c.lastTrip.best ? `${c.lastTrip.best.kind} ${c.lastTrip.best.seconds.toFixed(2)} s` : 'push score'} state="derived" />] : []),
      <View key="view" style={s.setRow}><Text style={P.lab}>CAR VIEW</Text><Seg value={set.stageView} options={[{ key: 'shaded', label: 'SHADED' }, { key: 'wireframe', label: 'WIREFRAME' }]} onChange={(k) => setSettings({ stageView: k })} accent={accent} size="s" /></View>,
      <View key="hl" style={s.setRow}><Text style={P.lab}>HIGHLIGHTS</Text><Seg value={set.cockpitStage} options={[{ key: 'wireframe', label: 'ON' }, { key: 'static', label: 'OFF' }]} onChange={(k) => setSettings({ cockpitStage: k })} accent={accent} size="s" /></View>,
      <View key="ac" style={[s.setRow, { zIndex: 5 }]}><Text style={P.lab}>ACCENT</Text><AccentPicker accent={accent} up={false} /></View>,
    ];
  })();
  return (
    <View style={{ flex: 1, gap: 6 }}>
      {tab === 'more'
        ? <Pressable onPress={() => setTab('drive')} style={s.back} accessibilityLabel="Back"><Text style={[P.segT, { color: K.text }]}>‹  DETAILS</Text></Pressable>
        : <Seg value={tab} options={tabs} onChange={setTab} accent={accent} size="s" />}
      {tab === 'more' ? <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 8 }}>{rows}</ScrollView> : <View style={{ flex: 1, overflow: 'hidden' }}>{rows}</View>}
      {tab !== 'more' && (
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Pressable onPress={() => { engine.bookmark(Date.now()); setFlash({ k: 'b', t: Date.now() }); }} disabled={!c.recording} style={[s.bb, c.recording ? { backgroundColor: hit('b') ? 'transparent' : accent, borderColor: accent } : { opacity: 0.45 }]} accessibilityLabel={c.recording ? 'Bookmark this moment' : 'Bookmark (start recording first)'}>
            <Text style={[s.bbT, { color: !c.recording ? K.sub : hit('b') ? accent : K.ink, fontSize: 11 }]}>{hit('b') ? 'BOOKMARKED' : c.recording ? '◆  BOOKMARK' : 'BOOKMARK · NOT RECORDING'}</Text>
          </Pressable>
          <Pressable onPress={() => setTab('more')} style={s.more} accessibilityLabel="More: mark issue, OBD data, car view, accent"><Text style={{ color: K.sub, fontFamily: F.head, fontSize: 16, marginTop: -5 }}>⋯</Text></Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: K.bg },
  rail: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderBottomColor: K.line },
  word: { color: K.text, fontFamily: F.head, fontSize: 16, letterSpacing: 2.5 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4, maxWidth: 260 },
  statusT: { fontFamily: F.label, fontSize: 10, letterSpacing: 1.1 },
  railChip: { height: 28, paddingHorizontal: 11, borderRadius: 6, borderWidth: 1, borderColor: K.line2, alignItems: 'center', justifyContent: 'center' },
  railChipT: { fontFamily: F.head, fontSize: 10.5, letterSpacing: 1.1 },
  exit: { width: 36, height: 32, alignItems: 'center', justifyContent: 'center' },
  adv: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  cue: { position: 'absolute', top: 14, alignSelf: 'center', borderWidth: 2, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 3, backgroundColor: 'rgba(255,77,79,0.25)' },
  bb: { flex: 1, minHeight: 40, borderWidth: 1, borderColor: K.line2, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  bbT: { fontFamily: F.head, fontSize: 9.5, letterSpacing: 0.6 },
  more: { width: 40, minHeight: 40, borderRadius: 8, borderWidth: 1, borderColor: K.line2, alignItems: 'center', justifyContent: 'center' },
  back: { height: 34, justifyContent: 'center', paddingHorizontal: 4 },
  setRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.04)' },
  mark: { borderWidth: 1, borderColor: K.line2, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 6, minHeight: 44, justifyContent: 'center' },
  off: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: K.panel, borderWidth: 1, borderColor: K.line, borderRadius: 12, paddingHorizontal: 14, marginTop: 8 },
  offT: { color: K.text, fontFamily: F.label, fontSize: 14 },
  offS: { color: K.sub, fontFamily: F.label, fontSize: 10.5, marginTop: 1, lineHeight: 13 },
  offBtn: { minHeight: 46, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  offBtnT: { color: K.ink, fontFamily: F.head, fontSize: 13, letterSpacing: 1.1 },
  offBtn2: { minHeight: 46, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: K.line2, alignItems: 'center', justifyContent: 'center' },
  offBtn2T: { color: K.text, fontFamily: F.label, fontSize: 13 },
});
