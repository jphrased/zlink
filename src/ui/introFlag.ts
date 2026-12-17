import { Storage } from 'expo-sqlite/kv-store';

// The intro video plays once per install. The flag lives in the kv store, so app
// updates keep it, a backup restore carries it, and an uninstall clears it.
export const INTRO_KEY = 'introSeen';

export function shouldShowIntro(): boolean {
  try { return Storage.getItemSync(INTRO_KEY) !== '1'; } catch { return false; }
}

export function markIntroSeen(): void {
  try { Storage.setItemSync(INTRO_KEY, '1'); } catch {}
}
