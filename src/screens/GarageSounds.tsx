import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { previewSound, prepareSounds, PROFILE_SOUNDS, SoundKind, SoundProfile } from '../audio/sounds';
import { Settings, setSettings, useSettings } from '../telemetry/settings';
import { Chips, SectionTitle } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';

const PROFILES: { key: SoundProfile; label: string; text: string }[] = [
  { key: 'signature', label: 'Signature', text: 'All ZLink sounds while parked. Quiet while you drive.' },
  { key: 'minimal', label: 'Minimal', text: 'Only startup, connected and drive finished.' },
  { key: 'motorsport', label: 'Motorsport', text: 'All ZLink sounds while parked, plus a short pulse after each upshift while you drive.' },
  { key: 'silent', label: 'Off', text: 'No ZLink sounds, and the intro video plays muted.' },
];
const NAMES: { key: SoundKind; label: string }[] = [
  { key: 'ignition', label: 'Startup' }, { key: 'handshake', label: 'Connected' }, { key: 'precision', label: 'Tap' }, { key: 'selector', label: 'Mode change' },
  { key: 'resolution', label: 'Drive finished' }, { key: 'reveal', label: 'Showroom' }, { key: 'detent', label: 'Scrub click' }, { key: 'shift', label: 'Shift' },
];

/** Garage → Driving & Coach → Sounds */
export function SoundSection() {
  const set = useSettings();
  const g = useS();
  const [note, setNote] = useState('');
  const save = (p: Partial<Settings>) => { setSettings(p); prepareSounds(); };
  const play = (k: SoundKind) => {
    const r = previewSound(k);
    setNote(r === 'silent' ? 'Your phone is on silent or vibrate, or in a call, so ZLink stays quiet.' : r === 'moving' ? 'Previews play once you are parked.' : r === 'unavailable' ? 'Not ready yet. Tap again in a moment.' : '');
  };
  const on = NAMES.filter((n) => PROFILE_SOUNDS[set.soundProfile].includes(n.key));
  return (
    <>
      <SectionTitle>SOUNDS</SectionTitle>
      <View style={g.card}>
        <Chips value={set.soundProfile} options={PROFILES} onChange={(x) => save({ soundProfile: x })} />
        <Text style={g.hint}>{PROFILES.find((p) => p.key === set.soundProfile)!.text}</Text>
        {on.length > 0 && (
          <>
            <Text style={g.label}>Volume, on top of your media volume</Text>
            <Chips value={set.soundVolume} options={[{ key: 'low', label: 'Low' }, { key: 'medium', label: 'Medium' }, { key: 'full', label: 'Full' }]} onChange={(x) => save({ soundVolume: x })} />
            <Text style={g.label}>Tap to listen</Text>
            <Chips compact value={'' as SoundKind} options={on} onChange={play} />
            {!!note && <Text style={[g.hint, { color: C.warn }]}>{note}</Text>}
            <Text style={g.hint}>Music keeps playing. Nothing plays on silent, on vibrate or during a call. Clicks are skipped on Bluetooth because they would land late. Coach cues and engine alerts are separate and stay as they are.</Text>
          </>
        )}
      </View>
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderTopColor: C.highlight, borderWidth: 1, borderColor: C.line, padding: 14, gap: 10, marginTop: 10 },
  label: { color: C.text, fontFamily: F.label, fontSize: 13, marginTop: 4 },
  hint: { color: C.dim, fontSize: 12, lineHeight: 17 },
}));
