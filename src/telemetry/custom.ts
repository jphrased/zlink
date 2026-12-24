import { Storage } from 'expo-sqlite/kv-store';

/**
 * User-defined Mode 22 channels (found with the scanner). Formula uses the reply
 * bytes A–H, e.g. "A-40" or "(A*256+B)/10".
 * can: true = not a request at all: `header` is the ID of a frame the car broadcasts, A–H its bytes (CAN Diff Finder).
 */
export type CustomChannel = { key: string; name: string; header: string; did: number; formula: string; unit: string; can?: boolean };
export const channelSource = (c: CustomChannel) => (c.can ? `CAN ${c.header}` : `${c.header}:${c.did.toString(16).toUpperCase()}`);

let channels: CustomChannel[] = [];
try { channels = JSON.parse(Storage.getItemSync('custom') || '[]'); } catch {}

export const customChannels = () => channels;
export function saveCustomChannels(c: CustomChannel[]) {
  channels = c;
  try { Storage.setItemSync('custom', JSON.stringify(c)); } catch {}
}

/** Shared safe parser (telemetry-core/mode22): same results on the phone and in ZLink Studio. */
export { evalFormula } from '../../packages/telemetry-core/src/mode22';
