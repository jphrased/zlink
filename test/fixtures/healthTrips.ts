import type { HealthInput } from '@core/domain/health/analyze';
import type { WeatherIn } from '@core/domain/health/environment';
import type { Sample } from '../../src/telemetry/types';

/** Repeatable random numbers, so a failing day can be reproduced. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
}
export type Day = { tempC: number; baroHpa: number; dewC: number; surface: 'dry' | 'damp' | 'wet' };
export type Fault = { ltft1?: number; heatSoakC?: number; coolantC?: number; oilKpa?: number; turbo1?: number; cat2?: number };
export const T0 = Date.UTC(2026, 9, 1);
const HOUR = 3_600_000;
export const weather = (d: Day): WeatherIn => ({ tempC: d.tempC, pressureHpa: d.baroHpa, dewC: d.dewC, surface: d.surface, humidityPct: Math.round(100 * Math.exp((17.62 * d.dewC) / (243.12 + d.dewC) - (17.62 * d.tempC) / (243.12 + d.tempC))), elevationM: 200 });

/**
 * A made-up 8 minute drive at 2 Hz with the channels Jay's Z really answers (plus optional slots): warm-up, idle,
 * cruise, three pulls. Temperatures follow the outside air, turbo speed follows thinner air, as on a real car.
 */
export function drive(i: number, day: Day, fault: Fault = {}, extra: (s: Sample, phase: string) => void = () => {}): Sample[] {
  const R = rng(1000 + i), per = { cool: R.n() * 0.8, trim: R.n() * 0.5, trim2: R.n() * 0.3, cat: R.n() * 10, v: R.n() * 0.04, turbo: R.n() * 1200, iat: R.n() * 1.2, boost: 0.9 + R.n() * 0.05 };
  const out: Sample[] = [], at = T0 + i * 24 * HOUR;
  const dryThin = 1013 / day.baroHpa;
  for (let k = 0; k < 960; k++) {
    const sec = k / 2;
    const phase = sec < 90 ? 'cold' : sec < 150 ? 'idle' : sec < 360 ? 'cruise' : (sec - 360) % 40 < 8 ? 'pull' : 'cruise';
    const speed = phase === 'cold' ? 40 : phase === 'idle' ? 0 : phase === 'pull' ? 100 + ((sec - 360) % 40) * 6 : 90;
    const rpm = phase === 'idle' ? 700 : phase === 'pull' ? 4500 : 2100, boost = phase === 'pull' ? per.boost * 100 : phase === 'idle' ? -65 : -40;
    const throttle = phase === 'pull' ? 81 : phase === 'idle' ? 3 : 15;
    const base = day.baroHpa / 10, n = () => R.n();
    const v: Record<string, number> = {
      coolant: phase === 'cold' ? Math.min(74, day.tempC + sec * 0.7) : 80 + day.tempC * 0.25 + per.cool + (fault.coolantC ?? 0) + n() * 0.5,
      oil: phase === 'cold' ? day.tempC + sec * 0.5 : 88 + day.tempC * 0.25 + per.cool + n() * 0.5,
      ambient: day.tempC, baro: Math.round(base), map: base + boost, load: phase === 'pull' ? 95 : 30, absLoad: (phase === 'pull' ? 190 : 35) / dryThin,
      iatSensor: day.tempC + (phase === 'idle' ? 18 : 8) + per.iat + (fault.heatSoakC ?? 0) + n(), timing: (phase === 'pull' ? 12 : 30) + n(),
      ltft1: 1 + per.trim + (fault.ltft1 ?? 0), ltft2: 1 + per.trim + per.trim2, stft1: n() * 2, stft2: n() * 2, lambda1: phase === 'pull' ? 0.8 : 1, lambda5: phase === 'pull' ? 0.8 : 1,
      catTemp1: 550 + per.cat + (phase === 'pull' ? 120 : 0) + n() * 3, catTemp2: 545 + per.cat + (phase === 'pull' ? 120 : 0) + (fault.cat2 ?? 0) + n() * 3,
      turboRpm: (phase === 'pull' ? 160_000 : 30_000) * (1 + 0.6 * (dryThin - 1)) + per.turbo + (fault.turbo1 ?? 0) + n() * 800,
      voltage: 14.1 + per.v + n() * 0.02, fuel: 60 - (i % 6) * 8 - sec / 240, pedal: throttle,
    };
    if (fault.oilKpa != null) v.oilPress = phase === 'idle' ? fault.oilKpa : 350;
    const s: Sample = { t: at + k * 500, lat: null, lon: null, alt: 200, heading: null, speed, rpm, throttle, boost, gear: 6, gLat: 0, gLon: 0, gTot: 0, intensity: 0, v };
    extra(s, phase); out.push(s);
  }
  return out;
}
export const input = (i: number, day: Day | null, o: Partial<HealthInput> = {}): HealthInput => ({ trip_id: `t${i}`, source: 'obd', short: false, weather: day && weather(day), mod_tag: 'Stock', coolantLimitF: 235, oilPressureVerified: false, ...o });
/** Weather that drifts like a season: warm to cool with storms and rain. */
export function season(i: number, seed = 7): Day {
  const R = rng(seed * 997 + i); const tempC = 18 + 8 * Math.sin(i / 5) + R.n() * 3;
  return { tempC, baroHpa: 1000 + R.n() * 8, dewC: tempC - 4 - R.u() * 8, surface: R.u() < 0.2 ? 'wet' : 'dry' };
}
