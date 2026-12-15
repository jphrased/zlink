import React from 'react';
import { Platform, type ViewProps } from 'react-native';
import { requireNativeView } from 'expo';
import { viewerPacket } from '@core/viewer';
import { useEngineSel } from './useEngine';

const NativeViewer = Platform.OS === 'android'
  ? requireNativeView<ViewProps & { packet: string }>('ZLinkViewer') : null;

export function DigitalTwin() {
  const packet = useEngineSel(e => JSON.stringify(viewerPacket(
    e.status === 'live' && !e.reconnecting ? e.sample : null, e.hr
  )), 33);
  return NativeViewer && <NativeViewer style={{ flex: 1 }} packet={packet} />;
}
