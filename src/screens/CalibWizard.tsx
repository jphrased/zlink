/**
 * Phone Calibration Wizard (Coach → WATCH CALIBRATE, Garage → Shifter calibration). Tap the gear the lever is in; the
 * watch records the hold and saves (src/wear/calibWizard.ts, wear CalibRemote.kt). Full-screen modal. Buttons go to the watch, which answers with its state.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { engine } from '../telemetry/engine';
import { settings, useSettings } from '../telemetry/settings';
import { onCalibState, sendCalibCmd, startGuidedCalibration, watchAppBuild } from '../wear/watchBridge';
import { CalibCmd, canPick, instruction, nextGear, onProfile, onWatchState, pressed, startWizard, stepRows, tickWizard, WizardState, wizardActive } from '../wear/calibWizard';
import { checkForUpdates, sendWatchUpdate, updateState, useUpdate } from '../update/updater';
import { F } from '../ui/theme';

const INK = '#E8EEF8', DIM = '#7C8AA5', GREEN = '#00E676', AMBER = '#FFB000', RED = '#FF5A5F', ICE = '#38BDF8';

export function CalibWizard({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const set = useSettings();
  const [w, setW] = useState<WizardState | null>(null);
  const ref = useRef<WizardState | null>(null);
  const update = (f: (x: WizardState) => WizardState) => setW((cur) => { const n = cur ? f(cur) : cur; ref.current = n; return n; });

  // open: parked check, then ask the watch to start (or resume) guided mode
  useEffect(() => {
    if (!visible) return;
    const st = engine.getSnapshot();
    const speed = st.status === 'live' && st.sample ? st.sample.speed : null;
    const first = startWizard(Date.now(), { speedKmh: speed, prevVersion: settings().gateProfile?.version ?? null, watchBuild: watchAppBuild() });
    ref.current = first; setW(first);
    if (first.phase === 'blocked') return;
    startGuidedCalibration(first.sid).then((r) => { if (!r.ok) update((x) => ({ ...x, phase: 'error', message: r.msg })); });
  }, [visible]);

  // watch state + link-lost tick
  useEffect(() => {
    if (!visible) return;
    onCalibState((m) => update((x) => onWatchState(x, m, Date.now())));
    const t = setInterval(() => update((x) => tickWizard(x, Date.now())), 1000);
    return () => { onCalibState(null); clearInterval(t); };
  }, [visible]);
  // the saved profile reaching the phone (engine stores it in settings().gateProfile)
  useEffect(() => { if (set.gateProfile) update((x) => onProfile(x, set.gateProfile)); }, [set.gateProfile]);

  const cmd = (c: CalibCmd, key?: string) => {
    const cur = ref.current; if (!cur) return;
    sendCalibCmd(cur.sid, c, key);
    update((x) => pressed(x, c, Date.now(), key));
  };
  // an old watch app: get the newest one and stream it to the watch from here
  const upd = useUpdate();
  const [sending, setSending] = useState(false);
  const updateWatch = async () => {
    setSending(true);
    try { await checkForUpdates({ force: true }); if (updateState().watch) await sendWatchUpdate(); } finally { setSending(false); }
  };
  const reconnect = () => {
    const cur = ref.current; if (!cur) return;
    update((x) => pressed(x, 'reconnect', Date.now()));
    startGuidedCalibration(cur.sid).then(() => sendCalibCmd(cur.sid, 'ping'));
  };
  const close = () => { const cur = ref.current; if (cur && wizardActive(cur) && cur.phase !== 'linkLost') cmd('cancel'); onClose(); };

  if (!w) return null;
  const p = w.phase;
  const color = p === 'saved' ? GREEN : p === 'failed' || p === 'blocked' || p === 'error' || p === 'outdated' ? AMBER : p === 'linkLost' ? RED : p === 'accepted' ? GREEN : INK;
  const title = { idle: '', blocked: 'PARK FIRST', outdated: 'WATCH APP TOO OLD', pick: 'PICK A GEAR', opening: 'OPENING ON WATCH', ready: 'READY', capturing: 'CAPTURING', accepted: 'LOCKED IN', failed: 'RETRY THIS STEP', review: 'REVIEW', saving: 'SAVING ON WATCH', saved: 'SAVED ON WATCH', cancelled: 'CANCELLED', linkLost: 'LINK LOST', error: 'CAN\'T REACH THE WATCH' }[p];
  const next = nextGear(w);
  const kept = w.prevVersion != null ? `Profile v${w.prevVersion} stays in use until the watch saves the new one.` : 'Nothing is saved until the watch saves it at the end.';
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={st.root}>
        <View style={st.head}>
          <Text style={st.h}>WATCH CALIBRATION</Text>
          <Text style={st.sub}>Tap the gear you're in · the watch records it</Text>
        </View>
        <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
          <View style={st.steps}>
            {stepRows(w).map((r) => (
              <Pressable key={r.key} disabled={!canPick(w)} onPress={() => cmd('pick', r.key)}
                accessibilityRole="button" accessibilityLabel={`Calibrate ${r.name}, held ${r.passes} of 2 times`} accessibilityState={{ disabled: !canPick(w), selected: r.current }}
                style={({ pressed: dn }) => [st.gear, !canPick(w) && { opacity: 0.45 }, next === r.key && p === 'pick' && { borderColor: ICE }, r.current && { borderColor: AMBER }, r.passes >= 2 && !r.current && { borderColor: GREEN }, dn && { opacity: 0.6 }]}>
                <Text style={[st.gearK, r.current && { color: AMBER }]}>{r.key}</Text>
                <Text style={[st.stepP, { color: r.passes >= 2 ? GREEN : r.passes === 1 ? AMBER : DIM }]}>{r.passes >= 2 ? '✓ ✓' : r.passes === 1 ? '✓ ·' : r.key === 'R' ? 'optional' : '· ·'}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={[st.state, { color }]}>{title}</Text>
          {w.step && ['ready', 'capturing', 'accepted', 'failed'].includes(p) && (
            <Text style={st.big}>{w.step.label}</Text>
          )}
          {w.step && ['ready', 'capturing', 'accepted', 'failed'].includes(p) && (
            <Text style={st.meta}>HOLD {w.step.pass} OF 2</Text>
          )}
          {p === 'capturing' && (
            <View style={st.bar}><View style={[st.barFill, { width: `${Math.round(w.progress * 100)}%` }]} /></View>
          )}
          <Text style={st.msg}>{instruction(w)}</Text>
          {p === 'review' && w.issues.map((i) => <Text key={i} style={st.issue}>• {i}</Text>)}
          <Text style={st.kept}>{p === 'saved' ? '' : kept}</Text>

          <View style={{ gap: 10, marginTop: 18 }}>
            {p === 'failed' && w.step && <Btn label={`RETRY ${w.step.label}`} tone={AMBER} onPress={() => cmd('pick', w.step!.key)} />}
            {w.canReview && (p === 'pick' || p === 'accepted' || p === 'failed') && <Btn label="FINISH" tone={GREEN} onPress={() => cmd('review')} />}
            {p === 'outdated' && <Btn label={sending ? 'WORKING…' : 'SEND UPDATE TO WATCH'} tone={ICE} onPress={() => { if (!sending) void updateWatch(); }} />}
            {p === 'outdated' && (upd.watchNote || upd.error) && <Text style={st.msg}>{upd.watchNote ?? upd.error}</Text>}
            {p === 'review' && w.canSave && <Btn label="SAVE ON WATCH" tone={GREEN} onPress={() => cmd('save')} />}
            {p === 'review' && w.redo.length > 0 && <Btn label={`REDO ${w.redo.join(' ')}`} tone={AMBER} onPress={() => cmd('redo')} />}
            {p === 'linkLost' && <Btn label="RECONNECT" tone={ICE} onPress={reconnect} />}
            {(p === 'blocked' || p === 'outdated' || p === 'error' || p === 'saved' || p === 'cancelled') && <Btn label="DONE" onPress={onClose} />}
            {wizardActive(w) && <Btn label="CANCEL" onPress={close} />}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

function Btn({ label, onPress, tone = DIM }: { label: string; onPress: () => void; tone?: string }) {
  return (
    <Pressable onPress={onPress} style={({ pressed: p }) => [st.btn, { borderColor: tone }, p && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={[st.btnT, { color: tone === DIM ? INK : tone }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B111E', paddingTop: 36 },
  head: { paddingHorizontal: 18, paddingBottom: 6 },
  h: { color: INK, fontFamily: F.head, fontSize: 18, letterSpacing: 1.5 },
  sub: { color: DIM, fontFamily: F.label, fontSize: 12, marginTop: 2 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  gear: { width: '23%', flexGrow: 1, minHeight: 72, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 1, borderColor: 'rgba(148,163,184,0.25)', backgroundColor: 'rgba(15,23,42,0.6)' },
  gearK: { color: INK, fontFamily: F.head, fontSize: 28 },
  stepP: { fontFamily: F.mono, fontSize: 10, marginTop: 2 },
  state: { fontFamily: F.label, fontSize: 13, letterSpacing: 2, marginTop: 22 },
  big: { color: INK, fontFamily: F.head, fontSize: 64, marginTop: 4 },
  meta: { color: DIM, fontFamily: F.mono, fontSize: 12 },
  bar: { height: 10, borderRadius: 5, backgroundColor: 'rgba(148,163,184,0.2)', marginTop: 12, overflow: 'hidden' },
  barFill: { height: 10, backgroundColor: AMBER },
  msg: { color: '#B9C3D6', fontFamily: F.label, fontSize: 15, lineHeight: 21, marginTop: 14 },
  issue: { color: AMBER, fontFamily: F.label, fontSize: 13, marginTop: 6 },
  kept: { color: DIM, fontFamily: F.label, fontSize: 12, marginTop: 12 },
  btn: { borderWidth: 1, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  btnT: { fontFamily: F.head, fontSize: 15, letterSpacing: 1.5 },
});
