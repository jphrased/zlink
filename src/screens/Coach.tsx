/**
 * Coach: full-screen glance view beside Live. Big gear, one big next action, small rpm (and boost).
 *
 * Colour comes from the same ShiftLight state machine (and the same timestamped event) that drives the
 * watch ring and the shift buzzes, so screen, phone buzz and watch buzz agree:
 *   Cruise  deep navy          Get Ready  full amber, "300 RPM TO SHIFT"
 *   Shift   steady bright green, "↑ 4TH", held ≥ 600 ms, cleared on the shift (post) or after 2 s
 *   Over-rev red (red is only used here)        RPM lost  dark, "RPM SIGNAL LOST", no cues
 *   Downshift cyan, "↓ 3RD" + the blip rpm (telemetry-core downshift.ts)
 * The charge-up bar (ShiftChargeBar) fills toward the shift point; at Shift Now the bar strobes and the green
 * background flashes (Jay, 2026-12-18), over-rev strobes red. Other colours fade in once and stay steady.
 * Layout is fixed (tabular digits, fixed boxes) so nothing jumps while the numbers move.
 * Keep-awake is held only while this tab is on screen; the phone buzz (Phone / Both) only fires while it is.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { coachView, CoachState, CoachView, withDownshift } from '../../packages/telemetry-core/src/coach';
import { ShiftChargeBar } from './ShiftChargeBar';
import { chargeFill, SEGMENTS } from '../ui/chargeBar';
import { SHIFT_LIGHT } from '../../packages/telemetry-core/src/shiftLight';
import { engine } from '../telemetry/engine';
import { setSettings, settings, useSettings } from '../telemetry/settings';
import { requestWatchCalibration } from '../wear/watchBridge';
import { calibStatus, CalibPhase } from '../wear/coachCalib';
import { fmt } from '../ui/units';
import { F } from '../ui/theme';

type Pal = { cruise: string; ready: string; shift: string; overRev: string; down: string; lost: string; ink: string; inkOn: string; dim: string };
const DAY: Pal = { cruise: '#0B1B3F', ready: '#FFB000', shift: '#00E676', overRev: '#E0001B', down: '#0E7490', lost: '#050608', ink: '#E8EEF8', inkOn: '#000000', dim: '#7C8AA5' };
const NIGHT: Pal = { cruise: '#060D20', ready: '#9A6400', shift: '#00843F', overRev: '#8A0010', down: '#0B4F61', lost: '#020203', ink: '#B9C3D6', inkOn: '#000000', dim: '#4E5A70' };

const SHIFT_MIN_HOLD = 600;
const SHIFT_TIMEOUT = 2000;

function snapshot(): CoachView & { rpm: number; boost: number | null; seg: number; quality: string | null } {
  const st = engine.getSnapshot();
  const s = st.sample;
  const kind = engine.connectKind;
  const v = coachView({
    live: st.status === 'live',
    noRpm: kind === 'phone',
    rpmAgeMs: engine.rpmAgeMs(),
    rpm: s?.rpm ?? 0,
    gear: s?.gear ?? null,
    sl: st.shiftLight,
  });
  const view = withDownshift(v, st.downshift);
  // the bar only re-renders when a whole segment lights or goes out
  return { ...view, rpm: Math.round((s?.rpm ?? 0) / 50) * 50, boost: s && s.v.map != null ? s.boost : null, seg: Math.round(chargeFill(s?.rpm ?? 0, st.shiftLight.target, st.shiftLight.fill ?? 0, SHIFT_LIGHT.approachRpm) * SEGMENTS), quality: st.shiftLight.quality };
}

const same = (a: ReturnType<typeof snapshot>, b: ReturnType<typeof snapshot>) =>
  a.state === b.state && a.gear === b.gear && a.action === b.action && a.detail === b.detail && a.rpm === b.rpm && a.boost === b.boost && a.seg === b.seg && a.quality === b.quality;

export function Coach() {
  const set = useSettings();
  const [view, setView] = useState(snapshot);
  const shiftAt = useRef<number | null>(null);
  const [held, setHeld] = useState<CoachState | null>(null);
  const shiftView = useRef<CoachView | null>(null);

  // Subscribe directly (not useEngine): the shift colour is evaluated on every fresh sample, but the
  // component only re-renders when what it shows changes. A 4 Hz tick catches rpm going stale (no samples).
  useEffect(() => {
    let cur = snapshot();
    const on = () => { const n = snapshot(); if (!same(cur, n)) { cur = n; setView(n); } };
    const off = engine.subscribe(on);
    const tick = setInterval(on, 250);
    engine.coachOpen = true;
    activateKeepAwakeAsync('coach').catch(() => undefined);
    return () => { off(); clearInterval(tick); engine.coachOpen = false; deactivateKeepAwake('coach'); };
  }, []);

  // Shift Now hold: at least 600 ms, cleared by the shift itself (post) or after 2 s
  useEffect(() => {
    const now = Date.now();
    if (view.state === 'shift') { if (shiftAt.current == null) shiftAt.current = now; shiftView.current = view; setHeld(null); return; }
    if (shiftAt.current == null) { setHeld(null); return; }
    const since = now - shiftAt.current;
    if (view.state === 'post' || view.state === 'lost' || view.state === 'overRev' || since >= SHIFT_MIN_HOLD) { shiftAt.current = null; setHeld(null); return; }
    setHeld('shift');
    const t = setTimeout(() => { shiftAt.current = null; setHeld(null); }, SHIFT_MIN_HOLD - since);
    return () => clearTimeout(t);
  }, [view.state]);
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    setTimedOut(false);
    if (view.state !== 'shift') return;
    const t = setTimeout(() => setTimedOut(true), SHIFT_TIMEOUT);
    return () => clearTimeout(t);
  }, [view.state]);

  // Calibrate the watch's shifter from here: the watch opens Calibrate Shifter, the phone waits for the saved profile
  const [cal, setCal] = useState<{ phase: CalibPhase; msg: string; sentAt: number } | null>(null);
  const moving = (engine.getSnapshot().sample?.speed ?? 0) > 3;
  const startCalib = async () => {
    if (moving) { setCal({ phase: 'blocked', msg: 'Park first: calibration needs the car stopped, engine off.', sentAt: Date.now() }); return; }
    setCal({ phase: 'sending', msg: 'Sending to your watch…', sentAt: Date.now() });
    const r = await requestWatchCalibration();
    setCal({ phase: r.ok ? 'waiting' : 'failed', msg: r.ok ? 'Calibrate Shifter is opening on your watch. Follow it there: N, 1–6, R, then the wheel.' : r.msg, sentAt: Date.now() });
  };
  useEffect(() => {
    if (cal?.phase !== 'waiting') return;
    const t = setInterval(() => {
      const next = calibStatus(cal.sentAt, settings().gateProfile, Date.now());
      if (next) { setCal({ ...cal, ...next }); }
    }, 1000);
    return () => clearInterval(t);
  }, [cal?.phase, cal?.sentAt]);

  const night = set.coachBright === 'night' || (set.coachBright === 'auto' && isNight());
  const pal = night ? NIGHT : DAY;
  const state: CoachState = held ?? (view.state === 'shift' && timedOut ? 'cruise' : view.state);
  const lit = state === 'ready' || state === 'shift' || state === 'overRev' || state === 'down';

  // one native-driver opacity per colour layer: steady fades, no JS-thread animation
  const layers = useMemo(() => ({ ready: new Animated.Value(0), shift: new Animated.Value(0), overRev: new Animated.Value(0), down: new Animated.Value(0) }), []);
  useEffect(() => {
    (Object.keys(layers) as (keyof typeof layers)[]).forEach((k) =>
      Animated.timing(layers[k], { toValue: state === k ? 1 : 0, duration: state === k ? 90 : 160, useNativeDriver: true }).start());
    // Shift Now / over-rev: the background flashes (about 5 Hz) for as long as the cue is held
    if (state !== 'shift' && state !== 'overRev') return;
    const v = layers[state];
    const flash = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 0.35, duration: 90, useNativeDriver: true }),
      Animated.timing(v, { toValue: 1, duration: 90, useNativeDriver: true }),
    ]));
    flash.start();
    return () => flash.stop();
  }, [state, layers]);
  const { width: winW } = useWindowDimensions();

  const base = state === 'lost' ? pal.lost : state === 'idle' ? pal.lost : pal.cruise;
  const ink = lit ? pal.inkOn : pal.ink;
  const sub = lit ? 'rgba(0,0,0,0.65)' : pal.dim;
  const u = set.units;
  return (
    <View style={[st.root, { backgroundColor: base }]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: pal.ready, opacity: layers.ready }]} />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: pal.shift, opacity: layers.shift }]} />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: pal.overRev, opacity: layers.overRev }]} />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: pal.down, opacity: layers.down }]} />

      <View style={st.top}>
        <Text style={[st.small, { color: sub }]}>{view.state === 'lost' || view.state === 'idle' ? '' : `${view.rpm.toLocaleString('en-US')} RPM`}</Text>
        {set.coachBoost && view.boost != null && view.state !== 'lost' && (
          <Text style={[st.small, { color: sub }]}>{`${fmt.boost(view.boost, u).toFixed(u === 'imperial' ? 1 : 2)} ${fmt.boostUnit(u)}`}</Text>
        )}
      </View>

      <View style={st.center}>
        <Text style={[st.gear, { color: state === 'lost' || state === 'idle' ? pal.dim : ink }]} numberOfLines={1} adjustsFontSizeToFit>{view.gear}</Text>
        <View style={st.actionBox}>
          <Text style={[st.action, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit>{held === 'shift' ? shiftView.current?.action ?? '' : view.action}</Text>
        </View>
        <Text style={[st.detail, { color: state === 'down' ? '#E8EEF8' : sub }]} numberOfLines={1}>{held === 'shift' ? shiftView.current?.detail ?? '' : view.detail}</Text>
        {state !== 'idle' && state !== 'lost' && (
          <View style={{ marginTop: 18 }}>
            <ShiftChargeBar state={state} fill={view.seg / SEGMENTS} width={Math.min(winW - 40, 560)} quality={view.quality as any} night={night} />
          </View>
        )}
      </View>

      {cal && (
        <Pressable onPress={() => cal.phase !== 'waiting' && setCal(null)} style={st.calCard} accessibilityLabel="Watch calibration status">
          <Text style={[st.calT, { color: cal.phase === 'done' ? '#00E676' : cal.phase === 'failed' || cal.phase === 'blocked' ? '#FFB000' : '#E8EEF8' }]}>
            {cal.phase === 'done' ? '✓ WATCH CALIBRATED' : cal.phase === 'waiting' ? 'CALIBRATING ON WATCH…' : cal.phase === 'sending' ? 'SENDING…' : 'WATCH CALIBRATION'}
          </Text>
          <Text style={st.calM}>{cal.msg}</Text>
          {cal.phase === 'waiting' && <Text style={st.calX} onPress={() => setCal(null)}>CANCEL</Text>}
        </Pressable>
      )}

      <View style={st.opts}>
        <Opt label="BUZZ" value={set.shiftHaptics} options={['watch', 'phone', 'both']} onPick={(v) => setSettings({ shiftHaptics: v as any })} color={sub} />
        <Opt label="SCREEN" value={set.coachBright} options={['auto', 'day', 'night']} onPick={(v) => setSettings({ coachBright: v as any })} color={sub} />
        <Opt label="BOOST" value={set.coachBoost ? 'on' : 'off'} options={['on', 'off']} onPick={(v) => setSettings({ coachBoost: v === 'on' })} color={sub} />
        <Pressable onPress={startCalib} hitSlop={8} style={[st.opt, moving && { opacity: 0.4 }]} accessibilityLabel="Calibrate watch shifter">
          <Text style={[st.optL, { color: sub }]}>WATCH</Text>
          <Text style={[st.optV, { color: sub }]}>CALIBRATE</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Opt({ label, value, options, onPick, color }: { label: string; value: string; options: string[]; onPick: (v: string) => void; color: string }) {
  const next = options[(options.indexOf(value) + 1) % options.length];
  return (
    <Pressable onPress={() => onPick(next)} hitSlop={8} style={st.opt}>
      <Text style={[st.optL, { color }]}>{label}</Text>
      <Text style={[st.optV, { color }]}>{value.toUpperCase()}</Text>
    </Pressable>
  );
}

/** auto brightness: night palette between 19:00 and 07:00 local */
function isNight(d = new Date()) { const h = d.getHours(); return h >= 19 || h < 7; }

const st = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  top: { height: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20 },
  small: { fontFamily: F.mono, fontSize: 18, fontVariant: ['tabular-nums'] },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  gear: { fontFamily: F.head, fontSize: 180, lineHeight: 190, height: 190, textAlign: 'center', includeFontPadding: false },
  actionBox: { height: 72, alignSelf: 'stretch', justifyContent: 'center' },
  action: { fontFamily: F.head, fontSize: 52, textAlign: 'center', letterSpacing: 1 },
  detail: { height: 30, fontFamily: F.mono, fontSize: 20, textAlign: 'center', fontVariant: ['tabular-nums'] },
  opts: { height: 52, flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingHorizontal: 12 },
  opt: { alignItems: 'center', minWidth: 70 },
  calCard: { position: 'absolute', left: 16, right: 16, bottom: 64, backgroundColor: 'rgba(5,8,14,0.92)', borderRadius: 14, borderWidth: 1, borderColor: 'rgba(148,163,184,0.3)', padding: 14 },
  calT: { fontFamily: F.label, fontSize: 13, letterSpacing: 1.5 },
  calM: { color: '#B9C3D6', fontFamily: F.label, fontSize: 14, marginTop: 6, lineHeight: 19 },
  calX: { color: '#7C8AA5', fontFamily: F.label, fontSize: 11, letterSpacing: 1.5, marginTop: 10 },
  optL: { fontFamily: F.label, fontSize: 10, letterSpacing: 1.5 },
  optV: { fontFamily: F.mono, fontSize: 13 },
});
