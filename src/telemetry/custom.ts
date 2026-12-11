import { Storage } from 'expo-sqlite/kv-store';

/**
 * User-defined Mode 22 channels (found with the scanner). Formula uses the reply
 * bytes A–H, e.g. "A-40" or "(A*256+B)/10".
 */
export type CustomChannel = { key: string; name: string; header: string; did: number; formula: string; unit: string };

let channels: CustomChannel[] = [];
try { channels = JSON.parse(Storage.getItemSync('custom') || '[]'); } catch {}

export const customChannels = () => channels;
export function saveCustomChannels(c: CustomChannel[]) {
  channels = c;
  try { Storage.setItemSync('custom', JSON.stringify(c)); } catch {}
}

/** Shared safe parser (telemetry-core/mode22): same results on the phone and in ZLink Studio. */
export { evalFormula } from '../../packages/telemetry-core/src/mode22';
