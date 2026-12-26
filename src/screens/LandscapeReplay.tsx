/**
 * Landscape Replay Cockpit (phone, Galaxy S25 landscape). Same instrument hierarchy as the live cockpit:
 * speed, gear and RPM on the left, the RZ34 wireframe and/or route map in the centre over a synchronised
 * chart, shift analysis in an inspector on the right, and an anchored playback bar.
 *
 * One cursor (src/replay/playback.ts ReplayCursor) drives everything: gear tile, RPM strip, readouts,
 * chart cursor, map marker and wireframe. Gear text comes from gearView() so the tile, the chart's gear
 * lane and the shift card never disagree. Recording gaps stay gaps; unknown values show "—".
 */
import { roadSpeed } from '../telemetry/types';
import React, { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import Svg, { Defs, G, Line, Path, Pattern, Rect } from 'react-native-svg';
import { ReplayCursor, RATES } from '../replay/playback';
import { listTrips, TripSummary } from '../db/trips';
import { Sample } from '../telemetry/types';
import { replayShiftRpm } from '../../packages/telemetry-core/src/cockpit/replayModel';
import { setSettings, useSettings } from '../telemetry/settings';
import { fmt, useUnits } from '../ui/units';
import { F } from '../ui/theme';
import { K, SEM, useAccent } from '../cockpit/accent';
import {
  activeShift, boostRecovery, BoostRecovery, canShowBoth, focusRange, gearView, idxAtTime, recordingGaps, replayTileState, revMatch, RevMatch, shiftScore, shiftWindows, ShiftWindow,
} from '../cockpit/replayModel';
import { AccentPicker, Chip, RpmStrip, Seg, SpeedGear, Tile, x as P } from './cockpit/parts';
import { RZ34Stage } from './cockpit/RZ34Stage';
import { replayPacket, TwinView, twinAvailable, useViewerControl } from './DigitalTwin';
import { Showroom, stageModeFor } from '../ui/Showroom';
import { PEDAL_COMPACT_H, ReplayPedalStrip } from './PedalStrip';
import type { PedalFrame } from '../../packages/telemetry-core/src/pedals';
import { ReplayMap } from './ReplayMap';

type Range = [number, number]; // ms epoch
const RAIL_H = 34, BAR_H = 54;

const fmtClock = (ms: number) => { const sec = Math.max(0, ms / 1000); return `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`; };

/** the shift point Coach showed at that moment, else the locked one for the trip's mode and gear */
const shiftAt = (s: Sample, mode: string) => replayShiftRpm(s, mode);

function useSnap(c: ReplayCursor) { return useSyncExternalStore(c.subscribe, c.get); }

/**
 * Landscape lock for the replay. Held by the App shell (not by this screen) so switching trips from the
 * Trips picker, which remounts the trip screen, never rotates the phone back to portrait in between.
 */
export function useLandscapeLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => undefined);
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined); };
  }, [on]);
}

/** Full-screen landscape replay. `samples` null = still loading; fewer than 2 = nothing to replay (in-modal notice). */
export function LandscapeReplay({ trip, samples, cursor, failed, onRetry, onClose, onPickTrip, pedals }: { pedals: PedalFrame[]; trip: TripSummary; samples: Sample[] | null; cursor: ReplayCursor | null; failed?: string | null; onRetry?: () => void; onClose: () => void; onPickTrip?: (t: TripSummary) => void }) {
  const accent = useAccent();
  return (
    <Modal visible animationType="none" supportedOrientations={['landscape', 'landscape-left', 'landscape-right']} onRequestClose={onClose} statusBarTranslucent>
      <StatusBar hidden />
      {cursor && samples && samples.length > 1 ? (
        <ReplayBody pedals={pedals} trip={trip} samples={samples} cursor={cursor} onClose={onClose} onPickTrip={onPickTrip} />
      ) : (
        <View style={[s.root, { alignItems: 'center', justifyContent: 'center', gap: 10 }]}>
          <Text style={[P.lab, { color: K.text, fontSize: 11 }]}>{failed ? 'TRIP READ FAILED' : samples ? 'THIS TRIP HAS NO SAMPLES TO REPLAY' : 'LOADING TRIP…'}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {failed && onRetry && <Pressable onPress={onRetry} style={s.railBtn}><Text style={s.railBtnT}>RETRY</Text></Pressable>}
            {samples && onPickTrip && <TripsPicker trip={trip} accent={accent} onPick={onPickTrip} />}
            <Pressable onPress={onClose} style={s.railBtn} accessibilityLabel="Close landscape replay"><Text style={s.railBtnT}>CLOSE</Text></Pressable>
          </View>
        </View>
      )}
    </Modal>
  );
}

function ReplayBody({ trip, samples, cursor, onClose, onPickTrip, pedals }: { pedals: PedalFrame[]; trip: TripSummary; samples: Sample[]; cursor: ReplayCursor; onClose: () => void; onPickTrip?: (t: TripSummary) => void }) {
  // The portrait TripDetail owns the same cursor and app-state lifecycle.
  const set = useSettings();
  useEffect(() => { cursor.setLoop(set.replayLoop); }, [cursor, set.replayLoop]);
  const accent = useAccent();
  const { width, height } = useWindowDimensions();
  const t0 = samples[0].t, t1 = samples[samples.length - 1].t;
  const windows = useMemo(() => shiftWindows(samples, trip.shifts), [samples, trip.shifts]);
  const gaps = useMemo(() => recordingGaps(samples), [samples]);
  const gearKnown = trip.source !== 'phone' && trip.source !== 'watch';
  const [range, setRange] = useState<Range | null>(null);
  const [pinned, setPinned] = useState<number | null>(null); // shift k
  const docked = width >= 900;
  const [inspector, setInspector] = useState(docked);
  const leftW = Math.round(width * 0.26);
  const rightW = Math.max(200, Math.round(width * 0.25));
  const centerW = width - leftW - (docked && inspector ? rightW : 0);
  const bodyH = height - RAIL_H - BAR_H;
  // the pedal strip takes its row from the stage; the chart keeps its height
  const stageH = Math.round((bodyH - PEDAL_COMPACT_H - 6) * 0.4);
  const both = canShowBoth(centerW - 16, stageH);
  const stage = set.replayStage === 'both' && !both ? 'wireframe' : set.replayStage;
  const hasGps = useMemo(() => samples.some((s) => s.lat != null && s.lon != null), [samples]);
  const view: Range = range ?? [t0, t1];

  const focus = (w: ShiftWindow) => { cursor.pause(); setRange(focusRange(samples, w)); setPinned(w.k); setInspector(true); cursor.seekMs(Math.max(0, w.tStart - 300 - t0)); };
  const seekT = (t: number) => cursor.seekMs(Math.max(0, t - t0));
  const pinnedW = pinned != null ? windows.find((w) => w.k === pinned) ?? null : null;

  const stageOpts = [{ key: 'wireframe' as const, label: twinAvailable ? '3D TWIN' : 'WIREFRAME' }, { key: 'map' as const, label: 'ROUTE MAP' }, ...(both ? [{ key: 'both' as const, label: 'BOTH' }] : [])];
  return (
      <View style={s.root}>
        <View style={s.rail}>
          <Text style={s.word}><Text style={{ color: accent }}>Z</Text>LINK</Text>
          <TripsPicker trip={trip} accent={accent} onPick={onPickTrip} />
          <Chip text={sourceLabel(trip, samples)} accent={accent} color={trip.source === 'sim' ? SEM.warn : K.sub} />
          <View style={{ flex: 1 }} />
          <Seg value={stage} options={stageOpts} onChange={(v) => setSettings({ replayStage: v })} accent={accent} size="s" />
          {!docked && <Pressable onPress={() => setInspector(!inspector)} style={[s.railBtn, inspector && { borderColor: accent }]} accessibilityLabel="Shift inspector"><Text style={[s.railBtnT, inspector && { color: accent }]}>INSPECT</Text></Pressable>}
          <Pressable onPress={onClose} hitSlop={8} style={s.railBtn} accessibilityLabel="Close landscape replay"><Text style={s.railBtnT}>✕</Text></Pressable>
        </View>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={[s.left, { width: leftW }]}><Readouts mode={trip.mode} cursor={cursor} samples={samples} windows={windows} gearKnown={gearKnown} accent={accent} demo={trip.source === 'sim'} /></View>
          <View style={{ width: centerW, padding: 6, gap: 6 }}>
            <View style={{ height: stageH, flexDirection: 'row', gap: 6 }}>
              {(stage === 'wireframe' || stage === 'both') && (
                <View style={s.pane}>
                  <WireStage cursor={cursor} samples={samples} windows={windows} accent={accent} w={stage === 'both' ? (centerW - 18) / 2 : centerW - 12} h={stageH} />
                </View>
              )}
              {(stage === 'map' || stage === 'both') && (
                <View style={s.pane}>
                  {hasGps ? (
                    <>
                      <ReplayMap samples={samples} cursor={cursor} heatMode="aggression" pins={[]} corners={[]} onPin={(i) => cursor.seekIdx(i)} bare boxStyle={{ flex: 1, height: undefined, marginTop: 0, marginHorizontal: 0, borderWidth: 0 }} />
                      <View style={{ position: 'absolute', top: 6, right: 6, flexDirection: 'row', gap: 4 }}>
                        <MapToggle on={set.replayView === 'follow'} label="FOLLOW CAR" accent={accent} onPress={() => setSettings({ replayView: set.replayView === 'follow' ? 'overview' : 'follow' })} />
                        <MapToggle on={set.replayBasemap === 'satellite'} label="SATELLITE" accent={accent} onPress={() => setSettings({ replayBasemap: set.replayBasemap === 'satellite' ? 'street' : 'satellite' })} />
                      </View>
                    </>
                  ) : (
                    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 10 }}>
                      <Text style={[P.lab, { color: K.text }]}>NO USABLE GPS ON THIS TRIP</Text>
                      <Text style={[P.note, { marginTop: 4, textAlign: 'center' }]}>Wireframe, chart and readouts still replay.</Text>
                    </View>
                  )}
                </View>
              )}
            </View>
            <ReplayPedalStrip cursor={cursor} track={pedals} compact />
            <View style={[s.pane, { flex: 1 }]}>
              <ReplayChartLanes mode={trip.mode} cursor={cursor} samples={samples} windows={windows} gaps={gaps} range={view} accent={accent} width={centerW - 14} height={bodyH - stageH - PEDAL_COMPACT_H - 26}
                gearKnown={gearKnown} pinned={pinnedW} onShift={focus} onSeek={seekT} />
            </View>
          </View>
          {inspector && (
            <View style={[s.right, { width: rightW }, !docked && s.drawer]}>
              <Inspector trip={trip} samples={samples} windows={windows} pinned={pinnedW} accent={accent} onShift={focus} onSeekT={(t) => { cursor.pause(); seekT(t); }} tireCircM={set.tireCircM} />
            </View>
          )}
        </View>
        <PlaybackBar cursor={cursor} samples={samples} windows={windows} gaps={gaps} range={range} accent={accent} loop={set.replayLoop}
          onLoop={() => setSettings({ replayLoop: !set.replayLoop })} onFit={() => setRange(null)} onShift={(w) => { setPinned(w.k); setInspector(true); cursor.pause(); seekT(w.tStart - 300); }} />
      </View>
  );
}

const tripMin = (t: TripSummary) => Math.max(1, Math.round(((t.endedAt ?? t.startedAt) - t.startedAt) / 60000));

function sourceLabel(trip: TripSummary, samples: Sample[]) {
  const sec = (samples[samples.length - 1].t - samples[0].t) / 1000;
  const hz = sec > 0 ? samples.length / sec : 0;
  const src = trip.source === 'sim' ? 'DEMO · SIMULATED' : trip.source === 'phone' ? 'PHONE SENSORS' : trip.source === 'watch' ? 'WATCH' : 'RECORDED OBD';
  return `${src} · ${hz.toFixed(1)} Hz avg`;
}

function MapToggle({ on, label, accent, onPress }: { on: boolean; label: string; accent: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={4} style={[s.mapBtn, { borderColor: on ? accent : K.line2 }]} accessibilityRole="switch" accessibilityState={{ checked: on }}>
      <Text style={[P.chipT, { color: on ? accent : K.sub, fontFamily: F.head }]}>{label}</Text>
    </Pressable>
  );
}

/** The one trip picker: current trip, plus recent trips to switch to. */
function TripsPicker({ trip, accent, onPick }: { trip: TripSummary; accent: string; onPick?: (t: TripSummary) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<TripSummary[]>([]);
  useEffect(() => { if (open) listTrips(false).then((l) => setList(l.slice(0, 8))).catch(() => undefined); }, [open]);
  const d = new Date(trip.startedAt);
  const label = (t: TripSummary) => { const x = new Date(t.startedAt); return `${x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${x.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · ${(t.mode ?? 'daily').toUpperCase()}`; };
  return (
    <View>
      <Pressable onPress={() => onPick && setOpen(!open)} style={[s.railBtn, { flexDirection: 'row', gap: 6 }]} accessibilityLabel="Trips">
        <Text style={[s.railBtnT, { color: K.text }]}>TRIPS ▾</Text>
        <Text style={[P.note, { color: K.sub }]} numberOfLines={1}>{label(trip)} · {tripMin(trip)} min</Text>
      </Pressable>
      {open && (
        <View style={s.tripPop}>
          {list.map((t) => (
            <Pressable key={t.id} onPress={() => { setOpen(false); if (t.id !== trip.id) onPick?.(t); }} style={[s.tripRow, t.id === trip.id && { borderLeftColor: accent, backgroundColor: K.panel2 }]}>
              <Text style={{ color: K.text, fontFamily: F.label, fontSize: 12 }} numberOfLines={1}>{label(t)}</Text>
              <Text style={[P.note]}>{tripMin(t)} min{t.source === 'sim' ? ' · DEMO' : ''}</Text>
            </Pressable>
          ))}
          {!list.length && <Text style={[P.note, { padding: 8 }]}>Loading trips…</Text>}
        </View>
      )}
    </View>
  );
}

function Readouts({ cursor, samples, windows, gearKnown, accent, demo, mode }: { mode: string; cursor: ReplayCursor; samples: Sample[]; windows: ShiftWindow[]; gearKnown: boolean; accent: string; demo: boolean }) {
  const snap = useSnap(cursor);
  const u = useUnits();
  const set = useSettings();
  const t = samples[0].t + snap.ms;
  const smp = samples[snap.idx];
  const g = gearView(t, smp, windows, gearKnown);
  const age = Math.max(0, t - smp.t);
  const stale = snap.inGap || age > 1500;
  const v = smp.v, intake = v.iat == null && v.iatSensor != null ? 'iatSensor' : 'iat';
  // every tile carries its own GAP label inside a recording gap (held values are never shown as live)
  const st = (k: string, derived = false) => replayTileState(samples, snap.idx, k, { t, inGap: snap.inGap, derived, demo });
  const temp = (k: string) => (v[k] == null ? '' : Math.round(fmt.temp(v[k], u)).toString());
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={P.lab}>AT CURSOR</Text>
        <Text style={[P.num, { fontSize: 12 }]}>{fmtClock(snap.ms)}</Text>
      </View>
      <Text style={[P.note, { color: stale ? SEM.warn : K.faint, marginTop: -4 }]}>{snap.inGap ? 'RECORDING GAP · values held, not invented' : `Sample ${Math.round(age)} ms old`}</Text>
      <SpeedGear speed={String(Math.round(fmt.speed(roadSpeed(smp), u)))} unit={fmt.speedUnit(u)} source={gearKnown ? 'OBD 0D' : 'GPS'} gear={g.text} gearSub={g.sub} gearSmall={g.kind === 'shifting'} accent={accent} scale={0.82} dim={stale} />
      <View>
        <RpmStrip rpm={smp.rpm} target={shiftAt(smp, mode)} accent={accent} n={32} height={10} dim={stale} />
        <Text style={[P.num, { fontSize: 15, marginTop: 2 }]}>{Math.round(smp.rpm).toLocaleString()} <Text style={P.lab}>RPM · │ {shiftAt(smp, mode).toLocaleString()}</Text></Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        <Tile label="BOOST" value={fmt.boost(smp.boost, u).toFixed(1)} unit={fmt.boostUnit(u)} state={st('boost', true)} note="MAP − baro" />
        <Tile label="PEDAL" value={Math.round(smp.throttle).toString()} unit="%" state={st('pedal', true)} note="PID 49 scaled" />
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        <Tile label="OIL" value={temp('oil')} unit={fmt.tempUnit(u)} state={st('oil')} note={v.oil == null ? undefined : 'OBD 5C'} />
        <Tile label="COOLANT" value={temp('coolant')} unit={fmt.tempUnit(u)} state={st('coolant')} note={v.coolant == null ? undefined : 'OBD 05'} />
        <Tile label="INTAKE" value={temp(intake)} unit={fmt.tempUnit(u)} state={st(intake)} note={v[intake] == null ? undefined : intake === 'iat' ? 'OBD 0F' : '0168 S1'} />
      </View>
    </View>
  );
}

function WireStage({ cursor, samples, windows, accent, w, h }: { cursor: ReplayCursor; samples: Sample[]; windows: ShiftWindow[]; accent: string; w: number; h: number }) {
  const snap = useSnap(cursor), metric = useUnits() !== 'imperial';
  const t = samples[0].t + snap.ms;
  const smp = samples[snap.idx];
  const sh = activeShift(t, windows);
  const stale = snap.inGap;
  const fx = { drive: !!sh && !stale, intake: !stale && smp.boost > 5 ? smp.boost / 110 : 0, wheels: !stale && smp.speed > 3, engine: false };
  const { control, state: vs } = useViewerControl('wrap');
  // X-Ray puts the viewer's system picker along the bottom
  const labelAt = twinAvailable && vs.xray ? { top: 78 } : { bottom: 6 };
  return (
    <View style={{ flex: 1 }}>
      {/* the offline 3D twin plays the sample at the cursor, in the same studio as the live cockpit */}
      {twinAvailable ? (
        <Showroom width={w} height={h} mode={stageModeFor(vs, true)} radius={14} viewer={<TwinView packet={replayPacket(smp, stale, metric)} control={control} />} />
      ) : <RZ34Stage width={w} height={h} accent={accent} fx={fx} dim={stale} />}
      {sh && <Text pointerEvents="none" style={[P.lab, { position: 'absolute', left: 8, ...labelAt, color: accent, fontFamily: F.head }]}>DRIVETRAIN · {sh.from} → {sh.to}</Text>}
      {stale && <Text pointerEvents="none" style={[P.lab, { position: 'absolute', right: 8, ...labelAt, color: SEM.warn }]}>RECORDING GAP · NO DATA</Text>}
    </View>
  );
}

type Lane = { y: number; h: number };
/** Synchronised chart: RPM (+ target, rev-match markers), gear (+ transitions), boost (+ recovery window), callout lane, pedal. */
const ReplayChartLanes = memo(function ReplayChartLanes({ cursor, samples, windows, gaps, range, accent, width, height, gearKnown, pinned, onShift, onSeek, mode }: {
  mode: string;
  cursor: ReplayCursor; samples: Sample[]; windows: ShiftWindow[]; gaps: [number, number][]; range: Range; accent: string; width: number; height: number; gearKnown: boolean;
  pinned: ShiftWindow | null; onShift: (w: ShiftWindow) => void; onSeek: (t: number) => void;
}) {
  const set = useSettings();
  const u = useUnits();
  const GUT = 40, PW = Math.max(60, width - GUT - 4);
  const H = Math.max(110, height);
  const L = useMemo(() => {
    const a = H - 14; // axis row at the bottom
    const rpm: Lane = { y: 4, h: a * 0.38 }, gear: Lane = { y: rpm.y + rpm.h + 3, h: a * 0.13 }, boost: Lane = { y: 0, h: a * 0.22 }, call: Lane = { y: 0, h: 14 }, ped: Lane = { y: 0, h: 0 };
    boost.y = gear.y + gear.h + 3; call.y = boost.y + boost.h + 1; ped.y = call.y + call.h + 1; ped.h = a - ped.y;
    return { rpm, gear, boost, call, ped, axis: a };
  }, [H]);
  const [r0, r1] = range;
  const X = (t: number) => GUT + ((t - r0) / Math.max(1, r1 - r0)) * PW;
  const geo = useMemo(() => {
    const i0 = Math.max(0, idxAtTime(samples, r0) - 1), i1 = Math.min(samples.length - 1, idxAtTime(samples, r1) + 1);
    const step = Math.max(1, Math.floor((i1 - i0) / (PW * 1.5)));
    const Y = (v: number, lo: number, hi: number, l: Lane) => l.y + l.h - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * l.h;
    const line = (get: (s: Sample) => number, lo: number, hi: number, l: Lane) => {
      let d = '', prev: Sample | null = null;
      for (let i = i0; i <= i1; i += step) {
        const s = samples[i];
        const brk = !prev || s.t - prev.t > 2000 * step;
        d += `${brk ? 'M' : 'L'}${X(s.t).toFixed(1)} ${Y(get(s), lo, hi, l).toFixed(1)}`;
        prev = s;
      }
      return d;
    };
    const bLo = -12, bHi = 18; // psi-equivalent span, converted from kPa
    const kpa = (s: Sample) => s.boost * 0.145038;
    // gear lane: steps where the gear is known; dashed bridges across shift windows; nothing when unknown
    let gd = '', gt = '';
    if (gearKnown) {
      let prev: Sample | null = null;
      for (let i = i0; i <= i1; i += step) {
        const s = samples[i];
        if (s.gear == null || windows.some((w) => s.t >= w.tStart && s.t < w.tLock)) { prev = null; continue; }
        const y = Y(s.gear, 0.5, 6.5, L.gear);
        gd += `${prev && s.t - prev.t < 2000 * step ? 'L' : 'M'}${X(s.t).toFixed(1)} ${y.toFixed(1)}`;
        prev = s;
      }
      windows.forEach((w) => { if (w.tLock < r0 || w.tStart > r1) return; gt += `M${X(w.tStart).toFixed(1)} ${Y(w.from, 0.5, 6.5, L.gear).toFixed(1)}L${X(w.tLock).toFixed(1)} ${Y(w.to, 0.5, 6.5, L.gear).toFixed(1)}`; });
    }
    let grid = '';
    [L.rpm, L.gear, L.boost, L.ped].forEach((l) => { grid += `M${GUT} ${(l.y + l.h).toFixed(1)}H${GUT + PW}`; });
    const span = r1 - r0, tick = span > 600000 ? 120000 : span > 120000 ? 30000 : span > 30000 ? 5000 : 1000;
    const ticks: { x: number; t: string }[] = [];
    for (let t = Math.ceil((r0 - samples[0].t) / tick) * tick + samples[0].t; t <= r1; t += tick) { grid += `M${X(t).toFixed(1)} 4V${L.axis}`; ticks.push({ x: X(t), t: fmtClock(t - samples[0].t).replace(/\.\d$/, '') }); }
    return {
      rpm: line((s) => s.rpm, 0, 7000, L.rpm), boost: line(kpa, bLo, bHi, L.boost), ped: line((s) => s.throttle, 0, 100, L.ped),
      zero: `M${GUT} ${Y(0, bLo, bHi, L.boost).toFixed(1)}H${GUT + PW}`, target: line((s) => shiftAt(s, mode), 0, 7000, L.rpm),
      gear: gd, gearT: gt, grid, ticks, Y, bLo, bHi,
    };
  }, [samples, r0, r1, PW, L, windows, gearKnown, mode]);

  // shift event markers, gap hatching
  const marks = windows.filter((w) => w.tLock >= r0 && w.tStart <= r1);
  const gapRects = gaps.filter(([a, b]) => b >= r0 && a <= r1);
  // pinned shift: rev-match markers, boost recovery window, callouts (dedicated lane)
  const rm: RevMatch = pinned ? revMatch(samples, pinned, set.tireCircM) : null;
  const br: BoostRecovery | null = pinned ? boostRecovery(samples, pinned) : null;
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => onSeek(r0 + ((e.nativeEvent.locationX - GUT) / PW) * (r1 - r0)),
    onPanResponderMove: (e) => onSeek(r0 + ((e.nativeEvent.locationX - GUT) / PW) * (r1 - r0)),
  }), [r0, r1, PW]);
  const call: { x: number; t: string; c: string }[] = [];
  if (pinned && rm) call.push({ x: X(pinned.tLock) + 4, t: `◇ TARGET ${rm.target.toLocaleString()} · ● ACTUAL ${rm.actual.toLocaleString()}`, c: K.text });
  if (pinned && br) call.push({ x: X(pinned.tLock) + 4, t: br.state === 'ok' ? `BOOST RECOVERY ${(br.ms / 1000).toFixed(1)} s` : br.state === 'notReached' ? 'BOOST: TARGET NOT REACHED' : br.state === 'gap' ? 'BOOST: RECORDING GAP' : 'NO BOOST BEFORE SHIFT', c: br.state === 'ok' ? SEM.boost : SEM.warn });
  gapRects.forEach(([a, b]) => call.push({ x: X(a), t: `NO SAMPLES ${((b - a) / 1000).toFixed(1)} s`, c: SEM.gap }));
  // stack callouts left to right without overlap
  let edge = -1;
  const placed = call.sort((p, q) => p.x - q.x).map((c) => { const w = c.t.length * 5.2 + 14; const xx = Math.max(GUT, Math.min(GUT + PW - w, Math.max(c.x, edge + 4))); edge = xx + w; return { ...c, x: xx, w }; });
  return (
    <View style={{ width, height: H }} {...pan.panHandlers}>
      <Svg width={width} height={H}>
        <Defs>
          <Pattern id="hatch" width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><Line x1={0} y1={0} x2={0} y2={6} stroke={SEM.gap} strokeOpacity={0.35} strokeWidth={2} /></Pattern>
        </Defs>
        <Path d={geo.grid} stroke="#1C1E22" fill="none" />
        {gapRects.map(([a, b], i) => <Rect key={i} x={X(a)} y={4} width={Math.max(2, X(b) - X(a))} height={L.axis - 4} fill="url(#hatch)" />)}
        {marks.map((w) => <Path key={w.k} d={`M${X(w.tLock).toFixed(1)} 4V${L.axis}`} stroke={pinned?.k === w.k ? accent : '#64748B'} strokeDasharray="3 3" />)}
        {pinned && br?.state === 'ok' && <Rect x={X(pinned.tLock)} y={L.boost.y} width={Math.max(1, X(br.tEnd) - X(pinned.tLock))} height={L.boost.h} fill={SEM.boost} fillOpacity={0.12} />}
        {pinned && <Rect x={X(pinned.tStart)} y={L.rpm.y} width={Math.max(1, X(pinned.tLock) - X(pinned.tStart))} height={L.gear.y + L.gear.h - L.rpm.y} fill={accent} fillOpacity={0.1} />}
        <Path d={geo.target} stroke={SEM.crit} strokeOpacity={0.7} strokeDasharray="6 4" fill="none" />
        <Path d={geo.rpm} stroke={K.text} strokeWidth={1.4} fill="none" />
        <Path d={geo.gear} stroke={accent} strokeWidth={1.5} fill="none" />
        <Path d={geo.gearT} stroke={K.faint} strokeWidth={1.5} strokeDasharray="2 3" fill="none" />
        <Path d={geo.zero} stroke="#2A2C30" fill="none" />
        <Path d={geo.boost} stroke={SEM.boost} strokeWidth={1.3} fill="none" />
        <Path d={geo.ped} stroke={SEM.pedal} strokeWidth={1.2} fill="none" />
        {pinned && rm && (
          <G>
            <Path d={`M${X(pinned.tLock) - 5} ${geo.Y(rm.target, 0, 7000, L.rpm)}l5 -5l5 5l-5 5z`} stroke={accent} strokeWidth={1.5} fill={K.bg} />
            <Path d={`M${X(pinned.tLock) - 3.5} ${geo.Y(rm.actual, 0, 7000, L.rpm)}a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0`} fill={accent} />
          </G>
        )}
        <CursorLine cursor={cursor} t0={samples[0].t} X={X} y1={2} y2={L.axis} color={accent} />
      </Svg>
      {/* lane labels */}
      {[['RPM', 'OBD 0C', L.rpm], [gearKnown ? 'GEAR' : 'GEAR —', '≈ ratio', L.gear], ['BOOST', '≈ −12…18 psi', L.boost], ['PEDAL', '≈ %', L.ped]].map(([a, b, l]: any) => (
        <View key={a} style={{ position: 'absolute', left: 2, top: l.y }} pointerEvents="none"><Text style={[P.lab, { fontSize: 7.5 }]}>{a}</Text><Text style={[P.note, { fontSize: 7 }]}>{b}</Text></View>
      ))}
      {/* callout lane: pills never sit on a trace */}
      {placed.map((c, i) => (
        <View key={i} pointerEvents="none" style={[s.pill, { left: c.x, top: L.call.y, borderColor: c.c + '88' }]}><Text style={[P.chipT, { color: c.c, fontSize: 7.5 }]} numberOfLines={1}>{c.t}</Text></View>
      ))}
      {/* tap targets for shift markers */}
      {marks.map((w) => (
        <Pressable key={`p${w.k}`} onPress={() => onShift(w)} hitSlop={6} accessibilityLabel={`Shift ${w.from} to ${w.to}, focus`}
          style={{ position: 'absolute', left: X(w.tLock) - 11, top: L.gear.y - 2, width: 22, height: L.gear.h + 4, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 9, height: 9, transform: [{ rotate: '45deg' }], borderWidth: 1.5, borderColor: pinned?.k === w.k ? accent : K.sub, backgroundColor: K.bg }} />
        </Pressable>
      ))}
      {geo.ticks.map((k, i) => <Text key={i} style={[P.note, { position: 'absolute', left: k.x - 12, top: L.axis + 2 }]}>{k.t}</Text>)}
    </View>
  );
});

function CursorLine({ cursor, t0, X, y1, y2, color }: { cursor: ReplayCursor; t0: number; X: (t: number) => number; y1: number; y2: number; color: string }) {
  const snap = useSnap(cursor);
  const x = X(t0 + snap.ms);
  return <Line x1={x} y1={y1} x2={x} y2={y2} stroke={color} strokeWidth={1.5} />;
}

function Inspector({ trip, samples, windows, pinned, accent, onShift, onSeekT, tireCircM }: {
  trip: TripSummary; samples: Sample[]; windows: ShiftWindow[]; pinned: ShiftWindow | null; accent: string; onShift: (w: ShiftWindow) => void; onSeekT: (t: number) => void; tireCircM: number;
}) {
  const u = useUnits();
  const t0 = samples[0].t;
  const w = pinned;
  const rm = w ? revMatch(samples, w, tireCircM) : null;
  const br = w ? boostRecovery(samples, w) : null;
  const report = (trip.moments ?? []).slice(0, 8);
  return (
    <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
      {w ? (
        <View style={[s.card, { borderColor: accent }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View>
              <Text style={P.lab}>SHIFT EVENT · {fmtClock(w.tLock - t0)}</Text>
              <Text style={[P.num, { fontSize: 24 }]}>{w.from} → {w.to}</Text>
              <Text style={P.note}>{w.to < w.from ? 'Downshift' : 'Upshift'}{w.quality ? ` · ${w.quality}` : ''}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={P.lab}>EVENT SCORE</Text>
              <Text style={[P.num, { fontSize: 28, color: accent }]}>{shiftScore(w)}</Text>
              <Text style={P.note}>≈ derived</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 }}>
            <Fact l="REV-MATCH TARGET" v={rm ? rm.target.toLocaleString() : '—'} s="rpm, new gear at road speed" />
            <Fact l="ACTUAL AT LOCK" v={rm ? rm.actual.toLocaleString() : '—'} s={rm ? `${rm.diff >= 0 ? '+' : ''}${rm.diff} rpm (${rm.pct}%)` : 'no speed'} />
            <Fact l="SHIFT DURATION" v={w.ms != null ? `${(w.ms / 1000).toFixed(2)} s` : '—'} s="clutch-in to gear lock" />
            <Fact l="BOOST RECOVERY" v={br?.state === 'ok' ? `${(br.ms / 1000).toFixed(1)} s` : br?.state === 'notReached' ? 'Target not reached' : br?.state === 'gap' ? 'Gap' : '—'} s={br?.state === 'ok' || br?.state === 'notReached' ? `to ${fmt.boost(br.threshold, u).toFixed(1)} ${fmt.boostUnit(u)} (90 %)` : br?.state === 'noBoost' ? 'not in boost before' : 'recording gap'} />
            <Fact l="SPEED" v={`${Math.round(fmt.speed(roadSpeed(samples[w.idx]), u))} ${fmt.speedUnit(u)}`} s="OBD 0D at lock" />
            {w.slip && <Fact l="CLUTCH SLIP" v="Flagged" s="derived from rpm vs speed" />}
          </View>
          <Text style={P.note}>Pinned at {fmtClock(w.tLock - t0)}. Live readouts follow the cursor.</Text>
        </View>
      ) : (
        <View style={s.card}><Text style={[P.note, { fontSize: 10 }]}>Tap a shift marker on the chart or timeline to pin it here and focus the timeline on it.</Text></View>
      )}
      <Text style={P.lab}>SHIFTS · {windows.length}</Text>
      {windows.slice(0, 40).map((x) => (
        <Pressable key={x.k} onPress={() => onShift(x)} style={[s.shiftRow, pinned?.k === x.k && { backgroundColor: K.panel2 }]} accessibilityLabel={`Focus shift ${x.from} to ${x.to}`}>
          <Text style={[P.num, { fontSize: 11, color: K.sub, width: 42 }]}>{fmtClock(x.tLock - t0).replace(/\.\d$/, '')}</Text>
          <Text style={[P.num, { fontSize: 13, width: 40 }]}>{x.from}→{x.to}</Text>
          <Text style={[P.note, { flex: 1 }]}>{x.to < x.from ? 'Down' : 'Up'}</Text>
          <Text style={[P.num, { fontSize: 13, color: pinned?.k === x.k ? accent : K.text }]}>{shiftScore(x)}</Text>
        </Pressable>
      ))}
      {!windows.length && <Text style={P.note}>No shifts detected on this trip.</Text>}
      {report.length > 0 && <Text style={[P.lab, { marginTop: 4 }]}>ENGINEER REPORT · tap a time to seek</Text>}
      {report.map((m) => (
        <View key={m.id} style={{ flexDirection: 'row', gap: 6 }}>
          <Pressable onPress={() => onSeekT(m.startTimeMs)} hitSlop={6}><Text style={[P.num, { fontSize: 11, color: accent, textDecorationLine: 'underline' }]}>{fmtClock(m.startTimeMs - t0).replace(/\.\d$/, '')}</Text></Pressable>
          <Text style={{ color: K.sub, fontSize: 11, flex: 1 }}>{m.label}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

function Fact({ l, v, s: sub }: { l: string; v: string; s: string }) {
  return (
    <View style={{ width: '50%', paddingRight: 4 }}>
      <Text style={[P.lab, { fontSize: 7.5 }]}>{l}</Text>
      <Text style={[P.num, { fontSize: 14 }]} numberOfLines={1} adjustsFontSizeToFit>{v}</Text>
      <Text style={[P.note, { fontSize: 7.5 }]} numberOfLines={2}>{sub}</Text>
    </View>
  );
}

function PlaybackBar({ cursor, samples, windows, gaps, range, accent, loop, onLoop, onFit, onShift }: {
  cursor: ReplayCursor; samples: Sample[]; windows: ShiftWindow[]; gaps: [number, number][]; range: Range | null; accent: string; loop: boolean;
  onLoop: () => void; onFit: () => void; onShift: (w: ShiftWindow) => void;
}) {
  const snap = useSnap(cursor);
  const [trackW, setTrackW] = useState(1);
  const t0 = samples[0].t, dur = cursor.clock.duration || 1;
  const [r0, r1] = range ?? [t0, t0 + dur];
  const toX = (t: number) => ((t - r0) / Math.max(1, r1 - r0)) * trackW;
  const seekX = (px: number) => cursor.seekMs(Math.max(0, Math.min(dur, r0 - t0 + (px / trackW) * (r1 - r0))));
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => seekX(e.nativeEvent.locationX), onPanResponderMove: (e) => seekX(e.nativeEvent.locationX),
  }), [trackW, r0, r1, dur]);
  const pct = Math.max(0, Math.min(1, toX(t0 + snap.ms) / trackW));
  const jump = (dir: 1 | -1) => {
    const t = t0 + snap.ms;
    const list = windows.map((w) => w.tStart - 300);
    const next = dir > 0 ? list.find((x) => x > t + 200) : [...list].reverse().find((x) => x < t - 800);
    if (next != null) cursor.seekMs(next - t0);
  };
  return (
    <View style={s.bar}>
      <Pressable onPress={() => jump(-1)} style={s.ctl} accessibilityLabel="Previous shift"><Text style={s.ctlT}>⏮</Text></Pressable>
      <Pressable onPress={() => cursor.toggle()} style={[s.play, { backgroundColor: accent }]} accessibilityLabel={snap.playing ? 'Pause' : 'Play'}>
        <Text style={{ color: K.ink, fontSize: 18, fontFamily: F.head }}>{snap.playing ? '❚❚' : snap.ended ? '↺' : '▶'}</Text>
      </Pressable>
      <Pressable onPress={() => jump(1)} style={s.ctl} accessibilityLabel="Next shift"><Text style={s.ctlT}>⏭</Text></Pressable>
      <Text style={[P.num, { fontSize: 13, width: 92 }]}>{fmtClock(snap.ms).replace(/\.\d$/, '')} / {fmtClock(dur).replace(/\.\d$/, '')}</Text>
      <View style={{ flex: 1, height: 44, justifyContent: 'center' }} onLayout={(e) => setTrackW(Math.max(1, e.nativeEvent.layout.width))} {...pan.panHandlers}>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(148,163,184,0.18)' }} />
        <View style={{ position: 'absolute', left: 0, height: 4, borderRadius: 2, width: pct * trackW, backgroundColor: accent }} />
        {gaps.filter(([a, b]) => b >= r0 && a <= r1).map(([a, b], i) => <View key={i} style={{ position: 'absolute', left: Math.max(0, toX(a)), width: Math.max(3, toX(b) - toX(a)), height: 10, backgroundColor: SEM.gap, opacity: 0.45 }} />)}
        {windows.filter((w) => w.tLock >= r0 && w.tLock <= r1).map((w) => (
          <Pressable key={w.k} onPress={() => onShift(w)} hitSlop={8} style={{ position: 'absolute', left: toX(w.tLock) - 8, width: 16, height: 28, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={`Shift ${w.from} to ${w.to}`}>
            <View style={{ width: 8, height: 8, transform: [{ rotate: '45deg' }], borderWidth: 1.5, borderColor: accent, backgroundColor: K.rail }} />
          </Pressable>
        ))}
        <View pointerEvents="none" style={{ position: 'absolute', left: pct * trackW - 9, width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff', borderWidth: 3, borderColor: accent }} />
      </View>
      {RATES.map((r) => (
        <Pressable key={r} onPress={() => cursor.setRate(r)} style={[s.rate, snap.rate === r && { borderColor: accent }]} accessibilityLabel={`${r} times speed`}>
          <Text style={[s.rateT, snap.rate === r && { color: accent }]}>{r}×</Text>
        </Pressable>
      ))}
      <Pressable onPress={onLoop} style={[s.rate, loop && { borderColor: accent }]} accessibilityRole="switch" accessibilityState={{ checked: loop }}>
        <Text style={[s.rateT, loop && { color: accent }]}>LOOP</Text>
      </Pressable>
      {range && (
        <Pressable onPress={onFit} style={[s.rate, { borderColor: accent }]} accessibilityLabel="Fit trip">
          <Text style={[s.rateT, { color: accent }]}>FIT TRIP</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: K.bg },
  rail: { height: RAIL_H, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 40, paddingRight: 14, borderBottomWidth: 1, borderBottomColor: K.line, backgroundColor: K.rail, zIndex: 10 },
  word: { color: K.text, fontFamily: F.head, fontSize: 15, letterSpacing: 2.5 },
  railBtn: { minHeight: 28, paddingHorizontal: 8, borderRadius: 4, borderWidth: 1, borderColor: K.line2, alignItems: 'center', justifyContent: 'center', maxWidth: 300 },
  railBtnT: { color: K.sub, fontFamily: F.head, fontSize: 10, letterSpacing: 1 },
  tripPop: { position: 'absolute', top: 32, left: 0, width: 260, backgroundColor: '#131C2E', borderWidth: 1, borderColor: K.line2, borderRadius: 12, padding: 4, zIndex: 30, elevation: 14 },
  tripRow: { paddingHorizontal: 8, paddingVertical: 7, borderLeftWidth: 2, borderLeftColor: 'transparent', borderRadius: 4 },
  left: { paddingLeft: 34, paddingRight: 8, paddingVertical: 6, borderRightWidth: 1, borderRightColor: K.line },
  right: { paddingHorizontal: 8, paddingVertical: 6, borderLeftWidth: 1, borderLeftColor: K.line, backgroundColor: K.bg },
  drawer: { position: 'absolute', right: 0, top: 0, bottom: 0, paddingRight: 18, elevation: 10, shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 12 },
  pane: { flex: 1, backgroundColor: K.rail, borderWidth: 1, borderColor: K.line, borderRadius: 14, overflow: 'hidden' },
  mapBtn: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 7, minHeight: 26, justifyContent: 'center', backgroundColor: 'rgba(13,14,16,0.9)' },
  pill: { position: 'absolute', height: 14, paddingHorizontal: 6, borderRadius: 7, borderWidth: 1, backgroundColor: K.rail, justifyContent: 'center' },
  card: { backgroundColor: K.panel, borderWidth: 1, borderColor: K.line2, borderRadius: 8, padding: 8, gap: 6 },
  shiftRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 6, borderRadius: 5 },
  bar: { height: BAR_H, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 36, paddingRight: 16, borderTopWidth: 1, borderTopColor: K.line, backgroundColor: K.rail },
  ctl: { width: 40, height: 40, borderRadius: 6, borderWidth: 1, borderColor: K.line2, alignItems: 'center', justifyContent: 'center' },
  ctlT: { color: K.sub, fontSize: 13 },
  play: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  rate: { minWidth: 40, height: 40, paddingHorizontal: 8, borderRadius: 6, borderWidth: 1, borderColor: K.line2, alignItems: 'center', justifyContent: 'center' },
  rateT: { color: K.sub, fontFamily: F.mono, fontSize: 11 },
});
