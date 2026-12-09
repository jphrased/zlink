import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, Characteristic, Device, Subscription } from 'react-native-ble-plx';
import { Buffer } from 'buffer';
import { Transport } from './transport';

let manager: BleManager | null = null;
const mgr = () => (manager ??= new BleManager());

export async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const res = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  ]);
  return Object.values(res).every((v) => v === PermissionsAndroid.RESULTS.GRANTED);
}

export type FoundDevice = { id: string; name: string; rssi: number | null; likelyObd: boolean };

const OBD_NAME = /obd|elm|vlink|vgate|icar|obdlink|veepeak|konnwei|carista|v-link|ios-vlink|android-vlink/i;

/** Scan for nearby BLE devices for `ms` milliseconds. OBD-looking names sort first. */
export function scan(onFound: (d: FoundDevice) => void, ms = 8000): () => void {
  const seen = new Set<string>();
  mgr().startDeviceScan(null, { allowDuplicates: false }, (err, d) => {
    if (err || !d || seen.has(d.id)) return;
    const name = d.name || d.localName || '';
    if (!name) return;
    seen.add(d.id);
    onFound({ id: d.id, name, rssi: d.rssi, likelyObd: OBD_NAME.test(name) });
  });
  const t = setTimeout(() => mgr().stopDeviceScan(), ms);
  return () => {
    clearTimeout(t);
    mgr().stopDeviceScan();
  };
}

/**
 * Connect and find the adapter's serial-over-BLE characteristics. Adapters differ
 * (FFF0/FFF1/FFF2 on Vgate-style, FFE0/FFE1 on others, a custom UUID on OBDLink),
 * so we pick the first notifiable + first writable characteristic outside the
 * standard Bluetooth SIG services.
 */
export async function connectBle(id: string): Promise<Transport> {
  mgr().stopDeviceScan();
  let device: Device = await mgr().connectToDevice(id, { timeout: 10000 });
  if (Platform.OS === 'android') device = await device.requestMTU(185).catch(() => device);
  device = await device.discoverAllServicesAndCharacteristics();

  let notify: Characteristic | null = null;
  let write: Characteristic | null = null;
  for (const s of await device.services()) {
    if (/^0000180[0-9a]-/i.test(s.uuid)) continue; // generic access / device info etc.
    for (const c of await s.characteristics()) {
      if (!notify && (c.isNotifiable || c.isIndicatable)) notify = c;
      if (!write && (c.isWritableWithoutResponse || c.isWritableWithResponse)) write = c;
    }
    if (notify && write) break;
  }
  if (!notify || !write) {
    await device.cancelConnection();
    throw new Error('This device does not look like an OBD adapter (no serial characteristics).');
  }

  const listeners: ((s: string) => void)[] = [];
  const sub: Subscription = notify.monitor((err, c) => {
    if (err || !c?.value) return;
    const text = Buffer.from(c.value, 'base64').toString('latin1');
    listeners.forEach((l) => l(text));
  });
  const w = write;
  return {
    name: device.name ?? 'OBD adapter',
    async write(text) {
      const b64 = Buffer.from(text, 'latin1').toString('base64');
      // OBDLink CX requires waiting for each write response, so prefer acknowledged writes.
      if (w.isWritableWithResponse) await w.writeWithResponse(b64);
      else await w.writeWithoutResponse(b64);
    },
    onData(cb) {
      listeners.push(cb);
    },
    async close() {
      sub.remove();
      await device.cancelConnection().catch(() => undefined);
    },
  };
}
