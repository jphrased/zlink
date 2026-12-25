/**
 * Garage: watch shift-buzz presets (+ parked Test on Watch), shifter calibration, Coach buzz routing, and the
 * optional ArcGIS token for the newer Esri satellite tiles (satellite works without one) in Trip Replay.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Chips, SectionTitle } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { setSettings, useSettings } from '../telemetry/settings';
import { engine } from '../telemetry/engine';
import { HapticPreset, sendHapticPreset, testWatchHaptics } from '../wear/watchBridge';
import { CalibWizard } from './CalibWizard';
import { getMapToken, setMapToken } from '../map/mapToken';

const PRESETS: { key: HapticPreset; label: string; detail: string }[] = [
  { key: 'standard', label: 'STANDARD', detail: 'Get Ready: two short taps. Shift Now: one firm 220 ms pulse.' },
  { key: 'strong', label: 'STRONG', detail: 'Get Ready: two full-strength taps (120 ms). Shift Now: one long 350 ms pulse at full strength.' },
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

export function MapsSection() {
  const g = useS();
  const [token, setToken] = useState('');
  const [saved, setSaved] = useState<boolean | null>(null);
  useEffect(() => { getMapToken().then((t) => setSaved(!!t)).catch(() => setSaved(false)); }, []);
  return (
    <>
      <SectionTitle>MAPS</SectionTitle>
      <View style={g.card}>
        <Text style={g.label}>Satellite imagery (optional)</Text>
        <Text style={g.hint}>Trip Replay uses a free dark street map (OpenFreeMap, OpenStreetMap data) with no key. Satellite uses Esri World Imagery and also works with no key. Optional: paste an ArcGIS access token (free ArcGIS Location Platform account, "Basemap styles / static tiles" privilege) to use Esri's newer tile service instead. Kept in encrypted storage and sent only to Esri.</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <TextInput style={g.input} value={token} onChangeText={setToken} placeholder={saved ? 'token saved (paste to replace)' : 'ArcGIS access token'} placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} secureTextEntry />
          <Button small title="SAVE" onPress={async () => { await setMapToken(token); setSaved(!!token.trim()); setToken(''); }} />
        </View>
        {saved && <Button small kind="ghost" title="REMOVE TOKEN" style={{ marginTop: 6 }} onPress={async () => { await setMapToken(null); setSaved(false); }} />}
      </View>
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  label: { color: C.text, fontFamily: F.label, fontSize: 13, letterSpacing: 0.5, marginBottom: 6 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
  input: { flex: 1, color: C.text, fontFamily: F.mono, fontSize: 13, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
}));
