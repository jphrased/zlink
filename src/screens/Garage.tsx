import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Button, Chips, SectionTitle } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { fmt } from '../ui/units';
import { ConnectKind, engine } from '../telemetry/engine';
import { setSettings, useSettings } from '../telemetry/settings';
import { FoundDevice, requestBlePermissions, scan } from '../obd/ble';
import { bondedDevices, ClassicDevice, classicPermissions } from '../obd/classic';
import { useEngine } from './useEngine';
import { AdvancedSection, AiSection, BaselineSection, DataSection, ModsSection } from './GarageAdvanced';

const TIRES = [
  { label: 'Performance 275/35R19 (2.12 m)', circ: 2.12 },
  { label: 'Wider 285/35R19 (2.14 m)', circ: 2.14 },
  { label: 'Sport 245/45R18 (2.10 m)', circ: 2.1 },
];

export function Garage({ onConnected }: { onConnected: () => void }) {
  const st = useEngine();
  const set = useSettings();
  const g = useS();
  const [devices, setDevices] = useState<FoundDevice[]>([]);
  const [paired, setPaired] = useState<ClassicDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [err, setErr] = useState('');
  const [calibrating, setCalibrating] = useState(false);
  const stopScan = useRef<() => void>(() => {});
  useEffect(() => () => stopScan.current(), []);

  const startScan = async () => {
    setErr('');
    if (Platform.OS === 'android' && (await classicPermissions())) setPaired(await bondedDevices().catch(() => []));
    if (!(await requestBlePermissions())) { setErr('Bluetooth and location permissions are needed to find the adapter.'); return; }
    setDevices([]);
    setScanning(true);
    try {
      stopScan.current = scan((dev) => setDevices((ds) => [...ds, dev].sort((a, b) => Number(b.likelyObd) - Number(a.likelyObd) || (b.rssi ?? -999) - (a.rssi ?? -999))));
    } catch (e: any) { setErr(e?.message ?? 'Scan failed. Is Bluetooth on?'); }
    setTimeout(() => setScanning(false), 8000);
  };
  const connect = async (k: ConnectKind) => {
    stopScan.current();
    setScanning(false);
    await engine.connect(k);
    if (engine.state.status === 'live') onConnected();
  };
  const calibrate = async () => { setCalibrating(true); await engine.calibrateImu(); setCalibrating(false); };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
      <Text style={g.h1}>Garage</Text>
      <Text style={g.p}>Plug the adapter into the OBD-II port under the dash, left of the steering column, and turn the ignition on. An OBDLink MX+ (Bluetooth Classic) must be paired in Android's Bluetooth settings first. Bluetooth LE adapters like the OBDLink CX show up in the scan.</Text>

      {st.status === 'live' ? (
        <View style={g.card}>
          <Text style={g.cardTitle}>Connected to {st.source}</Text>
          <Text style={g.p}>{st.supported.length} parameters · {st.adapter} · {st.hz.toFixed(0)} Hz · {st.message}</Text>
          <Button title={calibrating ? 'HOLD STILL…' : 'CALIBRATE / ZERO G-SENSOR'} kind="ghost" onPress={calibrate} style={{ marginTop: 6 }} />
          <Text style={g.small}>Do this once the phone is mounted, while parked. Then G-sensor learns which way is forward as you drive ({Math.round(st.imuLearned * 100)}% learned).</Text>
          <Button title="DISCONNECT" kind="ghost" onPress={() => engine.disconnect()} style={{ marginTop: 10 }} />
        </View>
      ) : (
        <>
          <Button title={scanning ? 'SCANNING…' : 'FIND ADAPTER'} onPress={startScan} style={{ marginTop: 6 }} />
          <Button title="TRY DEMO DRIVE (NO CAR NEEDED)" kind="ghost" onPress={() => connect('sim')} style={{ marginTop: 10 }} />
          {st.status === 'connecting' && (
            <View style={[g.card, { flexDirection: 'row', gap: 10, alignItems: 'center' }]}>
              <ActivityIndicator color={C.accent} /><Text style={g.cardTitle}>{st.message}</Text>
            </View>
          )}
          {!!(err || (st.status === 'error' && st.message)) && <Text style={g.err}>{err || st.message}</Text>}
          {paired.length > 0 && <SectionTitle>PAIRED (BLUETOOTH CLASSIC)</SectionTitle>}
          {paired.map((dev) => (
            <Pressable key={dev.id} onPress={() => connect({ classic: dev.id })} style={({ pressed }) => [g.device, pressed && { opacity: 0.6 }]}>
              <View style={{ flex: 1 }}><Text style={g.devName}>{dev.name}</Text><Text style={g.devSub}>{dev.id}</Text></View>
              <Text style={{ color: C.accent, fontFamily: F.label }}>CONNECT</Text>
            </Pressable>
          ))}
          {devices.length > 0 && <SectionTitle>NEARBY (BLUETOOTH LE)</SectionTitle>}
          {devices.map((dev) => (
            <Pressable key={dev.id} onPress={() => connect({ ble: dev.id })} style={({ pressed }) => [g.device, pressed && { opacity: 0.6 }]}>
              <View style={{ flex: 1 }}>
                <Text style={g.devName}>{dev.name}</Text>
                <Text style={g.devSub}>{dev.likelyObd ? 'Looks like an OBD adapter' : 'Unknown device'} · {dev.rssi ?? '?'} dBm</Text>
              </View>
              <Text style={{ color: C.accent, fontFamily: F.label }}>CONNECT</Text>
            </Pressable>
          ))}
        </>
      )}

      <SectionTitle>CAR</SectionTitle>
      <View style={g.card}>
        <Row label="Transmission"><Chips value={set.transmission} options={[{ key: 'MT', label: '6MT' }, { key: 'AT', label: '9AT' }]} onChange={(x) => setSettings({ transmission: x })} /></Row>
        <Text style={g.rowLabel}>Tires (for gear calculation)</Text>
        <View style={{ gap: 6, marginTop: 6 }}>
          {TIRES.map((t) => (
            <Button key={t.label} small title={t.label} kind={Math.abs(set.tireCircM - t.circ) < 0.005 ? 'primary' : 'ghost'} onPress={() => setSettings({ tireCircM: t.circ })} />
          ))}
        </View>
      </View>

      <SectionTitle>DISPLAY & RECORDING</SectionTitle>
      <View style={g.card}>
        <Row label="Units"><Chips value={set.units} options={[{ key: 'imperial', label: 'mph · °F' }, { key: 'metric', label: 'km/h · °C' }]} onChange={(x) => setSettings({ units: x })} /></Row>
        <Row label="Theme"><Chips value={set.theme} options={[{ key: 'night', label: 'Night' }, { key: 'day', label: 'Day' }]} onChange={(x) => setSettings({ theme: x })} /></Row>
        <Row label="Auto-record trips (starts above 400 RPM, saves 15 s after engine off)">
          <Switch value={set.autoRecord} onValueChange={(x) => setSettings({ autoRecord: x })} trackColor={{ true: C.accent }} />
        </Row>
        <Row label="Flip left/right G (if turns show backwards)">
          <Switch value={set.flipLateral} onValueChange={(x) => setSettings({ flipLateral: x })} trackColor={{ true: C.accent }} />
        </Row>
      </View>

      <SectionTitle>WARNING THRESHOLDS</SectionTitle>
      <View style={g.card}>
        <Stepper label="Oil warm above" c={set.oilWarmC} onChange={(c) => setSettings({ oilWarmC: c })} />
        <Stepper label="Oil hot above" c={set.oilHotC} onChange={(c) => setSettings({ oilHotC: c })} />
        <Stepper label="Coolant hot above" c={set.coolantHotC} onChange={(c) => setSettings({ coolantHotC: c })} />
        <Stepper label="Charge air heat soak above" c={set.catHotC} onChange={(c) => setSettings({ catHotC: c })} />
      </View>
      <Text style={g.small}>These are starting points, not Nissan figures. Adjust once you've seen your car's normal temperatures.</Text>
      <AiSection />
      <ModsSection />
      <BaselineSection />
      <DataSection />
      <AdvancedSection />
    </ScrollView>
  );
}

function Stepper({ label, c, onChange }: { label: string; c: number; onChange: (c: number) => void }) {
  const u = useSettings().units;
  const g = useS();
  return (
    <Row label={label}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Button small kind="ghost" title="−" onPress={() => onChange(c - 1)} />
        <Text style={g.stepVal}>{fmt.temp(c, u).toFixed(0)}{fmt.tempUnit(u)}</Text>
        <Button small kind="ghost" title="+" onPress={() => onChange(c + 1)} />
      </View>
    </Row>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const g = useS();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, gap: 10 }}>
      <Text style={[g.rowLabel, { flex: 1 }]}>{label}</Text>
      {children}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  h1: { color: C.text, fontSize: 26, fontFamily: F.head, letterSpacing: 2, marginBottom: 6 },
  p: { color: C.dim, fontSize: 14, lineHeight: 20, marginBottom: 10 },
  card: { backgroundColor: C.panel, borderRadius: 14, borderTopColor: 'rgba(255,255,255,0.14)', padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  cardTitle: { color: C.text, fontSize: 16, fontFamily: F.label, marginBottom: 4 },
  err: { color: C.hot, marginTop: 12, fontSize: 14 },
  device: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.panel, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: C.line, marginBottom: 8 },
  devName: { color: C.text, fontFamily: F.label, fontSize: 15 },
  devSub: { color: C.dim, fontSize: 12, marginTop: 2 },
  small: { color: C.faint, fontSize: 12, marginTop: 8 },
  rowLabel: { color: C.text, fontSize: 14 },
  stepVal: { color: C.text, fontFamily: F.mono, minWidth: 54, textAlign: 'center', fontVariant: ['tabular-nums'] },
}));
