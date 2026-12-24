import type { Sample } from '../../src/telemetry/types';

const R = [3.794, 2.324, 1.624, 1.271, 1.0, 0.794];
/** What the car would show: speed in 2 km/h steps rounded down, rpm from the true speed. */
export type Step = { gear: number; sec: number; kmh: [number, number] } | { shift: 'car' | 'foot' | 'none'; ms: number };

/** Made-up drive (no real data): stretches held in a gear, joined by shifts where the clutch is in and rpm is between gears. */
export function shiftDrive(steps: Step[], o: { t0?: number; dt?: number } = {}): Sample[] {
  const t0 = o.t0 ?? Date.UTC(2026, 11, 13, 18), dt = o.dt ?? 140, out: Sample[] = [];
  let t = t0, v = 0, lastRpm = 0;
  const push = (kmh: number, rpm: number, pedal: number, plate: number) => {
    out.push({ t, lat: null, lon: null, alt: null, heading: null, speed: Math.floor((kmh - 0.001) / 2) * 2, rpm: Math.round(rpm), throttle: pedal, boost: 0, gear: null, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v: { pedal, throttle: plate } });
    t += dt;
  };
  const rpmOf = (kmh: number, g: number) => (kmh / (2.0907 * 0.06)) * R[g - 1] * 3.538;
  for (const s of steps) {
    if ('gear' in s) {
      const n = Math.round((s.sec * 1000) / dt);
      for (let i = 0; i < n; i++) { v = s.kmh[0] + ((s.kmh[1] - s.kmh[0]) * i) / n; lastRpm = rpmOf(v, s.gear); push(v, lastRpm, 13, 16); }
    } else {
      // rpm sits halfway off any gear for the length of the shift
      for (let i = 1; i < Math.round(s.ms / dt); i++) push(v, lastRpm * 1.13, s.shift === 'foot' ? 30 : 13, s.shift === 'none' ? 16 : 24);
    }
  }
  return out;
}

/** n runs of 2→3→4 with clean gaps, then a 4→3 downshift matched by `by`. */
export const loops = (n: number, by: 'car' | 'foot' | 'none', ms = [840, 560]): Step[] => Array.from({ length: n }, (): Step[] => [
  { gear: 2, sec: 2, kmh: [40, 60] }, { shift: 'none', ms: ms[0] }, { gear: 3, sec: 2, kmh: [60, 80] }, { shift: 'none', ms: ms[1] },
  { gear: 4, sec: 2, kmh: [80, 70] }, { shift: by, ms: 700 }, { gear: 3, sec: 2, kmh: [70, 62] }, { shift: by, ms: 700 },
]).flat();
