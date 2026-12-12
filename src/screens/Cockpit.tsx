/**
 * Landscape ZLink Cockpit: the in-car view (instead of Android Auto projection, which stays a separate experiment).
 * Built around the 2025 Z's factory gauges: the center triple pods already show boost, turbo speed and voltage,
 * so this screen gives its space to what the car doesn't show well:
 *   - top: shift-light strip (telemetry-core ShiftLight, the same state machine as the watch ring):
 *     green fill → amber "300 RPM TO SHIFT" (+ seconds, only when the climb is steady and the rpm fresh)
 *     → red/white flash "↑ 4TH" → clears the moment the new gear locks (shift quality logged to the trip)
 *   - Oil temp, Coolant temp, Verified Charge-Air temp, ONE alert banner, a connection/rate pill (adapter + measured Hz)
 *   - Bookmark as the big touch target, drive-mode chips
 *   - parked only: Rev-match coaching override, last trip's Push Score, best drag result and AI debrief
 *   - turbo cool-down as an advisory after qualifying boost drives
 */
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { C, F, pushColor, pushLabel } from '../ui/theme';
import { fmt, useUnits } from '../ui/units';
import { connectionPill, engine } from '../telemetry/engine';
import { useEngine } from './useEngine';
import { DriveMode, setSettings, useSettings } from '../telemetry/settings';
import { isHeatSoak, KIND_LABEL, liveAlerts } from '../telemetry/alerts';
import { litSegments, SHIFT_LIGHT, shiftPrompt } from '../../packages/telemetry-core/src/shiftLight';
import { cycleSmodeOverride } from './LiveWidgets';

const MODES: { key: DriveMode; label: string }[] = [
  { key: 'daily', label: 'DAILY' }, { key: 'backroad', label: 'BACKROAD' }, { key: 'circuit', label: 'CIRCUIT' }, { key: 'drag', label: 'DRAG' },
];
const QUALITY: Record<string, { label: string; color: string }> = {
  good: { label: 'ON THE LIGHT', color: '#2DD4BF' }, ok: { label: 'A LITTLE LATE', color: '#F5B800' }, late: { label: 'LATE SHIFT', color: '#FF6A3D' }, early: { label: 'SHORT SHIFT', color: '#22D3EE' },
};

/** Lock to landscape while mounted (the rest of ZLink stays portrait). */
function useLandscape() {
  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => undefined);
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined); };
  }, []);
}

/** 90 ms flash clock for the shift / over-rev states (only ticks while one is showing). */
function useFlash(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => { if (!on) return; const t = setInterval(() => tick((x) => x + 1), 90); return () => clearInterval(t); }, [on]);
  return on && Math.floor(Date.now() / 90) % 2 === 0;
}

export function ShiftStrip({ height = 54 }: { height?: number }) {
  const st = useEngine();
  const sl = st.shiftLight;
  const u = useUnits();
  const lit = sl.stage === 'approach' ? litSegments(sl.fill, SHIFT_LIGHT.segmentsPhone) : sl.stage === 'off' || sl.stage === 'post' ? 0 : SHIFT_LIGHT.segmentsPhone;
  const hot = sl.stage === 'shift' || sl.stage === 'overRev';
  const flash = useFlash(hot);
  const col = sl.stage === 'approach' ? C.good : sl.stage === 'ready' ? '#F5B800' : sl.stage === 'shift' ? (flash ? '#FFFFFF' : C.hot) : sl.stage === 'overRev' ? (flash ? C.hot : '#5A0A12') : 'transparent';
  let label = '';
  if (sl.stage === 'ready') label = `${(sl.rpmToShift ?? 0).toLocaleString()} RPM TO SHIFT${sl.secToShift != null ? ` · ${sl.secToShift.toFixed(1)} s` : ''}`;
  else if (sl.stage === 'shift') label = shiftPrompt(sl.nextGear) || 'SHIFT';
  else if (sl.stage === 'overRev') label = `OVER-REV ${shiftPrompt(sl.nextGear)}`;
  else if (sl.stage === 'approach' && sl.target) label = `SHIFT AT ${sl.target.toLocaleString()}`;
  void u;
  return (
    <View style={{ height, flexDirection: 'row', gap: 5, alignSelf: 'stretch' }}>
      {Array.from({ length: SHIFT_LIGHT.segmentsPhone }, (_, i) => {
        // fill from both ends toward the middle, like a race shift light
        const k = Math.min(i, SHIFT_LIGHT.segmentsPhone - 1 - i) * 2;
        const on = k < lit;
        return <View key={i} style={{ flex: 1, borderRadius: 6, backgroundColor: on ? col : 'rgba(255,255,255,0.06)', shadowColor: col, shadowOpacity: on ? 0.9 : 0, shadowRadius: 10, elevation: on ? 6 : 0 }} />;
      })}
      {!!label && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Text style={{ fontFamily: F.head, fontSize: hot ? height * 0.72 : height * 0.36, letterSpacing: 2, color: hot ? (flash && sl.stage === 'shift' ? C.hot : '#FFFFFF') : sl.stage === 'ready' ? '#000' : C.text, textShadowColor: '#000', textShadowRadius: hot ? 0 : 6 }}>{label}</Text>
        </View>
      )}
    </View>
  );
}

function Vital({ label, value, unit, color, sub, width }: { label: string; value: string; unit: string; color: string; sub?: string; width: number }) {
  return (
    <View style={[s.vital, { width }]}>
      <Text style={s.vLabel}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
        <Text style={[s.vValue, { color }]}>{value}</Text>
        <Text style={s.vUnit}>{unit}</Text>
      </View>
      {!!sub && <Text style={[s.vSub, { color: sub.startsWith('UNVERIFIED') ? C.faint : C.dim }]}>{sub}</Text>}
    </View>
  );
}

export function Cockpit({ exit }: { exit: () => void }) {
  useLandscape();
  const st = useEngine();
  const set = useSettings();
  const u = useUnits();
  const { width } = useWindowDimensions();
  const [flashBm, setFlashBm] = useState(0);
  const [flashMark, setFlashMark] = useState(0);
  const smp = st.sample;
  const v = smp?.v ?? {};
  const parked = !smp || smp.speed < 1;
  const pill = connectionPill(st, engine.connectKind);
  const pillColor = pill.tone === 'good' ? C.good : pill.tone === 'warn' ? C.accent : C.faint;

  const temp = (c: number | undefined) => (c == null ? '--' : Math.round(fmt.temp(c, u)).toString());
  const oilColor = v.oil == null ? C.dim : v.oil < set.oilWarmC ? C.cold : v.oil > set.oilHotC ? C.hot : C.text;
  const coolColor = v.coolant == null ? C.dim : v.coolant > set.coolantHotC ? C.hot : C.text;
  const catKey = v.cact != null ? 'cact' : 'iat';
  const cat = v.cact ?? v.iat;
  const catVerified = set.verifiedSensors.includes(catKey) || engine.connectKind === 'sim';
  const catColor = cat == null ? C.dim : isHeatSoak(v, set) ? C.hot : C.text;

  const alerts = liveAlerts({ v, rpm: smp?.rpm ?? null, speed: smp?.speed ?? null, warmupSec: st.warmupSec, cooldownSec: st.cooldownSec, knockRetard: st.knock.retard, soak: st.soak, opc: st.opc, reconnecting: st.reconnecting, now: Date.now(), mil: st.mil, dtcCount: st.dtcs?.length ?? 0, verified: engine.connectKind === 'sim' ? undefined : set.verifiedSensors }, set, u);
  const top = alerts[0];
  const LEVEL = { crit: C.hot, knock: C.violet, warn: C.accent, info: C.accent2 } as const;
  const q = st.lastShiftLight && Date.now() - st.lastShiftLight.t < 2500 ? QUALITY[st.lastShiftLight.quality] : null;

  const bookmark = () => { engine.bookmark(Date.now()); setFlashBm(Date.now()); };
  const markIssue = () => { engine.markIssue('cockpit', Date.now()); setFlashMark(Date.now()); };
  const tileW = Math.max(150, (width - 48 - 230) / 3);
  const lt = st.lastTrip;

  return (
    <View style={s.root}>
      <StatusBar hidden />
      <ShiftStrip />
      <View style={s.row}>
        {/* gear + speed (the Z shows these too; kept small) */}
        <View style={s.gearBox}>
          <Text style={s.gear}>{engine.connectKind === 'phone' ? '--' : smp?.gear ?? 'N'}</Text>
          <Text style={s.small}>{Math.round(smp?.rpm ?? 0).toLocaleString()} RPM · {Math.round(fmt.speed(smp?.speed ?? 0, u))} {fmt.speedUnit(u).toUpperCase()}</Text>
          {q && <Text style={[s.quality, { color: q.color }]}>{q.label}</Text>}
        </View>
        <Vital width={tileW} label="OIL TEMP" value={temp(v.oil)} unit={fmt.tempUnit(u)} color={oilColor} sub={v.oil != null && v.oil < set.oilWarmC ? 'WARMING UP' : undefined} />
        <Vital width={tileW} label="COOLANT" value={temp(v.coolant)} unit={fmt.tempUnit(u)} color={coolColor} />
        <Vital width={tileW} label="CHARGE AIR" value={temp(cat)} unit={fmt.tempUnit(u)} color={catColor} sub={cat == null ? undefined : catVerified ? 'VERIFIED' : 'UNVERIFIED · Data → Verify Sensors'} />
      </View>

      <View style={[s.row, { alignItems: 'stretch' }]}>
        <View style={{ flex: 1, gap: 8 }}>
          {top ? (
            <View style={[s.alert, { borderColor: LEVEL[top.level], backgroundColor: LEVEL[top.level] + '1F' }]}>
              <Text style={[s.kind, { color: LEVEL[top.level] }]}>{KIND_LABEL[top.kind]}{alerts.length > 1 ? `  +${alerts.length - 1}` : ''}</Text>
              <Text style={{ color: LEVEL[top.level], fontFamily: F.label, fontSize: 16 }} numberOfLines={2}>{top.text}</Text>
            </View>
          ) : st.cooldownSec > 0 ? (
            <View style={[s.alert, { borderColor: C.accent2, backgroundColor: C.accent2 + '1F' }]}>
              <Text style={[s.kind, { color: C.accent2 }]}>ZLINK ADVISORY</Text>
              <Text style={{ color: C.accent2, fontFamily: F.label, fontSize: 16 }}>Turbo cool-down: idle about {st.cooldownSec} s before switching off</Text>
            </View>
          ) : (
            <View style={[s.alert, { borderColor: C.line }]}><Text style={{ color: C.faint, fontFamily: F.label, fontSize: 14 }}>No alerts</Text></View>
          )}
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {MODES.map((m) => {
              const on = set.driveMode === m.key;
              return (
                <Pressable key={m.key} onPress={() => { setSettings({ driveMode: m.key }); engine.setSimDrag(m.key === 'drag'); }} style={[s.chip, on && { backgroundColor: C.accent, borderColor: C.accent }]}>
                  <Text style={{ color: on ? '#000' : C.dim, fontFamily: F.head, letterSpacing: 1, fontSize: 14 }}>{m.label}</Text>
                </Pressable>
              );
            })}
            <View style={[s.pill, { borderColor: pillColor }]}>
              <View style={[s.dot, { backgroundColor: pillColor }]} />
              <Text style={{ color: pillColor, fontFamily: F.mono, fontSize: 12 }} numberOfLines={1}>{pill.label}</Text>
            </View>
          </View>
        </View>
        <View style={{ width: 230, gap: 8 }}>
          {/* drive black box: one big, eyes-free target; rpm / gear / boost + the raw adapter log are kept with it */}
          <Pressable onPress={markIssue} accessibilityLabel="Mark issue" style={({ pressed }) => [s.mark, (pressed || Date.now() - flashMark < 800) && { backgroundColor: '#FF2A3C' }]}>
            <Text style={[s.markText, Date.now() - flashMark < 800 && { color: '#000' }]}>MARK ISSUE</Text>
            <Text style={[s.small, Date.now() - flashMark < 800 && { color: '#000' }]}>{Date.now() - flashMark < 800 ? 'logged' : 'something felt off'}</Text>
          </Pressable>
          <Pressable onPress={bookmark} style={({ pressed }) => [s.bookmark, (pressed || Date.now() - flashBm < 600) && { backgroundColor: C.accent }]}>
            <Text style={[s.bmText, Date.now() - flashBm < 600 && { color: '#000' }]}>BOOKMARK</Text>
            <Text style={[s.small, Date.now() - flashBm < 600 && { color: '#000' }]}>{st.recording ? 'mark this moment' : 'not recording'}</Text>
          </Pressable>
        </View>
      </View>

      {parked && (
        <View style={[s.row, { alignItems: 'stretch' }]}>
          <Pressable onPress={cycleSmodeOverride} style={s.parkCard}>
            <Text style={s.kind}>REV-MATCH COACHING (PARKED)</Text>
            <Text style={{ color: C.text, fontFamily: F.label, fontSize: 14 }}>SynchroRev: {set.smodeOverride === 'auto' ? 'from the car (auto)' : set.smodeOverride === 'on' ? 'ON (hide blip cues)' : 'OFF (show blip cues)'}</Text>
            <Text style={s.small}>Tap to change. Only while parked.</Text>
          </Pressable>
          {lt && (
            <View style={[s.parkCard, { flex: 2 }]}>
              <Text style={s.kind}>LAST TRIP</Text>
              <View style={{ flexDirection: 'row', gap: 16, alignItems: 'baseline' }}>
                <Text style={{ fontFamily: F.mono, fontSize: 26, color: pushColor(lt.pushScore) }}>{lt.pushScore}</Text>
                <Text style={[s.small, { color: pushColor(lt.pushScore) }]}>PUSH · {pushLabel(lt.pushScore)}</Text>
                {lt.best && <Text style={{ fontFamily: F.mono, fontSize: 16, color: C.text }}>{lt.best.kind} {lt.best.seconds.toFixed(2)} s</Text>}
              </View>
              <Text style={{ color: C.dim, fontSize: 12 }} numberOfLines={3}>{lt.debrief ? lt.debrief : 'Race engineer debrief is being written…'}</Text>
            </View>
          )}
        </View>
      )}
      <Pressable onPress={exit} hitSlop={12} style={s.exit}><Text style={{ color: C.dim, fontFamily: F.head, fontSize: 12, letterSpacing: 1 }}>✕ EXIT COCKPIT</Text></Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#07090C', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 10 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  gearBox: { width: 210, alignItems: 'flex-start' },
  gear: { color: C.text, fontFamily: F.mono, fontSize: 64, lineHeight: 70 },
  small: { color: C.dim, fontFamily: F.monoMed, fontSize: 11 },
  quality: { fontFamily: F.head, fontSize: 13, letterSpacing: 1, marginTop: 2 },
  vital: { backgroundColor: 'rgba(17,22,30,0.85)', borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', paddingHorizontal: 14, paddingVertical: 10 },
  vLabel: { color: 'rgba(255,255,255,0.55)', fontFamily: F.label, fontSize: 12, letterSpacing: 1.5 },
  vValue: { fontFamily: F.mono, fontSize: 44, lineHeight: 50 },
  vUnit: { color: 'rgba(255,255,255,0.55)', fontFamily: F.monoMed, fontSize: 14, marginBottom: 8 },
  vSub: { fontFamily: F.label, fontSize: 10, letterSpacing: 1 },
  alert: { borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8, minHeight: 58, justifyContent: 'center' },
  kind: { color: 'rgba(255,255,255,0.55)', fontFamily: F.label, fontSize: 10, letterSpacing: 1.5 },
  chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', backgroundColor: 'rgba(255,255,255,0.06)' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, marginLeft: 'auto' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bookmark: { width: 230, borderRadius: 18, borderWidth: 2, borderColor: '#F5B800', alignItems: 'center', justifyContent: 'center', paddingVertical: 8 },
  bmText: { color: '#F5B800', fontFamily: F.head, fontSize: 20, letterSpacing: 2 },
  mark: { width: 230, flex: 1, minHeight: 64, borderRadius: 18, borderWidth: 2, borderColor: '#FF2A3C', alignItems: 'center', justifyContent: 'center', paddingVertical: 10 },
  markText: { color: '#FF2A3C', fontFamily: F.head, fontSize: 26, letterSpacing: 2 },
  parkCard: { flex: 1, backgroundColor: 'rgba(17,22,30,0.85)', borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', padding: 10, gap: 3 },
  exit: { position: 'absolute', right: 16, bottom: 6 },
});
