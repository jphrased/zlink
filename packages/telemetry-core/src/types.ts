export type Sample = {
  t: number; // ms epoch
  lat: number | null;
  lon: number | null;
  alt: number | null; // m
  heading: number | null; // deg, 0 = north
  speed: number; // km/h
  rpm: number;
  throttle: number; // %
  boost: number; // kPa above atmosphere (negative = vacuum)
  gear: number | null;
  gLat: number; // + = right
  gLon: number; // + = accelerating
  gTot: number;
  intensity: number; // 0..1, "how hard is the car being pushed"
  v: Record<string, number>; // every other PID value, by key (last reading: slow PIDs repeat between polls)
  /** keys that got a NEW reading since the previous sample (v holds the last value otherwise). Recorded from v0.9. */
  fresh?: string[];
};

/** Road speed to show and measure with: v.spd (step-corrected, or GPS while the car's went quiet), else the plain reading. `speed` stays as the car sent it. */
export const roadSpeed = (s: { speed: number; v?: Record<string, number | null | undefined> }): number => s.v?.spd ?? s.speed;

/** Combined push score: the larger of grip used and power used. */
export function intensityOf(s: Pick<Sample, 'gTot' | 'throttle' | 'rpm'>): number {
  const fromG = s.gTot / 1.0;
  const fromPower = (s.throttle / 100) * (0.35 + 0.65 * Math.min(1, s.rpm / 6800));
  return Math.max(0, Math.min(1, Math.max(fromG, fromPower)));
}

/** Heatmap channels for the trip map. */
export type HeatMode = 'aggression' | 'grip' | 'speed' | 'boost' | 'gear';
export function heatValue(s: Sample, mode: HeatMode): number {
  switch (mode) {
    case 'aggression': return Math.min(1, 0.6 * (s.throttle / 100) + 0.4 * Math.max(0, s.boost) / 100);
    case 'grip': return Math.min(1, s.gTot / 1.0);
    case 'speed': return Math.min(1, s.speed / 200);
    case 'boost': return Math.min(1, Math.max(0, s.boost) / 120); // 120 kPa ≈ 17.4 psi, the RZ34's stock peak
    case 'gear': return s.gear ? (s.gear - 1) / 5 : 0;
  }
}
