import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Button, SectionTitle } from '../ui/components';
import { C } from '../ui/theme';
import { setUnits, useUnits } from '../ui/units';
import { engine } from '../telemetry/engine';
import { FoundDevice, requestBlePermissions, scan } from '../obd/ble';
import { useEngine } from './useEngine';

export function Garage({ onConnected }: { onConnected: () => void }) {
  const st = useEngine();
  const u = useUnits();
  const [devices, setDevices] = useState<FoundDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [err, setErr] = useState('');
  const [flip, setFlip] = useState(engine.flipLateral);
  const [auto, setAuto] = useState(engine.autoRecord);
  const stopScan = useRef<() => void>(() => {});
  useEffect(() => () => stopScan.current(), []);

  const startScan = async () => {
    setErr('');
    if (!(await requestBlePermissions())) { setErr('Bluetooth and location permissions are needed to find the adapter.'); return; }
    setDevices([]);
    setScanning(true);
    try {
      stopScan.current = scan((dev) => setDevices((ds) => [...ds, dev].sort((a, b) => Number(b.likelyObd) - Number(a.likelyObd) || (b.rssi ?? -999) - (a.rssi ?? -999))));
    } catch (e: any) { setErr(e?.message ?? 'Scan failed. Is Bluetooth on?'); }
    setTimeout(() => setScanning(false), 8000);
  };
  const connect = async (k: 'sim' | { bleId: string }) => {
    stopScan.current();
    setScanning(false);
    await engine.connect(k);
    if (engine.state.status === 'live') onConnected();
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
      <Text style={g.h1}>Garage</Text>
      <Text style={g.p}>Plug a Bluetooth LE OBD-II adapter into the port under the dash (left of the steering column), turn the ignition on, then scan.</Text>

      {st.status === 'live' ? (
        <View style={g.card}>
          <Text style={g.cardTitle}>Connected to {st.source}</Text>
          <Text style={g.p}>{st.supported.length} live parameters available · {st.message}</Text>
          <Button title="DISCONNECT" kind="ghost" onPress={() => engine.disconnect()} style={{ marginTop: 10 }} />
        </View>
      ) : (
        <>
          <Button title={scanning ? 'SCANNING…' : 'SCAN FOR ADAPTER'} onPress={startScan} style={{ marginTop: 6 }} />
          <Button title="TRY DEMO DRIVE (NO CAR NEEDED)" kind="ghost" onPress={() => connect('sim')} style={{ marginTop: 10 }} />
          {st.status === 'connecting' && (
            <View style={[g.card, { flexDirection: 'row', gap: 10, alignItems: 'center' }]}>
              <ActivityIndicator color={C.accent} /><Text style={g.cardTitle}>{st.message}</Text>
            </View>
          )}
          {!!(err || (st.status === 'error' && st.message)) && <Text style={g.err}>{err || st.message}</Text>}
          {devices.length > 0 && <SectionTitle>NEARBY DEVICES</SectionTitle>}
          {devices.map((dev) => (
            <Pressable key={dev.id} onPress={() => connect({ bleId: dev.id })} style={({ pressed }) => [g.device, pressed && { opacity: 0.6 }]}>
              <View style={{ flex: 1 }}>
                <Text style={g.devName}>{dev.name}</Text>
                <Text style={g.devSub}>{dev.likelyObd ? 'Looks like an OBD adapter' : 'Unknown device'} · {dev.rssi ?? '?'} dBm</Text>
              </View>
              <Text style={{ color: C.accent, fontWeight: '800' }}>CONNECT</Text>
            </Pressable>
          ))}
        </>
      )}

      <SectionTitle>SETTINGS</SectionTitle>
      <View style={g.card}>
        <Row label="Units">
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Button small title="MPH / °F" kind={u === 'imperial' ? 'primary' : 'ghost'} onPress={() => setUnits('imperial')} />
            <Button small title="KM/H / °C" kind={u === 'metric' ? 'primary' : 'ghost'} onPress={() => setUnits('metric')} />
          </View>
        </Row>
        <Row label="Auto-record trips when moving">
          <Switch value={auto} onValueChange={(x) => { setAuto(x); engine.autoRecord = x; }} trackColor={{ true: C.accent }} />
        </Row>
        <Row label="Flip left/right G (if turns show backwards)">
          <Switch value={flip} onValueChange={(x) => { setFlip(x); engine.flipLateral = x; }} trackColor={{ true: C.accent }} />
        </Row>
      </View>
      <Text style={g.small}>For G-force, mount the phone so it doesn't slide around. Any angle works.</Text>
    </ScrollView>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, gap: 10 }}>
      <Text style={{ color: C.text, flex: 1, fontSize: 14 }}>{label}</Text>
      {children}
    </View>
  );
}

const g = StyleSheet.create({
  h1: { color: C.text, fontSize: 30, fontWeight: '900', marginBottom: 6 },
  p: { color: C.dim, fontSize: 14, lineHeight: 20, marginBottom: 10 },
  card: { backgroundColor: C.panel, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  cardTitle: { color: C.text, fontSize: 16, fontWeight: '700', marginBottom: 4 },
  err: { color: C.hot, marginTop: 12, fontSize: 14 },
  device: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.panel, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: C.line, marginBottom: 8 },
  devName: { color: C.text, fontWeight: '700', fontSize: 15 },
  devSub: { color: C.dim, fontSize: 12, marginTop: 2 },
  small: { color: C.faint, fontSize: 12, marginTop: 10 },
});
