/**
 * Optional satellite imagery for Trip Replay: Esri World Imagery needs an ArcGIS access token (free ArcGIS
 * Location Platform account, 2 million basemap tiles a month free). Pasted in Garage → Maps, kept in Android's
 * encrypted storage like the AI keys, sent only to Esri's tile service.
 */
import * as SecureStore from 'expo-secure-store';

const KEY = 'arcgis_token';
let cached: string | null | undefined;
const ls = new Set<() => void>();
export async function getMapToken(): Promise<string | null> {
  if (cached !== undefined) return cached;
  cached = await SecureStore.getItemAsync(KEY).catch(() => null);
  return cached;
}
export async function setMapToken(t: string | null) {
  cached = t?.trim() || null;
  if (cached) await SecureStore.setItemAsync(KEY, cached);
  else await SecureStore.deleteItemAsync(KEY);
  ls.forEach((l) => l());
}
export function onMapToken(l: () => void) { ls.add(l); return () => { ls.delete(l); }; }
