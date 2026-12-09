export type Sample = {
  t: number; // ms epoch
  lat: number | null;
  lon: number | null;
  speed: number; // km/h
  rpm: number;
  throttle: number; // %
  boost: number; // kPa above atmosphere (negative = vacuum)
  gLat: number; // + = right turn (best guess on real phones, see sensors.ts)
  gLon: number; // + = accelerating
  gTot: number;
  intensity: number; // 0..1, "how hard is the car being pushed"
  v: Record<string, number>; // every other PID value, by key
};

export function intensityOf(s: Pick<Sample, 'gTot' | 'throttle' | 'rpm'>): number {
  const fromG = s.gTot / 1.0;
  const fromPower = (s.throttle / 100) * (0.35 + 0.65 * Math.min(1, s.rpm / 7000));
  return Math.max(0, Math.min(1, Math.max(fromG, fromPower)));
}
