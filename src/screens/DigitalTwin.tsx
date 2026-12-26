/**
 * The offline 3D Nissan Z digital twin (shared/viewer with the shared/showroom studio, zlink-viewer.html?embed=1), served from the APK's assets
 * by the zlink-viewer native module (WebViewAssetLoader on https://appassets.androidplatform.net). It is the one
 * car view on the phone: portrait Live, the landscape cockpit and landscape trip replay all mount it here.
 *
 * Telemetry goes in through window.updateZLinkTelemetry(packet) (packet from telemetry-core viewerPacket: null for
 * every PID the car didn't report, so the cluster shows "--" instead of an invented value).
 */
import React, { useCallback, useRef, useState } from 'react';
import { Platform, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { requireNativeView } from 'expo';
import { viewerPacket } from '@core/viewer';
import { tempLost } from '@core/domain/health/alerts';
import type { Sample } from '../telemetry/types';
import { engine } from '../telemetry/engine';
import { useBoostBuild } from '../telemetry/healthLog';
import { useEngineSel } from './useEngine';
import { useSettings } from '../telemetry/settings';
import { useUnits } from '../ui/units';

/** What the viewer reports back (camera button last used, X-Ray / Demo Pull on, orbit = the user dragged the car). */
export type ViewerState = { cam: 'exterior' | 'chase' | 'cockpit' | 'console' | 'wheel' | 'drivetrain'; xray: boolean; demo: boolean; orbit: boolean };
export const VIEWER_START: ViewerState = { cam: 'exterior', xray: false, demo: false, orbit: false };
type ViewerEvent = Partial<ViewerState> & { orbit: boolean; pick?: boolean };
type NativeProps = ViewProps & {
  packet: string;
  command?: string;
  chrome?: 'full' | 'bare' | 'wrap';
  onViewerState?: (e: { nativeEvent: ViewerEvent }) => void;
};

const NativeViewer = Platform.OS === 'android' ? requireNativeView<NativeProps>('ZLinkViewer') : null;

/** True where the 3D twin can render (Android builds that include the zlink-viewer module). */
export const twinAvailable = NativeViewer != null;

/** The viewer with a fixed packet (trip replay, probes). Re-sending the same JSON is skipped by React. */
export function TwinView({ packet, style, control }: { packet: string; style?: StyleProp<ViewStyle>; control?: ViewerControl }) {
  return NativeViewer && (
    <NativeViewer style={[{ flex: 1 }, style]} packet={packet} command={control?.command} chrome={control?.chrome}
      onViewerState={control ? (e) => control.onState(e.nativeEvent) : undefined} />
  );
}

/**
 * Host-side remote for the viewer's own public controls (window.zlinkViewer in shared/viewer, called by the
 * native module): cameras, X-Ray, Demo Pull. `state` is what the viewer reports, so a pill bar or the stage
 * lighting never assumes a mode the viewer isn't in. chrome 'bare' hides the viewer's own button bar.
 */
export type ViewerControl = { command: string; chrome: 'full' | 'bare' | 'wrap'; onState: (s: ViewerEvent) => void };
/** CI device probe only (src/screens/Probe.tsx): the first command every viewer on screen starts with. */
let probeStart = '';
export const setProbeViewerStart = (action: 'camera' | 'xray' | 'demo', arg: string) => { probeStart = `0|${action}|${arg}`; };

export function useViewerControl(chrome: 'full' | 'bare' | 'wrap' = 'full') {
  const seq = useRef(0);
  const [command, setCommand] = useState(probeStart);
  const [state, setState] = useState<ViewerState>(VIEWER_START);
  const send = useCallback((action: 'camera' | 'xray' | 'demo', arg: string) => {
    seq.current += 1;
    setCommand(`${seq.current}|${action}|${arg}`);
    if (action === 'camera') setState((s) => ({ ...s, orbit: false }));
  }, []);
  const onState = useCallback((n: ViewerEvent) => {
    setState((s) => (n.orbit ? { ...s, orbit: true } : { cam: n.cam ?? s.cam, xray: !!n.xray, demo: !!n.demo, orbit: n.pick ? false : s.orbit }));
  }, []);
  const control: ViewerControl = { command, chrome, onState };
  return { control, state, send };
}

/** Live viewer: the latest engine sample at most every 33 ms (~30 Hz). Offline or reconnecting = all null. */
export function DigitalTwin({ style, control, hud = false }: { style?: StyleProp<ViewStyle>; control?: ViewerControl;
  /** readouts drawn in the scene (Live View); off where the host has its own gauges */ hud?: boolean }) {
  const fx = useSettings().carFx, metric = useUnits() !== 'imperial', boostBuild = useBoostBuild();
  // follow: the camera goes behind the car once it moves
  const packet = useEngineSel(e => JSON.stringify({ ...viewerPacket(
    e.status === 'live' && !e.reconnecting ? e.sample : null, e.hr,
    engine.connectKind === 'sim' ? undefined : (k) => tempLost(0, engine.ageOf(k, Date.now()))
  ), hud, metric, fx, follow: true, boostBuildS: e.status === 'live' && !e.reconnecting && engine.connectKind !== 'sim' ? boostBuild : null }), 33);
  return <TwinView packet={packet} style={style} control={control} />;
}

/** Replay packet for one sample; a recording gap clears every reading. */
export const replayPacket = (smp: Sample | null | undefined, gap: boolean, metric = false) => JSON.stringify({ ...viewerPacket(gap ? null : smp), metric });
