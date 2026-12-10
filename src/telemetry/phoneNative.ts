/** Phone-side native helpers that live in the local zlink-wear Expo module (Android only). */
import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

type N = {
  startSoundMeter?(): boolean; stopSoundMeter?(): void; getSoundLevel?(): number | null;
  listBondedDevices?(): { name: string; address: string }[];
  setCar?(name: string | null, address: string | null): void;
  getCar?(): { name: string | null; address: string | null };
  carState?(): { connectedAt: number; disconnectedAt: number };
  canDrawOverlays?(): boolean; openOverlaySettings?(): void;
  consumeAutoStart?(): string | null;
};
const n = requireOptionalNativeModule<N>('ZLinkWear');

// ---- cabin sound level: in-memory RMS only; nothing is recorded ----
export async function startSoundMeter(): Promise<boolean> {
  if (!n?.startSoundMeter || Platform.OS !== 'android') return false;
  const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: 'Cabin sound level', message: 'ZLink measures how loud the cabin is (exhaust, turbo spool) from the microphone level. Nothing is recorded or saved.', buttonPositive: 'Allow',
  });
  return ok === 'granted' && n.startSoundMeter();
}
export const stopSoundMeter = () => n?.stopSoundMeter?.();
export const soundLevel = (): number | null => n?.getSoundLevel?.() ?? null;

// ---- car head unit ----
export const bondedDevices = () => n?.listBondedDevices?.() ?? [];
export const setCarDevice = (name: string | null, address: string | null) => n?.setCar?.(name, address);
export const carDevice = () => n?.getCar?.() ?? { name: null, address: null };
export const carState = () => n?.carState?.() ?? { connectedAt: 0, disconnectedAt: 0 };
export const carConnected = () => { const s = carState(); return s.connectedAt > 0 && s.connectedAt > s.disconnectedAt; };
export const canAutoOpen = () => n?.canDrawOverlays?.() ?? false;
export const openAutoOpenSettings = () => n?.openOverlaySettings?.();
export const consumeAutoStart = () => n?.consumeAutoStart?.() ?? null;
export async function askNotifications() {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as any).catch(() => undefined);
}
