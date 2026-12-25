/** Portrait Drive only: adapts the existing live engine to the GPU HUD. */
import { roadSpeed } from '../telemetry/types';
import { liveAir } from '../../packages/telemetry-core/src/chargeAir';
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Switch, Text, View } from 'react-native';
import { C, F } from '../ui/theme';
import { useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { markerRpm } from '../../packages/telemetry-core/src/shiftPoints';
import { concreteMode, useSettings } from '../telemetry/settings';
import { gearLabel } from '../telemetry/gearSelect';
import { DriveCluster } from './DriveCluster';
import { ShiftHud } from './LiveWidgets';
import { finiteReading, measuredDriveBoost } from '../ui/driveCluster';
import { useEngineSel } from './useEngine';

// Session preference controls only Portrait Drive effects; exposed in Garage display controls.
let visualEffects = true;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const useDriveEffects = () => useSyncExternalStore(subscribe, () => visualEffects);
export function DriveEffectsToggle({ width = "100%" }: { width?: number | "100%" }) {
  const value = useDriveEffects();
  return <View style={{ width, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
    <Text style={{ flex: 1, color: C.dim, fontFamily: F.label, fontSize: 11 }}>Drive visual effects</Text>
    <Switch accessibilityLabel="Drive visual effects" value={value} onValueChange={next => { visualEffects = next; listeners.forEach(fn => fn()); }} trackColor={{ true: C.accent }}/>
  </View>;
}

/** Live data adapter for the portrait-only cluster. Missing/stale signals remain unavailable. */
export function DriveView({ width, openCoach, onSheet, warning = false }: { width: number; openCoach?: () => void; onSheet: (k: string) => void; warning?: boolean }) {
  const u = useUnits();
  const set = useSettings();
  const effects = useDriveEffects();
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
  const speedKmh = current('speed', s ? roadSpeed(s) : null);
  const rpm = phone ? null : current('rpm', s?.rpm);
  const gear = gearLabel({ gear: s?.gear, known: rpm != null && speedKmh != null });
  const throttle = phone ? null : current('throttle', s?.throttle);
  const boostKpa = live && !phone ? measuredDriveBoost(current('boost', v.map), v.baroRef ?? v.baro, v.baroRef != null ? 0 : engine.channelInfo('baro').ageMs) : null;
  const airNow = liveAir(v, set.verifiedSensors.includes('cact')), airKey = airNow.key;
  const oil = current('oil', v.oil);
  const coolant = current('coolant', v.coolant);
  const air = current(airKey, v[airKey]);
  const cold = oil != null && oil < set.oilWarmC;
  const activeTarget = rpm != null && speedKmh != null ? n.target : null;
  return <DriveCluster width={width} units={u} r={{
    speedKmh, rpm, gear, throttle, boostKpa, throttleLabel: v.pedal != null ? 'PEDAL' : 'THROTTLE',
    gLon: current('gLon', s?.gLon), gLat: current('gLat', s?.gLat), target: markerRpm(concreteMode(set.driveMode), s?.gear), activeTarget,
    stage: activeTarget == null ? 'off' : stage, shiftFill: activeTarget == null ? 0 : n.shiftFill,
    sim, phone, recording: n.recording, neutral: n.neutral && gear === 'N',
    effects, warning: warning || cold || (oil != null && oil > set.oilHotC) || (coolant != null && coolant > set.coolantHotC) || (airNow.limit && air != null && air > set.catHotC),
    thermal: [
      { key: 'oil', label: 'OIL', c: oil, hot: set.oilHotC, cold },
      { key: 'coolant', label: 'COOLANT', c: coolant, hot: set.coolantHotC },
      { key: airKey, label: airKey === 'cact' ? 'CHARGE AIR' : 'INTAKE AIR', c: air, hot: set.catHotC, noLimit: !airNow.limit },
    ],
  }} onSheet={onSheet} onCoach={openCoach}
    onBookmark={() => { engine.bookmark(Date.now()); setFlash('b'); }}
    onMark={() => { engine.markIssue('phone', Date.now()); setFlash('m'); }}
    bookmarked={flash === 'b'} marked={flash === 'm'}
    shiftGuide={live && rpm != null ? <ShiftHud width={width - 22} bare/> : undefined}/>;
}
