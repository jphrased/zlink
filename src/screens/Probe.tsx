/**
 * Device probe screen for CI (scripts/webview-probe.sh), never reached from the app's UI. The emulator job opens it
 * with an explicit intent that carries a zlinkprobe:// URL, then screenshots it and reads logcat:
 *  - top: the offline 3D twin (same native view as Live/Cockpit) fed one fixed test packet
 *  - bottom: the Trip Replay map (MapLibre WebView) on a synthetic loop, with every page message logged as
 *    "ZLINKPROBE map <type> <msg>" so a blank or broken map shows up as text, not a guess.
 * The packet is a test pattern for the probe only, clearly labelled; it is never shown with real drive data.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { viewerPacket } from '@core/viewer';
import type { Sample } from '../telemetry/types';
import { ReplayMap } from './ReplayMap';
import { setProbeViewerStart, TwinView, twinAvailable } from './DigitalTwin';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { engine } from '../telemetry/engine';
import { Dashboard } from './Dashboard';
import { AllData } from './AllData';
import { Trips } from './Trips';
import { Garage, type GaragePage } from './Garage';
import { DriveProbeTabs } from './DriveProbeTabs';
import { Cockpit } from './Cockpit';
import { RouteCard } from './LiveBento';
import { useEngineSel } from './useEngine';
import { CoachFace } from './Coach';
import { setShowroomProbe } from '../ui/Showroom';
import { coachLevel } from '../ui/chargeBar';
import type { CoachState } from '../../packages/telemetry-core/src/coach';
import { initialLiveView, pickLiveView, setLiveViewState } from '../ui/liveView';
import type { ClusterReadings } from './DriveCluster';

/**
 * Screen routes for the redesign check (scripts/webview-probe.sh screenshots each one on the emulator):
 *   zlinkprobe://live-offline · live-bloom-before / live-bloom-after (old spotlight cone vs now) · live-demo · live-cockpitcam · cockpit-offline · cockpit-demo · cockpit-xray · live-route
 *   coach-charge · coach-build · coach-ready · coach-shift · coach-down (the five reference states), coach-overrev,
 *   coach-stale, coach-reduced (downshift with reduced motion), coach-sweep (scripted rise/shift/fall/downshift loop for
 *   the screen recording). Fixed test values fed to the Coach face; no engine, no car, no haptics.
 * "demo" connects the built-in Demo Drive (simulated, labelled as such on screen); nothing here touches a car.
 * "live-route" starts a phone-only GPS session through the app's real location pipeline (expo-location); the CI
 * script drives the emulator's GPS along a route (adb emu geo fix) while it records, then shoots the route card.
 */
const SCREENS = ['cockpit-thermal-demo', 'cockpit-shifts-demo', 'live-telemetry-offline', 'live-telemetry-demo', 'garage-home', 'garage-connections', 'garage-vehicle', 'garage-driving', 'garage-advanced', 'data-overview-offline', 'data-sensors-demo', 'data-diagnostics-offline', 'trips-history', 'live-offline', 'live-bloom-before', 'live-bloom-after', 'live-demo', 'live-cockpitcam', 'cockpit-offline', 'cockpit-demo', 'cockpit-xray', 'live-route', 'live-drive-offline', 'live-drive-reference', 'live-drive-pull', 'live-drive-reduced', 'live-drive-sweep', 'live-drive-demo',
  'coach-charge', 'coach-build', 'coach-ready', 'coach-shift', 'coach-down', 'coach-overrev', 'coach-stale', 'coach-reduced', 'coach-sweep'] as const;
type ProbeScreen = typeof SCREENS[number];
/** Reference-board states fed straight into the Coach face (Skia fill + readout); fixed test values, 6,400 rpm target */
type Face = { state: CoachState; gear: string; action: string; detail: string; level: number; rpm: number; reduce?: boolean };
const T = 6400;
const COACH: Record<string, Face> = {
  'coach-charge': { state: 'cruise', gear: '3', action: 'SHIFT AT 6,400', detail: '3,400 TO GO', level: coachLevel('cruise', 3000, T), rpm: 3000 },
  'coach-build': { state: 'cruise', gear: '3', action: 'SHIFT AT 6,400', detail: '750 TO GO', level: coachLevel('cruise', 5650, T), rpm: 5650 },
  'coach-ready': { state: 'ready', gear: '3', action: '300 RPM TO SHIFT', detail: 'NEXT 4TH', level: coachLevel('ready', 6100, T), rpm: 6100 },
  'coach-shift': { state: 'shift', gear: '3', action: '↑ 4TH', detail: 'SHIFT NOW', level: 1, rpm: 6400 },
  'coach-down': { state: 'down', gear: '4', action: '↓ 3RD', detail: 'BLIP TO 3,878 RPM', level: 1, rpm: 2100 },
  'coach-overrev': { state: 'overRev', gear: '3', action: 'OVER-REV ↑ 4TH', detail: 'PAST 6,400', level: 1, rpm: 6900 },
  'coach-stale': { state: 'lost', gear: '3', action: 'RPM SIGNAL LOST', detail: 'Shift cues paused until fresh rpm returns', level: 0, rpm: 0 },
  'coach-reduced': { state: 'down', gear: '4', action: '↓ 3RD', detail: 'BLIP TO 3,878 RPM', level: 1, rpm: 2100, reduce: true },
};

/** Scripted 16 s loop at ~7 Hz (OBD-like ticks): rise in 3rd, Get Ready, Shift Now, fall in 4th, downshift advisory, 3rd */
function sweepAt(t: number): Face {
  const cruise = (gear: string, rpm: number): Face => {
    const r = Math.round(rpm / 50) * 50, rem = T - r;
    return rem <= 500
      ? { state: 'ready', gear, action: `${rem.toLocaleString('en-US')} RPM TO SHIFT`, detail: 'NEXT 4TH', level: coachLevel('ready', r, T), rpm: r }
      : { state: 'cruise', gear, action: 'SHIFT AT 6,400', detail: `${rem.toLocaleString('en-US')} TO GO`, level: coachLevel('cruise', r, T), rpm: r };
  };
  if (t < 5.5) return cruise('3', 1800 + (4600 * t) / 5.5);
  if (t < 6.4) return { state: 'shift', gear: '3', action: '↑ 4TH', detail: 'SHIFT NOW', level: 1, rpm: 6400 };
  if (t < 10) return cruise('4', 4400 - ((t - 6.4) / 3.6) * 2500);
  if (t < 13.5) return { state: 'down', gear: '4', action: '↓ 3RD', detail: 'BLIP TO 3,878 RPM', level: 1, rpm: 1900 };
  return cruise('3', 3700 + ((t - 13.5) / 2.5) * 300);
}

function CoachProbe({ screen }: { screen: string }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (screen !== 'coach-sweep') return;
    const t0 = Date.now();
    const id = setInterval(() => setT(((Date.now() - t0) / 1000) % 16), 140);
    return () => clearInterval(id);
  }, [screen]);
  const c = screen === 'coach-sweep' ? sweepAt(t) : COACH[screen];
  return <CoachFace state={c.state} gear={c.gear} action={c.action} detail={c.detail} level={c.level} reduceMotion={c.reduce}
    topLeft={c.rpm ? `${c.rpm.toLocaleString('en-US')} RPM` : ''} topRight={null} night={false} />;
}

/** Fixed reference readings, deliberately separate from the live engine and recording pipeline. */
function driveFixture(screen: ProbeScreen, seconds = 0): ClusterReadings | undefined {
  if (screen !== 'live-drive-reference' && screen !== 'live-drive-pull' && screen !== 'live-drive-reduced' && screen !== 'live-drive-sweep') return undefined;
  const pull = screen === 'live-drive-pull' || screen === 'live-drive-reduced' || (screen === 'live-drive-sweep' && seconds % 6 >= 2 && seconds % 6 < 4.5);
  return {
    speedKmh: (pull ? 74 : 47) / 0.621371, rpm: pull ? 5400 : 3780, gear: '3',
    throttle: pull ? 94 : 34, boostKpa: pull ? 105 : -14, throttleLabel: 'THROTTLE', gLon: pull ? .36 : .08, gLat: 0.02,
    target: 6600, activeTarget: 6600, stage: pull ? 'approach' : 'off', shiftFill: pull ? 0.2 : 0,
    sim: true, phone: false, recording: true, neutral: false, effects: true, warning: false,
    thermal: [
      { key: 'oil', label: 'OIL', c: pull ? 90 : 80, hot: 130, cold: false },
      { key: 'coolant', label: 'COOLANT', c: 86.67, hot: 108 },
      { key: 'iat', label: 'INTAKE AIR', c: 40, hot: 57.2 },
    ],
  };
}

function ScreenProbe({ screen }: { screen: ProbeScreen }) {
  const [ready, setReady] = useState(false);
  const [driveT, setDriveT] = useState(0);
  useEffect(() => {
    if (screen !== 'live-drive-sweep') return;
    const start = Date.now();
    const timer = setInterval(() => setDriveT((Date.now() - start) / 1000), 100);
    return () => clearInterval(timer);
  }, [screen]);
  useEffect(() => {
    // white bloom check: same screen, same camera, offline; only the host's old spotlight cone differs
    setShowroomProbe({ legacyCone: screen === 'live-bloom-before' });
    if (screen.startsWith('live-telemetry-')) setLiveViewState(pickLiveView(initialLiveView(), 'telemetry'));
    if (screen.startsWith('live-drive-')) setLiveViewState(pickLiveView(initialLiveView(), 'drive'));
    if (screen.endsWith('cockpitcam')) setProbeViewerStart('camera', 'cockpit');
    if (screen.endsWith('xray')) setProbeViewerStart('camera', 'drivetrain');
    if (screen.endsWith('demo') || screen.endsWith('xray')) engine.connect('sim').catch(() => undefined);
    if (screen === 'live-route') engine.connect('phone').then(() => engine.startTrip()).catch((e) => console.warn(`ZLINKPROBE route connect failed ${e?.message ?? e}`));
    console.warn(`ZLINKPROBE screen ${screen}`);
    setReady(true);
  }, [screen]);
  if (!ready) return null;
  if (screen.startsWith('garage-')) return (
    <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: '#0B111E' }} edges={['top', 'bottom']}>
      <Garage initialPage={screen.slice('garage-'.length) as GaragePage} onConnected={() => undefined} />
      <DriveProbeTabs tab="garage" onTab={() => undefined}/>
    </SafeAreaView></SafeAreaProvider>
  );
  if (screen.startsWith('data-') || screen === 'trips-history') return (
    <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: '#0B111E' }} edges={['top', 'bottom']}>
      {screen === 'trips-history' ? <Trips open={() => undefined} /> : <AllData initialPage={screen === 'data-sensors-demo' ? 'sensors' : screen === 'data-diagnostics-offline' ? 'diagnostics' : 'overview'} />}
      <DriveProbeTabs tab={screen === 'trips-history' ? 'trips' : 'data'} onTab={() => undefined}/>
    </SafeAreaView></SafeAreaProvider>
  );
  if (screen.startsWith('live-drive-') || screen.startsWith('live-telemetry-')) return (
    <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: '#0B111E' }} edges={['top', 'bottom']}>
      <Dashboard goGarage={() => undefined} openCoach={() => undefined} openCockpit={() => undefined} probeDrive={driveFixture(screen, driveT)}/>
      <DriveProbeTabs tab="live" onTab={() => undefined}/>
    </SafeAreaView></SafeAreaProvider>
  );
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: '#0B111E', paddingTop: screen.startsWith('live') || screen.startsWith('coach') ? 32 : 0 }}>
        {screen.startsWith('coach') ? <CoachProbe screen={screen} /> : screen === 'live-route' ? <RouteProbe /> : screen.startsWith('live') ? <Dashboard goGarage={() => undefined} /> : <Cockpit initialTab={screen === 'cockpit-thermal-demo' ? 'thermals' : screen === 'cockpit-shifts-demo' ? 'shifts' : 'drive'} exit={() => undefined} />}
      </View>
    </SafeAreaProvider>
  );
}

/** The Live route card on its own (bento size and full width), fed by the phone GPS session above. */
function RouteProbe() {
  const fixes = useEngineSel((e) => e.history.filter((h) => h.lat != null).length, 1000);
  useEffect(() => { console.warn(`ZLINKPROBE route fixes in last 60 s: ${fixes}`); }, [fixes]);
  return (
    <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
      <Text style={{ color: '#94A3B8', fontSize: 11 }}>PROBE · phone-only GPS session · emulator location fixes · {fixes} fixes in the last 60 s</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <RouteCard width={176} height={208} />
        <View style={{ flex: 1 }} />
      </View>
      <RouteCard width={356} height={300} />
    </ScrollView>
  );
}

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

const Web = WebView as unknown as React.ComponentType<any>;
const PING = `<html><body style="background:#111;color:#9f9;font:12px monospace">ping page<script>
var R=window.ReactNativeWebView;document.body.append(' RN='+(R?typeof R.postMessage:'none')+' origin='+location.origin);
try{R.postMessage('pong '+location.origin)}catch(e){document.body.append(' ERR '+e.message)}</script></body></html>`;

/** page->app messaging check, with and without an https base URL (the map's "Loading map…" hang) */
function Ping({ note }: { note: (l: string) => void }) {
  return (
    <View style={{ height: 70, gap: 4 }}>
      {[undefined, 'https://zlink-map.invalid/'].map((base) => (
        <View key={String(base)} style={{ flex: 1 }}>
          <Web source={base ? { html: PING, baseUrl: base } : { html: PING }} originWhitelist={['*']} javaScriptEnabled
            onLoadEnd={() => note(`ping ${base ? 'https' : 'blank'} loadEnd`)}
            onMessage={(e: any) => note(`ping ${base ? 'https' : 'blank'} message: ${e.nativeEvent.data}`)} />
        </View>
      ))}
    </View>
  );
}

export function Probe({ url }: { url: string }) {
  const screen = SCREENS.find((k) => url === `${PROBE_SCHEME}//${k}`);
  return screen ? <ScreenProbe screen={screen} /> : <ProbeAll url={url} />;
}

function ProbeAll({ url }: { url: string }) {
  const samples = useMemo(loop, []);
  const [log, setLog] = useState<string[]>([]);
  const packet = useMemo(() => JSON.stringify({ ...viewerPacket(samples[0]), rpm: 3400, gear: 3, speedMph: 45 }), [samples]);
  const note = (line: string) => { console.warn(`ZLINKPROBE ${line}`); setLog((l) => [...l.slice(-5), line]); };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: '#07090C' }} contentContainerStyle={{ padding: 10, paddingTop: 40 }}>
      <Text style={p.h}>ZLINK DEVICE PROBE · TEST PATTERN · {url}</Text>
      <Text style={p.k}>3D twin {twinAvailable ? '(native view registered)' : '(NOT AVAILABLE on this build)'}</Text>
      <View style={[p.box, { height: 260 }]}>{twinAvailable && <TwinView packet={packet} />}</View>
      <Text style={p.k}>WebView messaging check</Text>
      <Ping note={note} />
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
