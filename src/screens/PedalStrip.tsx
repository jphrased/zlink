/**
 * PEDAL TELEMETRY strip: CLUTCH pill + shift timer (and BRAKE pill, once that switch is saved) on the left, GAS bar on
 * the right. The same PedalBar is used live in Coach (fed by the engine) and in Trip Replay (fed by the shared replay cursor); the rules, colours and ghost targets
 * all come from one place, packages/telemetry-core/src/pedals.ts. Each host subscribes on its own, so a new reading
 * re-renders this strip and nothing around it.
 *
 *   ice blue = normal · slate = ghost target · amber = nudge · green = clean shift · coral = over-rev / hard clash
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { buildPedalTrack, clutchReadout, PedalFrame, PedalTone } from '../../packages/telemetry-core/src/pedals';
import { customChannels } from '../telemetry/custom';
import { engine } from '../telemetry/engine';
import type { Sample } from '../telemetry/types';
import type { TripSummary } from '../db/trips';
import type { ReplayCursor } from '../replay/playback';
import { useEngineSel } from './useEngine';
import { useCursor } from './ReplayViews';
import { F } from '../ui/theme';

export const PEDAL_TONE: Record<PedalTone, string> = { base: '#7DD3FC', warn: '#F5A524', clean: '#34D399', clash: '#FB6F5F' };
const GHOST = 'rgba(203,213,225,0.24)', SUB = 'rgba(226,232,240,0.72)', INK = '#F1F5F9';
/** strip height: Coach reserves this much above its bottom controls */
export const PEDAL_H = 58;
/** one-row version for the short landscape replay */
export const PEDAL_COMPACT_H = 34;

export function PedalBar({ frame, unit = 's', still = false, dim = false, onClutch, extraMs = 0, compact = false, hz, clutchShown = frame?.clutch != null, brakeShown = frame?.brake != null }: {
  frame: PedalFrame | null; unit?: 's' | 'ms';
  /** replay: no easing or pulsing, every value is exactly the sample at the cursor */
  still?: boolean; dim?: boolean; onClutch?: () => void; extraMs?: number; compact?: boolean;
  /** live: gas readings a second, shown so the real rate on this adapter is never a guess */
  hz?: number;
  /** a pedal appears once its switch is saved or reports; without a reading (ignition off, not connected) it says N/A */
  clutchShown?: boolean; brakeShown?: boolean;
}) {
  const reduced = useReducedMotion();
  const calm = still || reduced;
  const gas = frame?.gas ?? null, clutch = frame?.clutch ?? null, ring = clutch == null ? 'off' : frame?.ring ?? 'off', ghost = frame?.ghost ?? null;
  const fill = useSharedValue(gas ?? 0);
  useEffect(() => { if (!calm) fill.value = withTiming(gas ?? 0, { duration: 90, easing: Easing.out(Easing.quad) }); }, [gas, calm]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${fill.value}%` }));
  const pulse = useSharedValue(1);
  useEffect(() => { pulse.value = ring === 'open' && !calm ? withRepeat(withTiming(0.35, { duration: 320 }), -1, true) : 1; }, [ring, calm]);
  const ringStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  const gc = PEDAL_TONE[frame?.gasTone ?? 'base'], cc = PEDAL_TONE[frame?.clutchTone ?? 'base'];
  const time = frame ? clutchReadout(frame, unit, extraMs) : '';
  const noteTone = frame?.gasTone !== 'base' ? gc : frame?.clutchTone !== 'base' ? cc : SUB;
  const pill = (
    <View style={s.pillBox}>
      {ring !== 'off' && <Animated.View style={[s.ring, ring === 'open' && s.ringOpen, ringStyle]} />}
      <View style={[s.pill, clutch == null ? s.pillNa : { borderColor: cc }, clutch === true && { backgroundColor: cc }]}>
        <Text style={[s.pillT, { color: clutch == null ? SUB : clutch ? '#07111C' : cc }]}>{clutch == null ? 'N/A' : clutch ? 'IN' : 'OUT'}</Text>
      </View>
    </View>
  );
  const brake = frame?.brake ?? null, bc = PEDAL_TONE.base;
  const brakePill = (
    <View style={s.pillBox}>
      <View style={[s.pill, brake == null ? s.pillNa : { borderColor: bc }, brake === true && { backgroundColor: bc }]}>
        <Text style={[s.pillT, { color: brake == null ? SUB : brake ? '#07111C' : bc }]}>{brake == null ? 'N/A' : brake ? 'ON' : 'OFF'}</Text>
      </View>
    </View>
  );
  // three pedals don't fit next to their names on a phone: the names move up into the title row
  const named = brakeShown && !compact;
  const label = `Pedal telemetry.${clutchShown ? ` Clutch ${clutch == null ? 'not reported' : clutch ? 'in' : 'out'}${time ? ` ${time}` : ''}.` : ''}${brakeShown ? ` Brake ${brake == null ? 'not reported' : brake ? 'on' : 'off'}.` : ''} Gas ${gas == null ? 'not recorded' : `${Math.round(gas)} percent`}.${frame?.note ? ` ${frame.note.toLowerCase()}` : ''}`;
  return (
    <View style={[s.box, compact && s.compact, dim && { opacity: 0.45 }]} accessible={!onClutch} accessibilityLabel={label}>
      {!compact && (
        <View style={s.head}>
          {named ? <>
            {clutchShown && <Text style={[s.title, s.colClutch]}>CLUTCH</Text>}
            <Text style={[s.title, s.colBrake]}>BRAKE</Text>
            <Text style={[s.title, { flex: 1 }]} numberOfLines={1}>GAS{hz ? ` · ${Math.round(hz)} HZ` : ''}</Text>
          </> : <Text style={s.title}>PEDAL TELEMETRY{hz ? ` · ${Math.round(hz)} HZ` : ''}</Text>}
          <Text style={[s.note, { color: noteTone }]} numberOfLines={1}>{frame?.note ?? ''}</Text>
        </View>
      )}
      <View style={s.row}>
        {clutchShown && <><View style={named ? [s.left, s.colClutch] : s.left}>
          {!named && <Text style={s.lab}>CLUTCH</Text>}
          {onClutch ? <Pressable onPress={onClutch} hitSlop={12} accessibilityLabel="Simulated clutch pedal, tap to press or release">{pill}</Pressable> : pill}
          <Text style={[s.time, { color: clutch ? INK : SUB }]} numberOfLines={1}>{time}</Text>
        </View>
        {!named && <View style={s.sep} />}</>}
        {brakeShown && <View style={[s.left, named ? s.colBrake : { width: 106 }]}>{!named && <Text style={s.lab}>BRAKE</Text>}{brakePill}</View>}
        <View style={s.right}>
          {!named && <Text style={s.lab}>GAS</Text>}
          <View style={s.track}>
            {ghost && <View style={[s.ghost, { left: `${ghost.lo}%`, width: `${Math.max(3, ghost.hi - ghost.lo)}%` }]} />}
            {gas != null && (calm ? <View style={[s.fill, { backgroundColor: gc, width: `${gas}%` }]} /> : <Animated.View style={[s.fill, { backgroundColor: gc }, fillStyle]} />)}
            {gas != null && frame?.peak != null && frame.peak > 2 && <View style={[s.peak, { left: `${Math.min(99, frame.peak)}%` }]} />}
          </View>
          <Text style={[s.pct, gas == null && { color: SUB }]}>{gas == null ? 'N/A' : `${Math.round(gas)}%`}</Text>
          {compact && <Text style={[s.note, { width: 78, textAlign: 'right', color: noteTone }]} numberOfLines={1}>{frame?.note ?? ''}</Text>}
        </View>
      </View>
    </View>
  );
}

/** Coach: follows the engine directly. In Demo Drive the CLUTCH pill can be tapped to press the simulated pedal. */
export function LivePedalStrip() {
  const [frame, setFrame] = useState<PedalFrame | null>(() => engine.getSnapshot().pedals);
  useEffect(() => { const off = engine.subscribe(() => setFrame(engine.getSnapshot().pedals)); return () => { off(); }; }, []);
  // the shift timer keeps counting between readings (slower adapters: ~5 a second)
  const [now, setNow] = useState(0);
  const hz = useEngineSel((e) => e.hz, 1000);
  const pressed = frame?.inAt != null;
  useEffect(() => {
    if (!pressed) return;
    const id = setInterval(() => setNow(Date.now()), 60);
    return () => clearInterval(id);
  }, [pressed]);
  const extra = pressed && frame ? Math.max(0, Math.min(400, now - frame.t)) : 0;
  // a saved switch keeps its place, connected or not: hiding it until the first reading looked like it was deleted (Dec 29)
  const saved = (key: string) => customChannels().some((c) => c.key === key);
  return <PedalBar clutchShown={saved('clutchSw') || frame?.clutch != null} brakeShown={saved('brakeSw') || frame?.brake != null} frame={frame} hz={hz} extraMs={extra} onClutch={engine.connectKind === 'sim' ? () => engine.toggleSimClutch() : undefined} />;
}

export const usePedalTrack = (samples: Sample[] | null, trip: TripSummary, tireCircM: number) =>
  useMemo(() => (samples?.length ? buildPedalTrack(samples, trip.shifts, tireCircM) : []), [samples, trip.shifts, tireCircM]);

/** Trip Replay: the frame at the shared cursor, so scrubbing and playback move it with the chart and the map. */
export function ReplayPedalStrip({ cursor, track, compact }: { cursor: ReplayCursor; track: PedalFrame[]; compact?: boolean }) {
  const { idx, inGap } = useCursor(cursor);
  const clutchShown = useMemo(() => track.some((f) => f.clutch != null), [track]);
  const brakeShown = useMemo(() => track.some((f) => f.brake != null), [track]);
  return <PedalBar clutchShown={clutchShown} brakeShown={brakeShown} frame={track[idx] ?? null} unit="ms" still dim={inGap} compact={compact} />;
}

const s = StyleSheet.create({
  box: { height: PEDAL_H, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(148,163,184,0.28)', backgroundColor: 'rgba(5,8,14,0.82)', paddingHorizontal: 12, paddingTop: 6 },
  compact: { height: PEDAL_COMPACT_H, paddingTop: 0, borderRadius: 10 },
  head: { flexDirection: 'row', justifyContent: 'space-between', height: 13 },
  title: { color: SUB, fontFamily: F.label, fontSize: 9, letterSpacing: 1.8, lineHeight: 12 },
  note: { fontFamily: F.label, fontSize: 10, letterSpacing: 1.2, lineHeight: 12 },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  left: { width: 154, flexDirection: 'row', alignItems: 'center', gap: 6 },
  colClutch: { width: 104 }, colBrake: { width: 58 },
  right: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  sep: { width: 1, height: 20, backgroundColor: 'rgba(148,163,184,0.25)', marginRight: 9 },
  lab: { color: SUB, fontFamily: F.label, fontSize: 10, letterSpacing: 1 },
  pillBox: { padding: 4 },
  ring: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: 14, borderWidth: 1.5, borderColor: 'rgba(203,213,225,0.28)' },
  ringOpen: { borderColor: 'rgba(226,232,240,0.7)' },
  pill: { width: 42, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  pillNa: { borderColor: 'rgba(148,163,184,0.45)', borderStyle: 'dashed' },
  pillT: { fontFamily: F.head, fontSize: 11, letterSpacing: 0.5, lineHeight: 14, includeFontPadding: false },
  time: { flex: 1, fontFamily: F.mono, fontSize: 12, fontVariant: ['tabular-nums'] },
  track: { flex: 1, height: 12, borderRadius: 6, backgroundColor: 'rgba(148,163,184,0.12)', justifyContent: 'center' },
  ghost: { position: 'absolute', top: -4, bottom: -4, borderRadius: 5, backgroundColor: GHOST },
  fill: { position: 'absolute', left: 0, top: 2, bottom: 2, borderRadius: 4 },
  peak: { position: 'absolute', top: -1, bottom: -1, width: 2, marginLeft: -1, borderRadius: 1, backgroundColor: INK },
  pct: { color: INK, width: 36, textAlign: 'right', fontFamily: F.mono, fontSize: 13, fontVariant: ['tabular-nums'] },
});
