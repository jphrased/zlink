/**
 * Coach: full-screen glance view beside Live. Big gear, one big next action, small rpm (and boost).
 *
 * The state comes from the same ShiftLight state machine (and the same timestamped event) that drives the watch ring
 * and the shift buzzes, so screen, phone buzz and watch buzz agree. Behind the text, CoachFill (Skia, GPU) draws one
 * continuous vertical gradient that rises from the bottom edge with rpm (Jay's 5-panel mockup, 2026-12-18):
 *   Rising    height from rpm to go (≈20 % at 3,400, ⅔ at 750, near the top at 300), emerald → amber-gold
 *   Get Ready amber-orange, "300 RPM TO SHIFT", the horizon breathes
 *   Shift     full emerald at once, "↑ 4TH", one pulse; held ≥ 600 ms, cleared on the shift (post) or after 2 s
 *   Over-rev  red flash             RPM lost  dark, "RPM SIGNAL LOST", no cues
 *   Downshift full cyan-blue, chevrons travelling down, "↓ 3RD" + the blip rpm (advisory, telemetry-core downshift.ts)
 * The screen and the buzz share the same cue event; this view never buzzes itself.
 * Text is always white with a dark shadow so it reads at every fill height. Layout is fixed (tabular digits, fixed
 * boxes) so nothing jumps while the numbers move. Keep-awake is held only while this tab is on screen; the phone buzz
 * (Phone / Both) only fires while it is.
 */
import React, { useEffect, useRef, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { coachView, CoachState, CoachView, withDownshift } from '../../packages/telemetry-core/src/coach';
import { CoachFill } from './CoachFill';
import { coachLevel } from '../ui/chargeBar';
import { engine } from '../telemetry/engine';
import { setSettings, settings, useSettings } from '../telemetry/settings';
import { requestWatchCalibration } from '../wear/watchBridge';
import { calibStatus, CalibPhase } from '../wear/coachCalib';
import { fmt } from '../ui/units';
import { F } from '../ui/theme';

const INK = '#FFFFFF';
const SUB = 'rgba(255,255,255,0.78)';
const DIM = '#7C8AA5';

const SHIFT_MIN_HOLD = 600;
const SHIFT_TIMEOUT = 2000;

function snapshot(): CoachView & { rpm: number; boost: number | null; level: number; quality: string | null } {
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
  let view = withDownshift(v, st.downshift);
  // presentation only: show rpm to go under "SHIFT AT" the whole way up, like the reference board
  const tgt = st.shiftLight.target;
  if (view.state === 'cruise' && tgt && s && s.rpm < tgt) view = { ...view, detail: `${(Math.round((tgt - s.rpm) / 50) * 50).toLocaleString('en-US')} TO GO` };
  // the level is rounded to 1 %: the fill glides between values on the UI thread anyway
  return { ...view, rpm: Math.round((s?.rpm ?? 0) / 50) * 50, boost: s && s.v.map != null ? s.boost : null, level: Math.round(coachLevel(view.state, s?.rpm ?? 0, st.shiftLight.target) * 100) / 100, quality: st.shiftLight.quality };
}

const same = (a: ReturnType<typeof snapshot>, b: ReturnType<typeof snapshot>) =>
  a.state === b.state && a.gear === b.gear && a.action === b.action && a.detail === b.detail && a.rpm === b.rpm && a.boost === b.boost && a.level === b.level && a.quality === b.quality;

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
  const state: CoachState = held ?? (view.state === 'shift' && timedOut ? 'cruise' : view.state);
  const shown = held === 'shift' && shiftView.current ? shiftView.current : view;
  const u = set.units;
  const top = view.state === 'lost' || view.state === 'idle' ? '' : `${view.rpm.toLocaleString('en-US')} RPM`;
  const boost = set.coachBoost && view.boost != null && view.state !== 'lost' ? `${fmt.boost(view.boost, u).toFixed(u === 'imperial' ? 1 : 2)} ${fmt.boostUnit(u)}` : null;
  return (
    <CoachFace state={state} gear={view.gear} action={shown.action} detail={shown.detail} level={held === 'shift' ? 1 : view.level}
      topLeft={top} topRight={boost} night={night}>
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
        <Opt label="BUZZ" value={set.shiftHaptics} options={['watch', 'phone', 'both']} onPick={(v) => setSettings({ shiftHaptics: v as any })} />
        <Opt label="SCREEN" value={set.coachBright} options={['auto', 'day', 'night']} onPick={(v) => setSettings({ coachBright: v as any })} />
        <Opt label="BOOST" value={set.coachBoost ? 'on' : 'off'} options={['on', 'off']} onPick={(v) => setSettings({ coachBoost: v === 'on' })} />
        <Pressable onPress={startCalib} hitSlop={8} style={[st.opt, moving && { opacity: 0.4 }]} accessibilityLabel="Calibrate watch shifter">
          <Text style={st.optL}>WATCH</Text>
          <Text style={st.optV}>CALIBRATE</Text>
        </Pressable>
      </View>
    </CoachFace>
  );
}

/**
 * The Coach face without the engine: fill + readout. Coach feeds it live; the device probe (Probe.tsx) feeds it the
 * five fixed mockup states so CI can screenshot them on the emulator.
 */
export function CoachFace({ state, gear, action, detail, level, topLeft, topRight, night, reduceMotion, children }: {
  state: CoachState; gear: string; action: string; detail: string; level: number;
  topLeft: string; topRight: string | null; night: boolean; reduceMotion?: boolean; children?: React.ReactNode;
}) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!size || Math.abs(size.w - width) > 0.5 || Math.abs(size.h - height) > 0.5) setSize({ w: width, h: height });
  };
  const off = state === 'lost' || state === 'idle';
  return (
    <View style={st.root} onLayout={onLayout}>
      {size && <CoachFill state={state} level={level} width={size.w} height={size.h} dim={night} reduceMotion={reduceMotion} />}

      <View style={st.top}>
        <Text style={[st.small, st.shadow]}>{topLeft}</Text>
        {topRight != null && <Text style={[st.small, st.shadow]}>{topRight}</Text>}
      </View>

      <View style={st.center}>
        <Text style={[st.gear, st.shadow, off && { color: DIM }]} numberOfLines={1} adjustsFontSizeToFit>{gear}</Text>
        <View style={st.actionBox}>
          <Text style={[st.action, st.shadow]} numberOfLines={1} adjustsFontSizeToFit>{action}</Text>
        </View>
        <Text style={[st.detail, st.shadow, off && { color: DIM }]} numberOfLines={1} adjustsFontSizeToFit>{detail}</Text>
      </View>

      {children}
    </View>
  );
}

function Opt({ label, value, options, onPick }: { label: string; value: string; options: string[]; onPick: (v: string) => void }) {
  const next = options[(options.indexOf(value) + 1) % options.length];
  return (
    <Pressable onPress={() => onPick(next)} hitSlop={8} style={st.opt}>
      <Text style={st.optL}>{label}</Text>
      <Text style={st.optV}>{value.toUpperCase()}</Text>
    </Pressable>
  );
}

/** auto brightness: night palette between 19:00 and 07:00 local */
function isNight(d = new Date()) { const h = d.getHours(); return h >= 19 || h < 7; }

const st = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden', backgroundColor: '#0B111E' },
  shadow: { textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 8 },
  top: { height: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20 },
  small: { color: SUB, fontFamily: F.mono, fontSize: 18, fontVariant: ['tabular-nums'] },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  gear: { color: INK, fontFamily: F.head, fontSize: 180, lineHeight: 190, height: 190, textAlign: 'center', includeFontPadding: false },
  actionBox: { height: 72, alignSelf: 'stretch', justifyContent: 'center' },
  action: { color: INK, fontFamily: F.head, fontSize: 52, textAlign: 'center', letterSpacing: 1 },
  detail: { color: INK, height: 30, fontFamily: F.mono, fontSize: 20, textAlign: 'center', fontVariant: ['tabular-nums'] },
  opts: { height: 52, flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingHorizontal: 12 },
  opt: { alignItems: 'center', minWidth: 70 },
  calCard: { position: 'absolute', left: 16, right: 16, bottom: 64, backgroundColor: 'rgba(5,8,14,0.92)', borderRadius: 14, borderWidth: 1, borderColor: 'rgba(148,163,184,0.3)', padding: 14 },
  calT: { fontFamily: F.label, fontSize: 13, letterSpacing: 1.5 },
  calM: { color: '#B9C3D6', fontFamily: F.label, fontSize: 14, marginTop: 6, lineHeight: 19 },
  calX: { color: '#7C8AA5', fontFamily: F.label, fontSize: 11, letterSpacing: 1.5, marginTop: 10 },
  optL: { color: SUB, fontFamily: F.label, fontSize: 10, letterSpacing: 1.5 },
  optV: { color: SUB, fontFamily: F.mono, fontSize: 13 },
});
