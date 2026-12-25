/**
 * Trip Replay pieces that follow the shared playback cursor (src/replay/playback.ts). Each one subscribes
 * on its own, so a playing replay re-renders only these, not the whole trip screen.
 */
import { roadSpeed } from '../telemetry/types';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrubClicks, sound } from '../audio/sounds';
import { ReplayCursor, RATES } from '../replay/playback';
import { Sample } from '../telemetry/types';
import { BarMeter, GCircle, GearBadge, Icon } from '../ui/components';
import { Channel, MultiChart } from '../ui/MultiChart';
import { C, F, heat, RADIUS, themed } from '../ui/theme';
import { REDLINE } from '../telemetry/simModel';
import { fmt, useUnits } from '../ui/units';

// one frozen snapshot: useSyncExternalStore needs get() to return the same object, or it re-renders forever
const IDLE_SNAP = Object.freeze({ ms: 0, idx: 0, playing: false, ended: false, rate: 1, loop: false, inGap: false });
const IDLE = { subscribe: () => () => undefined, get: () => IDLE_SNAP };
export function useCursor(c: ReplayCursor | null) {
  const src = c ?? IDLE;
  return useSyncExternalStore(src.subscribe, src.get);
}
export const fmtT = (ms: number) => { const sec = Math.max(0, (ms || 0) / 1000); return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`; };

/** Leaving the screen or the app going to the background stops the clock (and its frame callback). */
export function useReplayLifecycle(c: ReplayCursor | null, appState: { addEventListener(e: 'change', f: (s: string) => void): { remove(): void } }) {
  useEffect(() => {
    if (!c) return;
    const sub = appState.addEventListener('change', (s) => { if (s !== 'active') c.pause(); });
    return () => { sub.remove(); c.dispose(); };
  }, [c]);
}

export function ReplayClock({ cursor }: { cursor: ReplayCursor }) {
  const s = useCursor(cursor);
  const x = useS();
  return <Text style={x.clock}>{fmtT(s.ms)} / {fmtT(cursor.clock.duration)}{s.inGap ? '  · NO DATA (recording gap)' : ''}</Text>;
}

export function ReplayGauges({ cursor, samples, width, peakG, unknownGear, nearEvent }: {
  cursor: ReplayCursor; samples: Sample[]; width: number; peakG: number; unknownGear: boolean;
  nearEvent: (idx: number) => { color: string; text: string } | null;
}) {
  const { idx, inGap } = useCursor(cursor);
  const u = useUnits();
  const x = useS();
  const cur = samples[idx];
  if (!cur) return null;
  const ev = nearEvent(idx);
  return (
    <>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 12, opacity: inGap ? 0.45 : 1 }}>
        <View style={x.gcard}>
          <Text style={x.cardT}>G-FORCE</Text>
          <GCircle size={width * 0.46} gLat={cur.gLat} gLon={cur.gLon} trail={samples.slice(Math.max(0, idx - 40), idx + 1)} peak={peakG} />
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 2 }}>
            <Text style={x.gRead}><Text style={x.gLbl}>LAT </Text>{cur.gLat.toFixed(2)}</Text>
            <Text style={x.gRead}><Text style={x.gLbl}>LON </Text>{cur.gLon.toFixed(2)}</Text>
            <Text style={[x.gRead, { color: heat(cur.gTot / 1.1) }]}>{cur.gTot.toFixed(2)}g</Text>
          </View>
        </View>
        <View style={[x.gcard, { flex: 1, alignItems: 'stretch' }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <GearBadge gear={cur.gear} size={54} unknown={unknownGear} />
            <View style={{ flex: 1 }}>
              <Text style={[x.big, { color: cur.rpm >= REDLINE ? C.hot : C.accent }]}>{Math.round(cur.rpm).toLocaleString()}</Text>
              <Text style={x.gLbl}>RPM</Text>
              <Text style={x.big}>{fmt.speed(roadSpeed(cur), u).toFixed(0)}</Text>
              <Text style={x.gLbl}>{fmt.speedUnit(u).toUpperCase()}</Text>
            </View>
          </View>
          <BarMeter label="THROTTLE" value={cur.throttle} max={100} color={C.good} text={`${cur.throttle.toFixed(0)}%`} />
          <BarMeter label="BOOST" value={Math.max(0, cur.boost)} max={120} color={C.accent2} text={`${fmt.boost(cur.boost, u).toFixed(1)} ${fmt.boostUnit(u)}`} />
          <BarMeter label="BRAKE G" value={Math.max(0, -cur.gLon)} max={1.2} color={C.hot} text={Math.max(0, -cur.gLon).toFixed(2)} />
        </View>
      </View>
      {ev && <Text style={[x.eventTag, { color: ev.color }]}>● {ev.text}</Text>}
    </>
  );
}

export function ReplayChart({ cursor, samples, channels, width, zoom, events, highlight, range }: {
  cursor: ReplayCursor; samples: Sample[]; channels: Channel[]; width: number; zoom: number;
  events: { idx: number; color: string; toIdx?: number; strong?: boolean }[]; highlight?: string[] | null; range?: [number, number] | null;
}) {
  const { idx } = useCursor(cursor);
  const n = samples.length;
  const winLen = Math.max(20, Math.floor(n / zoom));
  // the window only moves in steps of 1/8 of its length, so the lanes aren't recomputed every sample
  const stepLen = Math.max(1, Math.floor(winLen / 8));
  const anchor = Math.floor(idx / stepLen) * stepLen;
  const from = Math.max(0, Math.min(n - winLen, anchor - Math.floor(winLen / 2)));
  const to = Math.min(n, from + winLen);
  // scrubbing keeps playback running (seek moves the shared clock)
  return <MultiChart samples={samples} channels={channels} from={from} to={to} idx={Math.max(from, Math.min(to - 1, idx))} width={width} onSeek={(i) => cursor.seekIdx(i)} highlight={highlight} range={range} events={events} />;
}

export function ReplayControls({ cursor, onJump, loop, setLoop }: { cursor: ReplayCursor; onJump: (dir: 1 | -1) => void; loop: boolean; setLoop: (on: boolean) => void }) {
  const s = useCursor(cursor);
  const x = useS();
  useEffect(() => { cursor.setLoop(loop); }, [loop, cursor]);
  return (
    <View style={x.controls}>
      <Pressable onPress={() => onJump(-1)} style={x.ctl} accessibilityLabel="Previous peak"><Icon name="back" size={16} color={C.text} /></Pressable>
      <Pressable onPress={() => cursor.toggle()} style={[x.ctl, x.play]} accessibilityLabel={s.playing ? 'Pause' : s.ended ? 'Replay' : 'Play'}>
        {s.ended && !s.playing ? <Text style={x.replayT}>↺</Text> : <Icon name={s.playing ? 'pause' : 'play'} size={20} color={C.bg} />}
      </Pressable>
      <Pressable onPress={() => onJump(1)} style={x.ctl} accessibilityLabel="Next peak"><Icon name="fwd" size={16} color={C.text} /></Pressable>
      <View style={{ flex: 1 }} />
      {RATES.map((r) => (
        <Pressable key={r} onPress={() => cursor.setRate(r)} style={[x.rate, s.rate === r && { borderColor: C.accent }]}>
          <Text style={[x.rateT, s.rate === r && { color: C.accent }]}>{r}×</Text>
        </Pressable>
      ))}
      <Pressable onPress={() => setLoop(!loop)} style={[x.rate, loop && { borderColor: C.accent }]} accessibilityLabel="Loop">
        <Text style={[x.rateT, loop && { color: C.accent }]}>LOOP</Text>
      </Pressable>
    </View>
  );
}

/** Fraction 0..1 along the scrubber for a sample index, and back (tested in test/dec17.test.ts). */
export const scrubFrac = (idx: number, n: number) => (n > 1 ? Math.max(0, Math.min(1, idx / (n - 1))) : 0);
export const scrubIdx = (x: number, width: number, n: number) => (n > 1 && width > 0 ? Math.round(Math.max(0, Math.min(1, x / width)) * (n - 1)) : 0);

/**
 * Whole-trip scrubber that sits right under the map in portrait replay: drag anywhere on it to move the shared clock
 * (map dot, gauges and chart follow). Event ticks and a focused moment are drawn on the track.
 */
export function ReplayScrubber({ cursor, n, width, events, range }: {
  cursor: ReplayCursor; n: number; width: number; events: { idx: number; color: string }[]; range?: [number, number] | null;
}) {
  const { idx } = useCursor(cursor);
  const x = useS();
  const w = useRef(width); w.current = width;
  const [clicks] = useState(() => new ScrubClicks());
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => { clicks.start(e.nativeEvent.locationX / w.current); cursor.seekIdx(scrubIdx(e.nativeEvent.locationX, w.current, n)); },
    onPanResponderMove: (e) => { if (clicks.move(e.nativeEvent.locationX / w.current)) sound('detent'); cursor.seekIdx(scrubIdx(e.nativeEvent.locationX, w.current, n)); },
  }), [cursor, n, clicks]);
  const f = scrubFrac(idx, n);
  return (
    <View style={[x.scrub, { width }]} {...pan.panHandlers} accessibilityRole="adjustable" accessibilityLabel="Replay position">
      <View style={x.scrubTrack} />
      {range && <View style={[x.scrubRange, { left: scrubFrac(range[0], n) * width, width: Math.max(4, (scrubFrac(range[1], n) - scrubFrac(range[0], n)) * width) }]} />}
      <View style={[x.scrubFill, { width: f * width }]} />
      {events.map((e, i) => <View key={i} style={[x.scrubTick, { left: scrubFrac(e.idx, n) * width - 1, backgroundColor: e.color }]} />)}
      <View style={[x.scrubThumb, { left: f * width - 9 }]} />
    </View>
  );
}

/** A label that shows "REPLAY" when the trip finished playing. */
export function ReplayEndNote({ cursor }: { cursor: ReplayCursor }) {
  const s = useCursor(cursor);
  const x = useS();
  return s.ended && !s.playing ? <Text style={x.endNote}>End of trip. Tap ↺ to replay.</Text> : null;
}


const useS = themed(() => {
  const glass = { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight } as const;
  return StyleSheet.create({
    clock: { color: C.dim, fontFamily: F.mono, fontSize: 11, marginTop: 2, fontVariant: ['tabular-nums'] },
    gcard: { ...glass, alignItems: 'center', justifyContent: 'center', padding: 10 },
    cardT: { color: C.dim, fontSize: 9, fontFamily: F.head, letterSpacing: 2, alignSelf: 'flex-start' },
    gRead: { color: C.text, fontSize: 11, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
    gLbl: { color: C.dim, fontSize: 8.5, fontFamily: F.label, letterSpacing: 1.2 },
    big: { color: C.text, fontSize: 20, fontFamily: F.mono, fontVariant: ['tabular-nums'], lineHeight: 22 },
    eventTag: { fontFamily: F.label, letterSpacing: 0.5, marginTop: 8 },
    controls: { flexDirection: 'row', gap: 6, marginTop: 10, alignItems: 'center' },
    ctl: { ...glass, width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    play: { backgroundColor: C.accent, borderColor: C.accent, width: 54, shadowColor: C.accent, shadowOpacity: 0.8, shadowRadius: 12, elevation: 8 },
    replayT: { color: C.bg, fontSize: 24, fontFamily: F.head, marginTop: -2 },
    rate: { paddingHorizontal: 9, height: 34, borderRadius: 10, borderWidth: 1, borderColor: C.line, justifyContent: 'center' },
    rateT: { color: C.dim, fontFamily: F.mono, fontSize: 11 },
    endNote: { color: C.accent, fontFamily: F.label, fontSize: 11, marginTop: 6, letterSpacing: 0.5 },
    scrub: { height: 34, justifyContent: 'center', marginTop: 8 },
    scrubTrack: { position: 'absolute', left: 0, right: 0, height: 6, borderRadius: 3, backgroundColor: C.line },
    scrubFill: { position: 'absolute', left: 0, height: 6, borderRadius: 3, backgroundColor: C.accent },
    scrubRange: { position: 'absolute', height: 14, borderRadius: 4, backgroundColor: C.accent, opacity: 0.25 },
    scrubTick: { position: 'absolute', width: 2, height: 14, borderRadius: 1, opacity: 0.9 },
    scrubThumb: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: C.accent, borderWidth: 2, borderColor: C.bg },
  });
});
