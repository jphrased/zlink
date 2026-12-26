/**
 * Garage: watch shift-buzz presets (+ parked Test on Watch), shifter calibration and Coach buzz routing.
 */
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Chips } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { setSettings, useSettings } from '../telemetry/settings';
import { engine } from '../telemetry/engine';
import { HapticPreset, sendHapticPreset, testWatchHaptics } from '../wear/watchBridge';
import { CalibWizard } from './CalibWizard';

const PRESETS: { key: HapticPreset; label: string; detail: string }[] = [
  { key: 'standard', label: 'STANDARD', detail: 'Get Ready: two short taps. Shift Now: one firm 300 ms pulse.' },
  { key: 'strong', label: 'STRONG', detail: 'Get Ready: two full-strength taps (120 ms). Shift Now: one long 450 ms pulse at full strength.' },
  { key: 'triple', label: 'TRIPLE', detail: 'Strong Get Ready, then Shift Now as three pulses (220 / 220 / 300 ms).' },
];
const BUZZ = [{ key: 'watch' as const, label: 'WATCH' }, { key: 'phone' as const, label: 'PHONE' }, { key: 'both' as const, label: 'BOTH' }];

/** Parked = not live, or live under 3 km/h. */
const parked = () => { const s = engine.getSnapshot(); return s.status !== 'live' || (s.sample?.speed ?? 0) <= 3; };

export function WatchHapticsCard() {
  const set = useSettings();
  const g = useS();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pick = (p: HapticPreset) => { setSettings({ watchHaptic: p }); sendHapticPreset(p); };
  const gp = set.gateProfile;
  const [wizard, setWizard] = useState(false);
  return (
    <View style={g.card}>
      <Text style={g.label}>Shift buzz on the watch</Text>
      <Chips value={set.watchHaptic} options={PRESETS.map((p) => ({ key: p.key, label: p.label }))} onChange={pick} />
      <Text style={g.hint}>{PRESETS.find((p) => p.key === set.watchHaptic)?.detail} Shift cues always play at full strength; the watch falls back to plain on/off pulses if it has no amplitude control.</Text>
      <Button small kind="ghost" title="TEST ON WATCH (PARKED)" style={{ marginTop: 8 }} onPress={async () => {
        if (!parked()) { setMsg({ ok: false, text: 'Only while parked: stop the car first.' }); return; }
        sendHapticPreset(set.watchHaptic);
        const r = await testWatchHaptics(set.watchHaptic);
        setMsg({ ok: r.ok, text: r.msg });
      }} />

      <Text style={[g.label, { marginTop: 14 }]}>Shift buzz from the Coach tab</Text>
      <Chips value={set.shiftHaptics} options={BUZZ} onChange={(x) => setSettings({ shiftHaptics: x })} />
      <Text style={g.hint}>Phone buzz plays only while the Coach tab is open. Every output uses the same shift event, and each cue plays once.</Text>

      <Text style={[g.label, { marginTop: 14 }]}>Shifter calibration</Text>
      <Text style={g.hint}>{gp ? `Calibrated ${new Date(gp.at).toLocaleDateString()} · ${Object.keys(gp.gates).length} positions${gp.confidence != null ? ` · confidence ${Math.round(gp.confidence)}%` : ''}. A wrist throw now has to agree with the rpm/speed gear before a gear change is shown early.` : 'Not calibrated. Park, put the lever in a gear, then tap that gear on this phone while the watch records your hand.'}</Text>
      <Button small kind="ghost" title="CALIBRATE FROM THIS PHONE" style={{ marginTop: 6 }} onPress={() => {
        if (!parked()) { setMsg({ ok: false, text: 'Calibrate while parked, engine off or idling.' }); return; }
        setWizard(true);
      }} />
      <CalibWizard visible={wizard} onClose={() => setWizard(false)} />
      {msg && <Text style={[g.hint, { color: msg.ok ? C.text : C.hot }]}>{msg.text}</Text>}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  label: { color: C.text, fontFamily: F.label, fontSize: 13, letterSpacing: 0.5, marginBottom: 6 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
}));
