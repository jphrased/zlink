import type { HexCapture } from '../ai/raceEngineer';
import { PID_BY_KEY } from './pids';

type Elm = { query22(did: number, header?: string): Promise<number[] | null>; read(def: any): Promise<number | null>; engineHeader(): Promise<unknown> };

/**
 * Poll one Mode 22 DID for `ms` while sampling rpm, coolant, speed and throttle in between,
 * so the on-device decoder can correlate the bytes with known values. Rev the engine or let
 * it warm up during the capture.
 */
export async function captureHex(elm: Elm, header: string, did: number, ms = 15000, onProgress?: (frac: number) => void, now = () => Date.now()): Promise<HexCapture> {
  const refKeys = ['coolant', 'speed', 'throttle', 'oil', 'map']; // rpm every cycle (it moves fastest), these in turn
  const refs: HexCapture['refs'] = {};
  const frames: HexCapture['frames'] = [];
  const t0 = now();
  let i = 0;
  while (now() - t0 < ms) {
    const b = await elm.query22(did, header).catch(() => null);
    if (b && b.length) frames.push({ t: now(), bytes: b });
    if (header !== '7E0') await elm.engineHeader().catch(() => undefined);
    for (const key of ['rpm', refKeys[i++ % refKeys.length]]) {
      const def = PID_BY_KEY.get(key);
      if (!def) continue;
      const v = await elm.read(def).catch(() => null);
      if (v != null) (refs[key] ??= []).push({ t: now(), v });
    }
    onProgress?.(Math.min(1, (now() - t0) / ms));
  }
  return { header, did, frames, refs };
}
