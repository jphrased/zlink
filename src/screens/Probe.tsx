/**
 * Device probe screen for CI (scripts/webview-probe.sh), never reached from the app's UI. The emulator job opens it
 * with an explicit intent that carries a zlinkprobe:// URL, then screenshots it and reads logcat:
 *  - top: the offline 3D twin (same native view as Live/Cockpit) fed one fixed test packet
 *  - bottom: the Trip Replay map (MapLibre WebView) on a synthetic loop, with every page message logged as
 *    "ZLINKPROBE map <type> <msg>" so a blank or broken map shows up as text, not a guess.
 * The packet is a test pattern for the probe only, clearly labelled; it is never shown with real drive data.
 */
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { viewerPacket } from '@core/viewer';
import type { Sample } from '../telemetry/types';
import { ReplayMap } from './ReplayMap';
import { TwinView, twinAvailable } from './DigitalTwin';

export const PROBE_SCHEME = 'zlinkprobe:';

function loop(): Sample[] {
  const out: Sample[] = [];
  const t0 = Date.UTC(2026, 11, 13, 20, 0, 0);
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    out.push({
      t: t0 + i * 1000, lat: 34.05 + 0.006 * Math.sin(a), lon: -118.24 + 0.008 * Math.cos(a), alt: null,
      heading: ((90 - (a * 180) / Math.PI) + 360) % 360, speed: 60, rpm: 2500, throttle: 20, boost: 0, gear: 3,
      gLat: 0.2, gLon: 0, gTot: 0.2, intensity: 0.3, v: { speed: 60, rpm: 2500 },
    });
  }
  return out;
}

export function Probe({ url }: { url: string }) {
  const samples = useMemo(loop, []);
  const [log, setLog] = useState<string[]>([]);
  const packet = useMemo(() => JSON.stringify({ ...viewerPacket(samples[0]), rpm: 3400, gear: 3, speedMph: 45 }), [samples]);
  const note = (line: string) => { console.warn(`ZLINKPROBE ${line}`); setLog((l) => [...l.slice(-5), line]); };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: '#07090C' }} contentContainerStyle={{ padding: 10, paddingTop: 40 }}>
      <Text style={p.h}>ZLINK DEVICE PROBE · TEST PATTERN · {url}</Text>
      <Text style={p.k}>3D twin {twinAvailable ? '(native view registered)' : '(NOT AVAILABLE on this build)'}</Text>
      <View style={[p.box, { height: 260 }]}>{twinAvailable && <TwinView packet={packet} />}</View>
      <Text style={p.k}>Trip Replay map</Text>
      <ReplayMap samples={samples} cursor={null} heatMode="speed" pins={[]} corners={[]} onPin={() => undefined}
        onEvent={(m) => note(`map ${m.type}${m.msg ? ` ${m.msg}` : ''}`)} boxStyle={{ marginHorizontal: 0 }} />
      {log.map((l, i) => <Text key={i} style={p.log}>{l}</Text>)}
    </ScrollView>
  );
}

const p = StyleSheet.create({
  h: { color: '#F5C400', fontSize: 11, fontWeight: '700' },
  k: { color: '#9aa4b0', fontSize: 11, marginTop: 10 },
  box: { marginTop: 6, borderWidth: 1, borderColor: '#222', borderRadius: 10, overflow: 'hidden' },
  log: { color: '#cfd6de', fontSize: 10, fontFamily: 'monospace' },
});
