import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { engine } from '../telemetry/engine';
import { recordingNotice } from '../telemetry/tripRecorder';
import { useEngineSel } from './useEngine';

/** Slim banner above every tab when a trip can't be started, saved or finished. Says what is wrong and offers Retry. */
export function RecordingBanner() {
  const rec = useEngineSel((e) => e.rec, 500);
  const n = recordingNotice(rec);
  const g = useS();
  if (!n) return null;
  const tone = n.level === 'crit' ? C.hot : C.accent;
  return (
    <View style={[g.banner, { borderBottomColor: tone }]} accessibilityRole="alert">
      <View style={{ flex: 1 }}>
        <Text style={[g.title, { color: tone }]}>{n.title}</Text>
        <Text style={g.text} numberOfLines={3}>{n.text}</Text>
      </View>
      {n.action && (n.action !== 'retryStart' || engine.state.status === 'live') && <Button small title="RETRY" onPress={() => { if (n.action === 'retryStart' && engine.state.status === 'live') void engine.startTrip(); else engine.rec.retry(); }} />}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: C.panel, borderBottomWidth: 1 },
  title: { fontFamily: F.label, fontSize: 12, letterSpacing: 1 },
  text: { color: C.dim, fontSize: 12, marginTop: 2 },
}));
