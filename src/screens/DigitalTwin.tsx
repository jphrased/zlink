/**
 * The offline 3D Nissan Z digital twin (shared/viewer/zlink-viewer.html?embed=1), served from the APK's assets
 * by the zlink-viewer native module (WebViewAssetLoader on https://appassets.androidplatform.net). It is the one
 * car view on the phone: portrait Live, the landscape cockpit and landscape trip replay all mount it here.
 *
 * Telemetry goes in through window.updateZLinkTelemetry(packet) (packet from telemetry-core viewerPacket: null for
 * every PID the car didn't report, so the cluster shows "--" instead of an invented value).
 */
import React from 'react';
import { Platform, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { requireNativeView } from 'expo';
import { viewerPacket } from '@core/viewer';
import type { Sample } from '../telemetry/types';
import { useEngineSel } from './useEngine';

const NativeViewer = Platform.OS === 'android'
  ? requireNativeView<ViewProps & { packet: string }>('ZLinkViewer') : null;

/** True where the 3D twin can render (Android builds that include the zlink-viewer module). */
export const twinAvailable = NativeViewer != null;

/** The viewer with a fixed packet (trip replay, probes). Re-sending the same JSON is skipped by React. */
export function TwinView({ packet, style }: { packet: string; style?: StyleProp<ViewStyle> }) {
  return NativeViewer && <NativeViewer style={[{ flex: 1 }, style]} packet={packet} />;
}

/** Live viewer: the latest engine sample at most every 33 ms (~30 Hz). Offline or reconnecting = all null. */
export function DigitalTwin({ style }: { style?: StyleProp<ViewStyle> }) {
  const packet = useEngineSel(e => JSON.stringify(viewerPacket(
    e.status === 'live' && !e.reconnecting ? e.sample : null, e.hr
  )), 33);
  return <TwinView packet={packet} style={style} />;
}

/** Replay packet for one sample; a recording gap clears every reading. */
export const replayPacket = (smp: Sample | null | undefined, gap: boolean) => JSON.stringify(viewerPacket(gap ? null : smp));
