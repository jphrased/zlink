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

const cache = new Map<string, (...bytes: number[]) => number>();
export function evalFormula(formula: string, b: number[]): number | null {
  if (!/^[\sA-H0-9+\-*/().&|<>]+$/.test(formula)) return null; // digits, bytes A–H and arithmetic only
  let f = cache.get(formula);
  if (!f) {
    try { f = new Function('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', `return (${formula});`) as any; } catch { return null; }
    cache.set(formula, f!);
  }
  const v = (f as any)(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => b[i] ?? 0));
  return Number.isFinite(v) ? v : null;
}
