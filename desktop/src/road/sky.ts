/** Light for the Road view: the sun's real place at that minute, and the cloud and wet road the trip recorded. No drawing here. */
import { clamp } from './geo';

/** Height and compass direction of the sun, in radians (NOAA's short formula, good to a fraction of a degree). */
export function sunAt(ms: number, lat: number, lon: number): { alt: number; az: number } {
  const R = Math.PI / 180, d = ms / 86_400_000 + 2440587.5 - 2451545, g = (357.529 + 0.98560028 * d) * R, q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R, e = 23.439 * R, ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l));
  const h = (((18.697374558 + 24.06570982441908 * d) % 24) * 15 + lon) * R - ra, p = lat * R;
  return { alt: Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h)), az: Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(h)) };
}

export type Air = { /** 0 clear .. 1 overcast */ cloud: number; /** 0 dry .. 1 wet road */ wet: number };
/** From the trip's weather (WMO weather code and the road surface). Nothing recorded: a few clouds, dry road. */
export function airFrom(w: Record<string, unknown> | null | undefined): Air {
  const code = typeof w?.weatherCode === 'number' ? w.weatherCode : null;
  const cloud = code == null ? 0.4 : code === 0 ? 0 : code === 1 ? 0.25 : code === 2 ? 0.55 : 1;
  return { cloud, wet: w?.surface === 'wet' ? 1 : w?.surface === 'damp' ? 0.6 : 0 };
}

type RGB = [number, number, number];
export type Light = { sun: RGB; /** 1 by day .. 0 in full night */ day: number; /** 1 around sunset */ dusk: number; fog: RGB; key: { dir: RGB; color: RGB; power: number }; hemi: number; lamps: boolean };
const mix = (a: RGB, b: RGB, f: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * f) as RGB;
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function lightAt(sun: { alt: number; az: number }, air: Air): Light {
  const dir: RGB = [Math.sin(sun.az) * Math.cos(sun.alt), Math.sin(sun.alt), -Math.cos(sun.az) * Math.cos(sun.alt)], day = smooth(-0.14, 0.09, sun.alt), dusk = Math.exp(-(((sun.alt + 0.03) / 0.09) ** 2)) * (1 - 0.6 * air.cloud);
  const fog = mix(mix([0.018, 0.024, 0.038], mix([0.5, 0.6, 0.7], [0.402, 0.445, 0.479], air.cloud), day), [0.36, 0.25, 0.2], dusk * 0.4);
  const low = clamp(1 - sun.alt / 0.5, 0, 1); // a low sun is weaker and warmer
  return {
    sun: dir, day, dusk, fog, hemi: 0.3 + 0.47 * day, lamps: sun.alt < 0.03 || air.wet >= 1,
    // at night a dim moon from the side, so the road doesn't vanish
    key: day > 0.15 ? { dir: [dir[0], Math.max(0.3, air.cloud > 0.7 ? 0.62 : dir[1]), dir[2]], color: mix([1, 0.93, 0.84], [1, 0.72, 0.5], low * (1 - 0.6 * air.cloud)), power: (3.4 - 2.15 * air.cloud) * day * (1 - 0.35 * low) } : { dir: [0.5, 0.75, 0.42], color: [0.6, 0.72, 1], power: 0.45 },
  };
}
