import { PermissionsAndroid, Platform } from 'react-native';
import RNBluetoothClassic, { BluetoothDevice } from 'react-native-bluetooth-classic';
import { Transport } from './transport';

/**
 * Bluetooth Classic (SPP) transport, Android only. This is what the OBDLink MX+
 * and most high-speed STN adapters use. Pair the adapter in Android Bluetooth
 * settings first (on the MX+, press its pairing button), then pick it in the app.
 */
export type ClassicDevice = { id: string; name: string; bonded: boolean };

export async function classicPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const r = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
  ]);
  return Object.values(r).every((v) => v === PermissionsAndroid.RESULTS.GRANTED);
}

export async function bondedDevices(): Promise<ClassicDevice[]> {
  if (Platform.OS !== 'android') return [];
  const list = await RNBluetoothClassic.getBondedDevices();
  return list.map((d) => ({ id: d.address, name: d.name || d.address, bonded: true }));
}

export async function connectClassic(address: string): Promise<Transport> {
  const dev: BluetoothDevice = await RNBluetoothClassic.connectToDevice(address, {
    // raw chunks as they arrive: split on the '>' prompt, a passive listen (no prompt until it is stopped) would deliver
    // nothing at all while it runs. Elm327 finds the prompt itself, as it does over BLE.
    delimiter: '',
    charset: 'ascii',
  } as any);
  const listeners: ((s: string) => void)[] = [];
  const sub = dev.onDataReceived((e) => listeners.forEach((l) => l(String(e.data))));
  return {
    name: dev.name || 'OBD adapter',
    async write(text) {
      await dev.write(text, 'ascii');
    },
    onData(cb) {
      listeners.push(cb);
    },
    async close() {
      sub.remove();
      await dev.disconnect().catch(() => false);
    },
  };
}
