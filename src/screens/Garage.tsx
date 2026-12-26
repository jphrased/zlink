import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Button, Chips, ScreenHeader, SectionTitle, StatPill } from '../ui/components';
import { listMods } from '../db/trips';
import Svg, { Path } from 'react-native-svg';
import { C, F, RADIUS, themed } from '../ui/theme';
import { fmt } from '../ui/units';
import { autoConnect, ConnectKind, engine } from '../telemetry/engine';
import { autoConnectText } from '../telemetry/autoConnect';
import { activeShiftPoints, type ShiftMode, type ShiftTable } from '../../packages/telemetry-core/src/shiftPoints';
import { useShiftCalib } from '../telemetry/shiftCalib';
import { concreteMode, setSettings, useSettings } from '../telemetry/settings';
import { FoundDevice, requestBlePermissions, scan } from '../obd/ble';
import { bondedDevices, ClassicDevice, classicPermissions } from '../obd/classic';
import { useEngineSel } from './useEngine';
import { AiSection, BaselineSection, CarSection, DataSection, DriveSyncCard, ModsSection, PhoneCueSection, ShiftConfigSection, useVehicleSettings, VehicleSensorSection, WatchConnectionSection, WeatherSection } from './GarageAdvanced';
import { EngineHealthCard } from './EngineHealth';
import { UpdatesSection } from './Updates';
import { SoundSection } from './GarageSounds';
import { ObdCautionCard, ReliabilitySection, ServicePlanner, TireSection } from './GarageReady';
import { syncStatus, SyncBadge } from '../sync/driveSync';
import { useWatchLink } from './LiveViews';
import { DriveEffectsToggle } from './DriveView';
import { MapsSection, WatchHapticsCard } from './GarageWatch';

export type GaragePage = 'home' | 'connections' | 'vehicle' | 'driving' | 'advanced';
const SECTIONS: { key: Exclude<GaragePage, 'home'>; title: string; subtitle: string }[] = [
  { key: 'connections', title: 'Connections', subtitle: 'OBD adapter · Watch · Drive · car Bluetooth' },
  { key: 'vehicle', title: 'My Vehicle', subtitle: 'Maintenance · Tires · Mods · Baseline' },
  { key: 'driving', title: 'Driving & Coach', subtitle: 'Shift targets · Warnings · Haptics · Sounds · Display' },
  { key: 'advanced', title: 'Advanced & Privacy', subtitle: 'Permissions · AI · Maps · Backups · Updates' },
];
export function Garage({ onConnected, initialPage = 'home' }: { onConnected: () => void; initialPage?: GaragePage }) {
  const st = useEngineSel((e) => ({ status: e.status, reconnecting: e.reconnecting, source: e.source, adapter: e.adapter, hz: e.hz, message: e.message, supported: e.supported, imuLearned: e.imuLearned, autoConnect: e.autoConnect }));
  const set = useSettings();
  const show = useVehicleSettings();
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
    autoConnect.manualConnect(); // a hand-picked adapter clears a Disconnect hold
    await engine.connect(k);
    if (engine.state.status === 'live') onConnected();
  };
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [page, setPage] = useState<GaragePage>(initialPage);
  const go = (next: GaragePage) => setPage(next);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [page]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (page === 'home') return false;
      setPage('home'); return true;
    });
    return () => sub.remove();
  }, [page]);
  const calibrate = async () => { setCalibrating(true); await engine.calibrateImu(); setCalibrating(false); };

  return (
    <ScrollView ref={scroll} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
      <ScreenHeader title={page === 'home' ? 'GARAGE' : SECTIONS.find((x) => x.key === page)!.title.toUpperCase()} />
      {page !== 'home' && <Pressable accessibilityRole="button" onPress={() => go('home')} style={{ paddingVertical: 12 }}><Text style={{ color: C.accent, fontFamily: F.head }}>‹ GARAGE</Text></Pressable>}
      {page === 'home' && <>
        <VehicleCard />
        <EngineHealthCard />
        <GarageMenu st={st} go={go} />
      </>}
      {page === 'connections' && <>
      <SectionTitle>OBD ADAPTER</SectionTitle>
      {st.status !== 'live' && <Text style={[g.p, { marginTop: 12 }]}>Plug the adapter into the OBD-II port and turn the ignition on. Pair Bluetooth Classic adapters (like OBDLink MX+) in Android settings first; Bluetooth LE adapters appear in the scan.</Text>}
      {st.status === 'live' ? (
        <View style={g.card}>
          <Text style={g.cardTitle}>{st.reconnecting ? "Reconnecting…" : engine.connectKind === "sim" ? "DEMO · SIMULATED" : engine.connectKind === "phone" ? "Phone sensors only" : "Connected to " + st.source}</Text>
          <Text style={g.p}>{st.reconnecting ? "Waiting for fresh readings" : `${st.supported.length} parameters · ${st.adapter} · ${st.hz.toFixed(0)} Hz · ${st.message}`}</Text>
          <Button title={calibrating ? 'HOLD STILL…' : 'CALIBRATE / ZERO G-SENSOR'} kind="ghost" onPress={calibrate} style={{ marginTop: 6 }} />
          <Text style={g.small}>Do this once the phone is mounted, while parked. The G on screen comes from the car's speed and the phone's gyro; this sensor times launches, and shifts in phone-only drives. It learns which way is forward as you drive ({Math.round(st.imuLearned * 100)}% learned).</Text>
          <Button title="DISCONNECT" kind="ghost" onPress={() => engine.userDisconnect()} style={{ marginTop: 10 }} />
          <Text style={g.small}>Disconnect pauses auto-connect until you connect again.</Text>
        </View>
      ) : (
        <>
          <ObdCautionCard />
          {set.lastAdapter && (
            <View style={g.card}>
              <Text style={g.cardTitle}>SAVED ADAPTER · {'ble' in set.lastAdapter ? 'Bluetooth LE' : 'Bluetooth Classic'} {'ble' in set.lastAdapter ? set.lastAdapter.ble : set.lastAdapter.classic}</Text>
              <Text style={g.p}>{autoConnectText(st.autoConnect, 'the saved adapter', Date.now()) ?? (set.linkMode === 'auto' ? 'ZLink connects to it by itself while the app is open and the car is on.' : 'Link mode is Manual: tap Reconnect to try it now.')}</Text>
              <Button title={st.autoConnect.phase === 'trying' ? 'CONNECTING…' : 'RECONNECT'} onPress={() => autoConnect.kick('manual')} style={{ marginTop: 8 }} />
            </View>
          )}
          <Button title={scanning ? 'SCANNING…' : set.lastAdapter ? 'CHANGE ADAPTER (SCAN)' : 'FIND ADAPTER'} onPress={startScan} style={{ marginTop: 6 }} />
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

      <WatchConnectionSection />
      <SectionTitle>GOOGLE DRIVE</SectionTitle>
      <DriveSyncCard />
      <CarSection />
      </>}
      {page === 'vehicle' && <>
      <SectionTitle>CAR</SectionTitle>
      <View style={g.card}>
        <Row label="Transmission"><Chips value={set.transmission} options={[{ key: 'MT', label: '6MT' }, { key: 'AT', label: '9AT' }]} onChange={(x) => setSettings({ transmission: x })} /></Row>
      </View>
      <TireSection />

      <ServicePlanner />
      <ModsSection />
      <BaselineSection />
      <VehicleSensorSection />
      </>}
      {page === 'driving' && <>
      <SectionTitle>DISPLAY & RECORDING</SectionTitle>
      <View style={g.card}>
        <Row label="Units"><Chips value={set.units} options={[{ key: 'imperial', label: 'mph · °F' }, { key: 'metric', label: 'km/h · °C' }]} onChange={(x) => setSettings({ units: x })} /></Row>
        <Row label="Theme"><Chips value={set.theme} options={[{ key: 'night', label: 'Night' }, { key: 'day', label: 'Day' }]} onChange={(x) => setSettings({ theme: x })} /></Row>
        <Row label="Live effects around the 3D car"><Switch value={set.carFx} onValueChange={(x) => setSettings({ carFx: x })} trackColor={{ true: C.accent }} /></Row>
        <Row label="Switch to Drive when moving"><Switch value={set.liveFollowMotion} onValueChange={(x) => setSettings({ liveFollowMotion: x })} trackColor={{ true: C.accent }} /></Row>
        <DriveEffectsToggle />
        <Row label="Show Driver DNA (card under Last Drive)"><Switch value={set.driverDna} onValueChange={(x) => setSettings({ driverDna: x })} trackColor={{ true: C.accent }} /></Row>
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
        {show.chargeLimit && <Stepper label="Charge air heat soak above" c={set.catHotC} onChange={(c) => setSettings({ catHotC: c })} />}
      </View>
      <Text style={g.small}>These are starting points, not Nissan figures. Adjust once you've seen your car's normal temperatures.</Text>
      <ShiftConfigSection />
      <PhoneCueSection />
      <SoundSection />
      <WatchHapticsCard />
      </>}
      {page === 'advanced' && <>
        <ReliabilitySection />
        <AiSection />
        <WeatherSection />
        <MapsSection />
        <DataSection />
        <UpdatesSection />
      </>}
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
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderTopColor: C.highlight, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  vehicle: { borderColor: 'rgba(56,189,248,0.28)' },
  carIcon: { width: 60, height: 44, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: 'rgba(56,189,248,0.08)', alignItems: 'center', justifyContent: 'center' },
  vTitle: { color: C.text, fontFamily: F.head, fontSize: 17, letterSpacing: 0.4 },
  vSub: { color: C.dim, fontFamily: F.label, fontSize: 12, marginTop: 2 },
  tile: { flex: 1, marginTop: 0, padding: 12 },
  tileTitle: { color: C.dim, fontFamily: F.head, fontSize: 10, letterSpacing: 1.4, marginTop: 8 },
  tileSub: { color: C.text, fontFamily: F.label, fontSize: 13, marginTop: 2 },
  tileDetail: { color: C.faint, fontFamily: F.label, fontSize: 11, marginTop: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  conn: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, minHeight: 56 },
  connT: { color: C.dim, fontFamily: F.head, fontSize: 10, letterSpacing: 1.4 },
  connS: { color: C.text, fontFamily: F.label, fontSize: 13, marginTop: 2 },
  cardTitle: { color: C.text, fontSize: 16, fontFamily: F.label, marginBottom: 4 },
  err: { color: C.hot, marginTop: 12, fontSize: 14 },
  device: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.panel, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: C.line, marginBottom: 8 },
  devName: { color: C.text, fontFamily: F.label, fontSize: 15 },
  devSub: { color: C.dim, fontSize: 12, marginTop: 2 },
  small: { color: C.faint, fontSize: 12, marginTop: 8 },
  rowLabel: { color: C.text, fontSize: 14 },
  stepVal: { color: C.text, fontFamily: F.mono, minWidth: 54, textAlign: 'center', fontVariant: ['tabular-nums'] },
}));

/** "5,800-6,000": lowest to highest upshift rpm of the mode picked on Live */
const shiftRange = (m: ShiftMode, t: ShiftTable) => {
  const r = m === 'daily' ? [...t.dailyLight, ...t.dailyFull] : t[m];
  return [Math.min(...r), Math.max(...r)].map((x) => x.toLocaleString()).join('-');
};

/** Vehicle profile: the car this ZLink is set up for, its gearbox and the mods logged in Garage → My Vehicle → Mods. */
function VehicleCard() {
  const set = useSettings();
  useShiftCalib(); // redraw when a shift point is edited
  const g = useS();
  const [mods, setMods] = useState<number | null>(null);
  useEffect(() => { listMods().then((m) => setMods(m.filter((x) => x.kind === 'mod').length)).catch(() => setMods(null)); }, []);
  return (
    <View style={[g.card, g.vehicle]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={g.carIcon}>
          <Svg width={44} height={22} viewBox="0 0 48 24"><Path d="M2 18c0-3 2-5 6-6l8-5c4-2 12-2 16 0l7 5c4 1 7 2 7 6v1H2z M10 21a3 3 0 1 0 0.01 0 M38 21a3 3 0 1 0 0.01 0" stroke={C.accent} strokeWidth={1.6} fill="none" strokeLinejoin="round" /></Svg>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={g.vTitle} numberOfLines={1}>2025 Nissan Z Performance</Text>
          <Text style={g.vSub} numberOfLines={1}>RZ34 · VR30DDTT 3.0 L twin-turbo V6</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
        <StatPill label="GEARBOX" value={set.transmission === 'MT' ? '6MT' : '9AT'} />
        <StatPill label="MODS" value={mods == null ? '--' : String(mods)} color={C.accent} />
        <StatPill label="SHIFT AT" value={shiftRange(concreteMode(set.driveMode), activeShiftPoints().table)} unit="rpm" />
      </View>
    </View>
  );
}

type ConnSt = { reconnecting: boolean; status: string; source: string; autoConnect: Parameters<typeof autoConnectText>[0] };
function GarageMenu({ st, go }: { st: ConnSt; go: (page: GaragePage) => void }) {
  const g = useS();
  const w = useWatchLink();
  const [drive, setDrive] = useState<SyncBadge | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = () => syncStatus().then((b) => { if (alive) setDrive(b); }).catch(() => undefined);
    refresh(); const timer = setInterval(refresh, 5000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  const obd = st.reconnecting ? 'Reconnecting…' : st.status === 'live' ? engine.connectKind === 'sim' ? 'DEMO · SIMULATED' : engine.connectKind === 'phone' ? 'Phone only' : 'OBD connected' : st.status === 'connecting' ? 'Connecting…' : 'OBD offline';
  return (
    <View style={{ marginTop: 8 }}>
      {SECTIONS.map((section) => <Pressable key={section.key} accessibilityRole="button" onPress={() => go(section.key)} style={({ pressed }) => [g.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }, pressed && { opacity: 0.75 }]}>
        <View style={{ flex: 1 }}>
          <Text style={g.cardTitle}>{section.title}</Text>
          <Text style={g.vSub}>{section.subtitle}</Text>
          {section.key === 'connections' && <Text style={[g.small, { color: C.accent }]}>{obd} · {w.label} · Drive {drive?.label ?? 'checking'}</Text>}
        </View>
        <Text style={{ color: C.accent, fontSize: 22 }}>›</Text>
      </Pressable>)}
    </View>
  );
}
